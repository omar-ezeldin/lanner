package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/omar-ezeldin/lanner/backend/engine"
	"github.com/omar-ezeldin/lanner/desktop/notify"
	"github.com/omar-ezeldin/lanner/desktop/updater"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

//go:embed packaging/tray.png
var trayIcon []byte

//go:embed packaging/tray-new.png
var trayIconNew []byte

// Canary's feather is yellow, so that the two can be told apart side by side
//
//go:embed packaging/canary/tray.png
var canaryTrayIcon []byte

//go:embed packaging/canary/tray-new.png
var canaryTrayIconNew []byte

// background is Lanner without its window: the icon beside the clock and the notifications.
type background struct {
	name     string
	app      *application.App
	window   *application.WebviewWindow
	settings *settingsFile
	toasts   *notifications.NotificationService
	tray     *application.SystemTray
	up       *updater.Updater
	chats    func() *engine.Engine

	quitting atomic.Bool
	group    notify.Group
	queue    chan func()
	unread   atomic.Int64
	counting atomic.Bool

	// A chat asked for before the page was there
	mu   sync.Mutex
	open map[string]string
}

func (b *background) start() {
	b.queue = make(chan func(), 64)
	go func() {
		for work := range b.queue {
			work()
		}
	}()
	b.group = notify.Group{Every: 8 * time.Second, Send: b.send, Quiet: func() bool {
		return !b.settings.get().Notify || b.inFront()
	}}
	b.toasts.OnNotificationResponse(func(r notifications.NotificationResult) {
		b.show()
		chat, _ := r.Response.UserInfo["chat"].(string)
		account, _ := r.Response.UserInfo["account"].(string)
		if r.Error != nil || chat == "" {
			return
		}
		b.mu.Lock()
		b.open = map[string]string{"accountId": account, "chatId": chat}
		b.mu.Unlock()
		if chats := b.chats(); chats != nil {
			chats.ShowChat(account, chat)
		}
	})

	b.window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if b.quitting.Load() || !b.settings.get().KeepRunning {
			b.quitting.Store(true)
			return
		}
		e.Cancel()
		b.window.Hide()
		if chats := b.chats(); chats != nil {
			chats.Away()
		}
		if !b.settings.get().Told && b.settings.change(func(s *settings) { s.Told = true }) == nil {
			b.later(func() {
				_ = b.toasts.SendNotification(notifications.NotificationOptions{ID: "running", Title: b.name + " keeps running",
					Body: "You still get your messages. To quit, right-click its icon beside the clock."})
			})
		}
	})

	b.tray = b.app.SystemTray.New()
	b.tray.SetIcon(trayIcon)
	b.tray.SetTooltip(b.name)
	menu := b.app.NewMenu()
	menu.Add("Open " + b.name).OnClick(func(*application.Context) { b.show() })
	restart := menu.Add("Restart to update").SetHidden(true)
	restart.OnClick(func(*application.Context) { _ = b.up.Apply() })
	menu.AddSeparator()
	menu.Add("Quit").OnClick(func(*application.Context) { b.quit() })
	b.tray.SetMenu(menu)
	b.tray.OnClick(b.show)
	b.tray.OnRightClick(func() {
		restart.SetHidden(b.up.State().Phase != "ready")
		menu.Update()
		b.tray.OpenMenu()
	})
}

// quit ends the program for good; an update that is ready goes in on the way (main).
func (b *background) quit() {
	b.quitting.Store(true)
	b.app.Quit()
}

func (b *background) show() {
	if !b.window.IsVisible() {
		b.window.Show()
	}
	if b.window.IsMinimised() {
		b.window.UnMinimise()
	}
	b.window.Focus()
}

func (b *background) inFront() bool { return b.window.IsVisible() && b.window.IsFocused() }

// later does something after what is happening now; when far too much is waiting, it is dropped.
func (b *background) later(work func()) {
	select {
	case b.queue <- work:
	default:
	}
}

// watch follows the engine once it runs.
func (b *background) watch(chats *engine.Engine) {
	chats.OnNews(
		func(n engine.News) {
			b.later(func() { b.group.Add(notify.Note{Account: n.AccountID, Chat: n.ChatID, Title: n.Title, Text: n.Text}) })
		},
		func(total int) {
			// Many come at once after a start. The icon is drawn by the window's own thread, so once is enough
			if b.unread.Swap(int64(total)) != int64(total) && !b.counting.Swap(true) {
				time.AfterFunc(400*time.Millisecond, func() {
					b.counting.Store(false)
					b.count()
				})
			}
		})
}

func (b *background) count() {
	total := b.unread.Load()
	icon, words := trayIcon, b.name
	if total > 0 {
		icon, words = trayIconNew, fmt.Sprintf("%s: %d unread", b.name, total)
	}
	b.tray.SetIcon(icon)
	b.tray.SetTooltip(words)
}

func (b *background) send(n notify.Note) {
	text := n.Text
	if !b.settings.get().NotifyText {
		text = "New message"
	}
	note := notifications.NotificationOptions{ID: n.Account + n.Chat, Title: n.Title, Body: text,
		Data: map[string]any{"account": n.Account, "chat": n.Chat}}
	if chats := b.chats(); chats != nil {
		ctx, stop := context.WithTimeout(context.Background(), 2*time.Second)
		defer stop()
		if picture := chats.Picture(ctx, n.Account, n.Chat); picture != "" {
			note.Attachments = []notifications.NotificationAttachment{{Path: picture, Type: "appLogoOverride"}}
		}
	}
	_ = b.toasts.SendNotification(note)
}

// opened gives, once, the chat of a notification that was pressed before the page was there.
func (b *background) opened() map[string]string {
	b.mu.Lock()
	defer b.mu.Unlock()
	open := b.open
	b.open = nil
	return open
}

// serveSettings answers the page: what is chosen, and a chat that waits to be opened.
func (b *background) serveSettings(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var ask struct{ KeepRunning, Notify, NotifyText *bool }
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<10)).Decode(&ask); err != nil {
			http.Error(w, "not settings", http.StatusBadRequest)
			return
		}
		err := b.settings.change(func(s *settings) {
			for _, c := range []struct{ to, from *bool }{{&s.KeepRunning, ask.KeepRunning}, {&s.Notify, ask.Notify}, {&s.NotifyText, ask.NotifyText}} {
				if c.from != nil {
					*c.to = *c.from
				}
			}
		})
		if err != nil {
			http.Error(w, "not saved", http.StatusInternalServerError)
			return
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(struct {
		settings
		Open map[string]string `json:"open,omitempty"`
	}{b.settings.get(), b.opened()})
}
