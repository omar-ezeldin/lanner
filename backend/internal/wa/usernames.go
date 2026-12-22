package wa

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"sync"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
)

const (
	nobody = "Somebody on WhatsApp"
	// Somebody without a username may get one later
	askAgain  = 30 * 24 * time.Hour
	askAtOnce = 40
)

// usernames are the names people chose on WhatsApp, for those who are only a number otherwise.
// They are kept in a file beside the keys, with when each was asked for.
type usernames struct {
	mu    sync.Mutex
	file  string
	known map[string]username
	last  time.Time
}

type username struct {
	Name  string    `json:"name,omitempty"`
	Asked time.Time `json:"asked"`
}

func (u *usernames) load(file string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.file, u.known = file, map[string]username{}
	if raw, err := os.ReadFile(file); err == nil {
		_ = json.Unmarshal(raw, &u.known)
	}
}

func (u *usernames) of(who []types.JID) string {
	u.mu.Lock()
	defer u.mu.Unlock()
	for _, jid := range who {
		if n := u.known[jid.ToNonAD().String()].Name; n != "" {
			return "@" + n
		}
	}
	return ""
}

func (u *usernames) put(jid types.JID, name string) {
	u.putAll(map[string]string{jid.ToNonAD().String(): name})
}

func (u *usernames) putAll(names map[string]string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.known == nil {
		u.known = map[string]username{}
	}
	for id, name := range names {
		if name == "" {
			name = u.known[id].Name
		}
		u.known[id] = username{Name: strings.TrimPrefix(strings.TrimSpace(name), "@"), Asked: time.Now()}
	}
	if raw, err := json.Marshal(u.known); err == nil && u.file != "" {
		_ = os.WriteFile(u.file, raw, 0o600)
	}
}

func (u *usernames) due(id string) bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	return time.Since(u.known[id].Asked) > askAgain
}

func (u *usernames) mayAsk() bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	if time.Since(u.last) < time.Hour {
		return false
	}
	u.last = time.Now()
	return true
}

// AskUsernames asks WhatsApp what these people call themselves: a few dozen in one question,
// one question an hour at most, and nobody again within a month. The first ones come first.
func (a *WhatsmeowAdapter) AskUsernames(ctx context.Context, ids []string) {
	var some []types.JID
	for _, id := range ids {
		jid, err := parseNonADJID(id)
		if err == nil && len(some) < askAtOnce && a.usernames.due(jid.String()) &&
			(jid.Server == types.DefaultUserServer || jid.Server == types.HiddenUserServer) {
			some = append(some, jid)
		}
	}
	if len(some) == 0 || !a.IsConnected() || !a.usernames.mayAsk() {
		return
	}
	list, err := a.cli.DangerousInternals().Usync(ctx, some, "query", "interactive", []waBinary.Node{{Tag: "username"}})
	if err != nil {
		return // another time
	}
	got := map[string]string{}
	for _, jid := range some {
		got[jid.String()] = ""
	}
	for _, one := range list.GetChildren() {
		if jid := one.AttrGetter().OptionalJIDOrEmpty("jid"); one.Tag == "user" && !jid.IsEmpty() {
			got[jid.ToNonAD().String()] = usernameIn(one)
		}
	}
	a.usernames.putAll(got)
}

func usernameIn(user waBinary.Node) string {
	switch name := user.GetChildByTag("username").Content.(type) {
	case []byte:
		return string(name)
	case string:
		return name
	}
	return ""
}
