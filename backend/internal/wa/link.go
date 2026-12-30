package wa

import (
	"context"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// linking is the one attempt to link a phone that can go on at a time.
type linking struct {
	accountID string
	state     domain.LinkState
	stop      context.CancelFunc
	// The account isn't there for anybody until the phone said yes
	fresh *managedAccount
	cli   AccountClient
}

func (m *Manager) saveRegistry() {
	m.mu.Lock()
	defer m.mu.Unlock()
	_ = m.saveRegistryLocked()
}

// Link says how far it is.
func (m *Manager) Link() domain.LinkState {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if m.link == nil {
		return domain.LinkState{Phase: domain.LinkIdle}
	}
	return m.link.state
}

// setLink changes the state, if this attempt is still the one that counts.
func (m *Manager) setLink(l *linking, state domain.LinkState) {
	m.mu.Lock()
	if m.link != l || l.state.Phase == domain.LinkDone {
		m.mu.Unlock()
		return
	}
	l.state = state
	m.mu.Unlock()
	m.Emit(domain.TransportEvent{Type: "link.changed", Link: &state})
}

// stopLinkLocked ends an attempt. What was made for it only is taken away again.
func (m *Manager) stopLinkLocked() {
	l := m.link
	m.link = nil
	if l == nil {
		return
	}
	l.stop()
	if fresh := l.fresh; fresh != nil && m.accounts[l.accountID] == nil {
		fresh.client = l.cli
		go func() {
			_ = closeManagedAccount(fresh)
			_ = os.RemoveAll(fresh.dir)
		}()
	}
}

// StopLink gives up linking.
func (m *Manager) StopLink() {
	m.mu.Lock()
	m.stopLinkLocked()
	m.mu.Unlock()
}

// StartLink begins to link a phone. With an account it is linked again, and only the same
// number will do; without one a new account comes of it. With a number there is a code to
// type on the phone beside the one to scan.
func (m *Manager) StartLink(accountID, number string) (domain.LinkState, error) {
	m.StopLink()
	if m.clientFactory == nil {
		return domain.LinkState{}, domain.NewTransportError(domain.ErrCodeInternal, "no WhatsApp here", false)
	}
	if number != "" {
		if d := onlyDigits(number); len(d) < 7 || strings.HasPrefix(d, "0") {
			return domain.LinkState{}, domain.NewTransportError(domain.ErrCodeValidation, "Write the number with its country code, for example +20 10 1234 5678.", false)
		}
	}
	ctx, stop := context.WithCancel(context.Background())
	l := &linking{accountID: accountID, stop: stop, state: domain.LinkState{Phase: domain.LinkStarting}}
	expected := ""

	var acc *managedAccount
	var err error
	if accountID != "" {
		if acc, err = m.getAccount(accountID); err != nil {
			stop()
			return domain.LinkState{}, err
		}
		expected = acc.snapshot().PhoneNumber
		acc.mu.Lock()
		old := acc.client
		acc.client = nil
		acc.mu.Unlock()
		if old != nil {
			_ = old.Close()
		}
	} else {
		l.accountID = "wa-" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
		m.mu.Lock()
		acc, err = m.openManagedAccountLocked(AccountConfig{ID: l.accountID, AccentColor: "#10B981", AvatarColor: "#162922", ConnectionState: domain.ConnectionStateConnecting})
		m.mu.Unlock()
		if err != nil {
			stop()
			return domain.LinkState{}, err
		}
		l.fresh = acc
	}
	cli, err := m.clientFactory(ctx, l.accountID, acc.dir, m.CallbacksFor(l.accountID))
	if err != nil {
		stop()
		if l.fresh != nil {
			_ = closeManagedAccount(acc)
			_ = os.RemoveAll(acc.dir)
		}
		return domain.LinkState{}, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	l.cli = cli
	m.mu.Lock()
	m.link = l
	m.mu.Unlock()
	if l.fresh == nil {
		acc.mu.Lock()
		acc.client = cli
		acc.mu.Unlock()
	}

	refused := ""
	if phone, ok := cli.(Phone); ok {
		phone.OnlyFor(func(number string) bool {
			if expected != "" && number != expected {
				refused = "That is another number. This account belongs to " + expected + "."
				return false
			}
			if expected == "" {
				for _, a := range m.ListAccounts() {
					if a.PhoneNumber == number {
						refused = "This number is linked here already."
						return false
					}
				}
			}
			return true
		})
	}
	go func() {
		// An old version is refused, and the phone then only says that it didn't work
		if _, real := cli.(*WhatsmeowAdapter); real {
			_ = RefreshVersion(ctx)
		}
		codes, err := cli.PairQR(ctx)
		if err != nil {
			m.setLink(l, domain.LinkState{Phase: domain.LinkFailed, Error: "WhatsApp can’t be reached. Check the internet connection."})
			return
		}
		typed := ""
		for e := range codes {
			switch e.Event {
			case "code":
				if number != "" && typed == "" {
					ask, done := context.WithTimeout(ctx, 20*time.Second)
					typed, err = cli.PairPhone(ask, number)
					done()
					if err != nil {
						m.setLink(l, domain.LinkState{Phase: domain.LinkFailed, Error: "WhatsApp gave no code for this number. Check it, or scan the square code instead."})
						stop()
						return
					}
				}
				m.setLink(l, domain.LinkState{Phase: domain.LinkWaiting, QR: e.Code, PhoneCode: typed})
			case "success":
				return // paired has said so already
			case "timeout":
				m.setLink(l, domain.LinkState{Phase: domain.LinkExpired})
				return
			default:
				why := refused
				switch {
				case why != "":
				case e.Event == "err-client-outdated":
					why = "WhatsApp wants a newer version. Try again; if it stays like this, Lanner needs an update."
				case e.Event == "err-scanned-without-multidevice":
					why = "This phone’s WhatsApp is too old to link devices. Update it on the phone first."
				default:
					why = "The phone and Lanner didn’t get together. Try again."
				}
				m.setLink(l, domain.LinkState{Phase: domain.LinkFailed, Error: why})
				return
			}
		}
	}()
	return m.Link(), nil
}

// paired is called when the phone said yes.
func (m *Manager) paired(accountID, number string) {
	m.mu.Lock()
	l := m.link
	if l == nil || l.accountID != accountID {
		m.mu.Unlock()
		return
	}
	zero := 0
	acc := m.accounts[accountID]
	if acc == nil && l.fresh == nil {
		m.mu.Unlock() // taken away meanwhile
		return
	}
	if acc == nil {
		acc = l.fresh
		acc.client = l.cli
		m.accounts[accountID] = acc
		m.accountOrder = append(m.accountOrder, accountID)
	}
	acc.mu.Lock()
	acc.summary.PhoneNumber = number
	if acc.summary.DisplayName == "" {
		acc.summary.DisplayName, acc.summary.Label = number, number
	}
	acc.summary.AvatarURL = "/api/avatar?accountId=" + accountID + "&id=" + strings.TrimPrefix(number, "+") + "%40s.whatsapp.net"
	acc.summary.SyncProgress = &zero
	acc.summary.Problem = ""
	acc.mu.Unlock()
	_ = m.saveRegistryLocked()
	m.mu.Unlock()
	m.emitAccount(acc)
	m.setLink(l, domain.LinkState{Phase: domain.LinkDone, AccountID: accountID})
}

// Unlink takes this computer off the phone's list, and everything of the account off this computer.
func (m *Manager) Unlink(ctx context.Context, accountID string) error {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return err
	}
	if phone := acc.phone(); phone != nil && phone.IsLoggedIn() {
		if err := phone.Unlink(ctx); err != nil {
			return domain.NewTransportError(domain.ErrCodeDisconnected, "WhatsApp couldn't be told. Try again when you are online.", true)
		}
	}
	if err := m.RemoveAccount(accountID); err != nil {
		return err
	}
	if err := os.RemoveAll(acc.dir); err != nil {
		return domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	m.Emit(domain.TransportEvent{Type: "account.removed", AccountID: accountID})
	return nil
}
