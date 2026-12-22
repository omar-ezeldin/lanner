package main

import (
	"encoding/json"
	"io"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/omar-ezeldin/lanner/desktop/notify"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// cards are Lanner's own notifications: a small window of its own that never takes the keyboard by itself.
// The page in it (frontend/src/notice.tsx) draws them, keeps their time and says how large it is.
type cards struct {
	b    *background
	dark atomic.Bool

	mu     sync.Mutex
	window *application.WebviewWindow
	shown  bool
	place  string
	// What the page hasn't fetched yet; it asks and waits (serve, "next")
	news chan order
}

type order struct {
	Do   string `json:"do"`
	Card *card  `json:"card,omitempty"`
}

type card struct {
	Style   string `json:"style"`
	Place   string `json:"place"`
	Seconds int    `json:"seconds"`
	Dark    bool   `json:"dark"`
	Account string `json:"accountId"`
	Chat    string `json:"chatId"`
	Title   string `json:"title"`
	Text    string `json:"text"`
	Avatar  string `json:"avatarUrl,omitempty"`
	IsGroup bool   `json:"isGroup"`
	NoReply bool   `json:"noReply,omitempty"`
}

func (c *cards) show(n notify.Note, avatar string, group, noReply bool, s settings) {
	text := n.Text
	if !s.NotifyText {
		text = "New message"
	}
	place := s.NotifyPlace
	if place == "" {
		place = "bottom-right"
		if s.NotifyStyle == "pill" {
			place = "top"
		}
	}
	one := card{Style: s.NotifyStyle, Place: place, Seconds: s.NotifySeconds, Dark: c.dark.Load(),
		Account: n.Account, Chat: n.Chat, Title: n.Title, Text: text, Avatar: avatar, IsGroup: group, NoReply: noReply}
	c.mu.Lock()
	c.place = place
	missing := c.window == nil
	c.mu.Unlock()
	c.tell(order{Do: "add", Card: &one})
	if missing {
		c.make()
	}
}

// make opens the window, unseen. It costs memory, so not before the first message.
func (c *cards) make() {
	window := c.b.app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name: "notice", Title: c.b.name + " notifications", URL: "/notice.html",
		Width: 404, Height: 120, Hidden: true, Frameless: true, DisableResize: true, AlwaysOnTop: true,
		BackgroundType: application.BackgroundTypeTransparent,
		// Whoever watches a shared screen doesn't see them
		ContentProtectionEnabled: true,
		Windows:                  application.WindowsWindow{HiddenOnTaskbar: true, DisableFramelessWindowDecorations: true, ExStyle: cardStyle},
	})
	c.mu.Lock()
	c.window = window
	c.mu.Unlock()
}

// tell leaves word for the page; when nobody fetches it, the newest is dropped.
func (c *cards) tell(o order) {
	select {
	case c.news <- o:
	default:
	}
}

func (c *cards) clear() {
	c.mu.Lock()
	shown := c.shown
	c.mu.Unlock()
	if shown {
		c.tell(order{Do: "clear"})
	}
}

// fit puts the window where notifications belong, as large as the page needs it.
func (c *cards) fit(width, height int) {
	screen := c.b.app.Screen.GetPrimary()
	c.mu.Lock()
	window, place, shown := c.window, c.place, c.shown
	c.shown = true
	c.mu.Unlock()
	if window == nil || screen == nil {
		return
	}
	area := screen.WorkArea
	width, height = min(max(width, 1), area.Width), min(max(height, 1), area.Height)
	at := application.Rect{X: area.X + area.Width - width, Y: area.Y + area.Height - height, Width: width, Height: height}
	switch place {
	case "top-right":
		at.Y = area.Y
	case "top":
		at.X, at.Y = area.X+(area.Width-width)/2, area.Y
	case "bottom-left":
		at.X = area.X
	}
	window.SetBounds(at)
	if !shown {
		reveal(window)
	}
}

// serve is what the page asks for.
func (c *cards) serve(w http.ResponseWriter, r *http.Request) {
	var ask struct {
		Do                string
		Width, Height     int
		AccountID, ChatID string
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&ask); err != nil {
		http.Error(w, "not understood", http.StatusBadRequest)
		return
	}
	c.mu.Lock()
	window := c.window
	c.mu.Unlock()
	switch ask.Do {
	case "next":
		w.Header().Set("Content-Type", "application/json")
		select {
		case o := <-c.news:
			_ = json.NewEncoder(w).Encode(o)
		case <-time.After(25 * time.Second):
			_, _ = w.Write([]byte("{}"))
		}
		return
	case "size":
		c.fit(ask.Width, ask.Height)
	case "hide":
		c.mu.Lock()
		c.shown = false
		c.mu.Unlock()
		if window != nil {
			window.Hide()
		}
	case "type":
		// Pressed into the answer: only now it gets the keyboard
		if window != nil {
			window.Focus()
		}
	case "open":
		c.b.show()
		if ask.ChatID != "" {
			c.b.openChat(ask.AccountID, ask.ChatID)
		}
	case "preview":
		s := c.b.settings.get()
		sample := notify.Note{Title: c.b.name, Text: "This is how a new message looks."}
		if s.NotifyStyle == "windows" {
			c.b.later(func() { c.b.send(sample) })
		} else {
			c.b.later(func() { c.show(sample, "", false, false, s) })
		}
	default:
		http.Error(w, "not understood", http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
