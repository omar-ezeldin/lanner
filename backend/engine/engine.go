// Package engine is Lanner's WhatsApp side for a program that has it built in.
package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net"
	"net/http"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/server"
	"github.com/omar-ezeldin/lanner/backend/internal/wa"
)

// Config says where the engine keeps things and who it talks to.
type Config struct {
	DataDir string
	Version string
	Channel string
	// Origin is the address the window has.
	Origin string
	// SelfOnly keeps a test build from writing to anybody but oneself.
	SelfOnly bool
}

// Engine is running from Open until Close.
type Engine struct {
	mgr   *wa.Manager
	srv   *server.Server
	http  *http.Server
	addr  string
	token string
	stop  context.CancelFunc
}

// Open starts the engine and connects every phone that is linked.
func Open(cfg Config) (*Engine, error) {
	var mgr *wa.Manager
	options := wa.ClientOptions{SelfOnly: cfg.SelfOnly, Quiet: func() bool { return mgr == nil || mgr.Quiet() },
		Hidden: func() bool { return mgr == nil || mgr.Hidden() }, Looking: func() bool { return mgr != nil && mgr.Looking() }}
	mgr, err := wa.NewManager(cfg.DataDir,
		wa.WithClientFactory(wa.NewWhatsmeowClientFactory(options)),
		wa.WithAppVersion(cfg.Version, domain.UpdateChannel(cfg.Channel)))
	if err != nil {
		return nil, err
	}
	secret := make([]byte, 24)
	if _, err := rand.Read(secret); err != nil {
		_ = mgr.Close()
		return nil, err
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		_ = mgr.Close()
		return nil, err
	}
	e := &Engine{mgr: mgr, addr: l.Addr().String(), token: hex.EncodeToString(secret)}
	e.srv = server.New(mgr, server.Config{AuthToken: e.token, AllowedOrigins: []string{cfg.Origin}})
	e.http = &http.Server{Handler: e.srv.Stream(), ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = e.http.Serve(l) }()

	ctx, stop := context.WithCancel(context.Background())
	e.stop = stop
	go func() {
		// Only for phones that are there: before that, nobody has to know about this computer
		if len(mgr.ListAccounts()) > 0 {
			known, keep := wa.KeptVersion(cfg.DataDir)
			if !known && wa.RefreshVersion(ctx) == nil {
				keep()
			}
			mgr.Start(ctx)
			if known && wa.RefreshVersion(ctx) == nil {
				keep()
			}
		}
	}()
	return e, nil
}

// Handler answers the window's requests.
func (e *Engine) Handler() http.Handler { return e.srv.Inside() }

// Stream is where the window gets the events and hands over files, and the key for it.
func (e *Engine) Stream() (addr, token string) { return e.addr, e.token }

// Close ends the connections and writes everything to the disk.
func (e *Engine) Close() {
	e.stop()
	e.srv.Close()
	_ = e.http.Close()
	_ = e.mgr.Close()
}

// News is a message worth a notification.
type News = wa.News

// OnNews tells about messages somebody should hear of, and about the unread total. Both have to return quickly.
func (e *Engine) OnNews(tell func(News), unread func(total int)) { e.mgr.OnNews(tell, unread) }

// Connected are the numbers of the accounts that get messages now, by account.
func (e *Engine) Connected() map[string]string {
	out := map[string]string{}
	for _, a := range e.mgr.ListAccounts() {
		if a.ConnectionState == domain.ConnectionStateConnected && a.PhoneNumber != "" {
			out[string(a.ID)] = a.PhoneNumber
		}
	}
	return out
}

// ShowChat has the window open a chat.
func (e *Engine) ShowChat(accountID, chatID string) { e.mgr.ShowChat(accountID, chatID) }

// Picture is the file of a chat's picture, or empty.
func (e *Engine) Picture(ctx context.Context, accountID, chatID string) string {
	return e.mgr.Picture(ctx, accountID, chatID)
}

// File is a message's file on this computer, asked from the phone if it isn't here yet.
func (e *Engine) File(ctx context.Context, accountID, messageID string) (path, mime, name string, err error) {
	return e.mgr.File(ctx, accountID, messageID)
}

// Away says at once that nobody is in front of the window, so that the phone rings again.
func (e *Engine) Away() { e.mgr.SetLooking(false) }
