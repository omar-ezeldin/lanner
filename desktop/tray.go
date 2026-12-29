package main

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/omar-ezeldin/lanner/backend/engine"
	"github.com/omar-ezeldin/lanner/desktop/notify"
	"github.com/omar-ezeldin/lanner/desktop/turns"
	"github.com/omar-ezeldin/lanner/desktop/updater"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

// The feather, on a dark tile and in "light" on a light one. Canary's is yellow, so that the two can be told apart side by side
//
//go:embed packaging/*.png packaging/light packaging/canary/*.png packaging/canary/light
var pictures embed.FS

// icon is tray, tray-new or window, on the tile for a dark or a light Windows.
func (b *background) icon(name string, dark bool) []byte {
	folder := "packaging/"
	if b.canary {
		folder += "canary/"
	}
	if !dark {
		folder += "light/"
	}
	raw, _ := pictures.ReadFile(folder + name + ".png")
	return raw
}

// background is Lanner without its window: the icon beside the clock and the notifications.
type background struct {
	name     string
	canary   bool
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
	cards    cards
	signs    turns.Signs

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
		b.openChat(account, chat)
	})
	b.cards.b, b.cards.faces = b, map[string]*face{}
	// Whoever looks at Lanner sees the messages there
	b.window.OnWindowEvent(events.Common.WindowFocus, func(*application.WindowEvent) { b.cards.clear() })

	b.window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if b.quitting.Load() {
			return
		}
		if !b.settings.get().KeepRunning {
			// The window of the notifications would keep it running
			b.quitting.Store(true)
			go b.app.Quit()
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
	b.tray.SetIcon(b.icon("tray", false))
	b.tray.SetDarkModeIcon(b.icon("tray", true))
	b.match()
	b.app.Event.OnApplicationEvent(events.Common.ThemeChanged, func(*application.ApplicationEvent) { b.match() })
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

// sign tells Canary which accounts Lanner notifies for.
func (b *background) sign() {
	if b.canary {
		return
	}
	var numbers []string
	if chats := b.chats(); chats != nil && b.settings.get().Notify {
		for _, number := range chats.Connected() {
			numbers = append(numbers, number)
		}
	}
	b.signs.Set(numbers)
}

// leaves says whether this message is Lanner's to notify about, and not Canary's.
func (b *background) leaves(chats *engine.Engine, account string) bool {
	return b.canary && !b.settings.get().Alongside && turns.Taken(chats.Connected()[account])
}

// openChat shows the window with this chat.
func (b *background) openChat(account, chat string) {
	b.mu.Lock()
	b.open = map[string]string{"accountId": account, "chatId": chat}
	b.mu.Unlock()
	if chats := b.chats(); chats != nil {
		chats.ShowChat(account, chat)
	}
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
	front(b.window)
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
			b.later(func() {
				if b.leaves(chats, n.AccountID) {
					return
				}
				note := notify.Note{Account: n.AccountID, Chat: n.ChatID, Title: n.Title, Text: n.Text}
				// Own ones count for themselves. In a full screen game or with Do not disturb, Windows
				// keeps the message in its list and stays quiet
				if s := b.settings.get(); s.Notify && s.NotifyStyle != "windows" && !b.inFront() && welcome() {
					b.cards.show(note, n.Avatar, n.IsGroup, n.NoReply, s)
					return
				}
				b.group.Add(note)
			})
		},
		func(total int) {
			b.later(b.sign) // an account may have come, gone or lost its connection
			if total == 0 {
				b.later(b.cards.clear)
			}
			// Many come at once after a start. The icon is drawn by the window's own thread, so once is enough
			if b.unread.Swap(int64(total)) != int64(total) && !b.counting.Swap(true) {
				time.AfterFunc(400*time.Millisecond, func() {
					b.counting.Store(false)
					b.count()
				})
			}
		})
}

// match gives the window in the taskbar the icon for the taskbar's colour. The tray does it by itself.
func (b *background) match() {
	if window := b.window.NativeWindow(); window != nil {
		emblem(window, b.icon("window", false), b.icon("window", true))
	}
}

func (b *background) count() {
	total := b.unread.Load()
	icon, words := "tray", b.name
	if total > 0 {
		icon, words = "tray-new", fmt.Sprintf("%s: %d unread", b.name, total)
	}
	b.tray.SetIcon(b.icon(icon, false))
	b.tray.SetDarkModeIcon(b.icon(icon, true))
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
		var ask struct {
			KeepRunning, Notify, NotifyText, NotifySound, QuietOthers, Alongside *bool
			NotifyStyle, NotifyPlace, NotifyScreens                              *string
			NotifySeconds                                                        *int
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<10)).Decode(&ask); err != nil {
			http.Error(w, "not settings", http.StatusBadRequest)
			return
		}
		err := b.settings.change(func(s *settings) {
			for _, c := range []struct{ to, from *bool }{{&s.KeepRunning, ask.KeepRunning}, {&s.Notify, ask.Notify}, {&s.NotifyText, ask.NotifyText}, {&s.NotifySound, ask.NotifySound}, {&s.QuietOthers, ask.QuietOthers}, {&s.Alongside, ask.Alongside}} {
				if c.from != nil {
					*c.to = *c.from
				}
			}
			if ask.NotifyStyle != nil && slices.Contains([]string{"card", "pill", "windows"}, *ask.NotifyStyle) {
				s.NotifyStyle = *ask.NotifyStyle
			}
			if ask.NotifyPlace != nil && slices.Contains([]string{"", "bottom-right", "top-right", "top", "bottom-left"}, *ask.NotifyPlace) {
				s.NotifyPlace = *ask.NotifyPlace
			}
			if ask.NotifyScreens != nil && slices.Contains([]string{"all", "main"}, *ask.NotifyScreens) {
				s.NotifyScreens = *ask.NotifyScreens
			}
			if ask.NotifySeconds != nil && *ask.NotifySeconds >= 0 && *ask.NotifySeconds <= 60 {
				s.NotifySeconds = *ask.NotifySeconds
			}
		})
		if err != nil {
			http.Error(w, "not saved", http.StatusInternalServerError)
			return
		}
		b.later(b.sign)
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(struct {
		settings
		Canary  bool              `json:"canary,omitempty"`
		Screens int               `json:"screens"`
		Open    map[string]string `json:"open,omitempty"`
	}{b.settings.get(), b.canary, len(b.app.Screen.GetAll()), b.opened()})
}
