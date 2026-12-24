package main

import (
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/omar-ezeldin/lanner/desktop/notify"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// cards are Lanner's own notifications: a small window of their own on every screen, that never takes the keyboard by itself.
// The page in it (frontend/src/notice.tsx) draws them, keeps their time and says how large it is.
type cards struct {
	b    *background
	dark atomic.Bool

	mu    sync.Mutex
	place string
	made  int
	// One for each screen that shows them, by the screen's id
	faces map[string]*face
	// Several in a row are heard once
	turns notify.Turns
}

// face is the window on one screen.
type face struct {
	name, screen string
	window       *application.WebviewWindow
	shown        bool
	// What its page hasn't fetched yet; it asks and waits (serve, "next")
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
	var missing []*face
	screens := c.screens(s.NotifyScreens)
	for id, f := range c.faces {
		if !slices.ContainsFunc(screens, func(one *application.Screen) bool { return one.ID == id }) {
			// Unplugged, or not wanted there any more
			delete(c.faces, id)
			if f.window != nil {
				defer f.window.Close()
			}
		}
	}
	for _, one := range screens {
		if c.faces[one.ID] == nil {
			c.made++
			f := &face{name: strconv.Itoa(c.made), screen: one.ID, news: make(chan order, 32)}
			c.faces[one.ID] = f
			missing = append(missing, f)
		}
	}
	c.mu.Unlock()
	c.tell(order{Do: "add", Card: &one}, "")
	// The one that shows how they look has no chat
	if first := n.Chat == "" || c.turns.Begins(n.Account, n.Chat, time.Now()); first && s.NotifySound {
		chime()
	}
	for _, f := range missing {
		c.make(f)
	}
}

// screens are those that show them, the main one always.
func (c *cards) screens(which string) []*application.Screen {
	if all := c.b.app.Screen.GetAll(); which != "main" && len(all) > 0 {
		return all
	}
	if main := c.b.app.Screen.GetPrimary(); main != nil {
		return []*application.Screen{main}
	}
	return nil
}

// make opens a window, unseen. It costs memory, so not before the first message.
func (c *cards) make(f *face) {
	window := c.b.app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name: "notice" + f.name, Title: c.b.name + " notifications", URL: "/notice.html?face=" + f.name,
		Width: 404, Height: 120, Hidden: true, Frameless: true, DisableResize: true, AlwaysOnTop: true,
		BackgroundType: application.BackgroundTypeTransparent,
		// Whoever watches a shared screen doesn't see them
		ContentProtectionEnabled: true,
		Windows:                  application.WindowsWindow{HiddenOnTaskbar: true, DisableFramelessWindowDecorations: true, ExStyle: cardStyle},
	})
	c.mu.Lock()
	f.window = window
	c.mu.Unlock()
}

// tell leaves word for the pages, except the one that said it; when nobody fetches it, the newest is dropped.
func (c *cards) tell(o order, except string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, f := range c.faces {
		if f.name == except {
			continue
		}
		select {
		case f.news <- o:
		default:
		}
	}
}

func (c *cards) clear() {
	c.turns.EndAll()
	c.mu.Lock()
	shown := false
	for _, f := range c.faces {
		shown = shown || f.shown
	}
	c.mu.Unlock()
	if shown {
		c.tell(order{Do: "clear"}, "")
	}
}

// face finds the window a page is in.
func (c *cards) face(name string) *face {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, f := range c.faces {
		if f.name == name {
			return f
		}
	}
	return nil
}

// fit puts a window where notifications belong on its screen, as large as the page needs it.
func (c *cards) fit(f *face, width, height int) {
	screen := c.b.app.Screen.GetByID(f.screen)
	c.mu.Lock()
	window, place, shown := f.window, c.place, f.shown
	f.shown = window != nil && screen != nil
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
		// Coming from a screen with another scale, Windows changes its size on the way
		window.SetBounds(at)
		reveal(window)
	}
}

// serve is what the page asks for.
func (c *cards) serve(w http.ResponseWriter, r *http.Request) {
	var ask struct {
		Do, Face          string
		Width, Height     int
		AccountID, ChatID string
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&ask); err != nil {
		http.Error(w, "not understood", http.StatusBadRequest)
		return
	}
	if ask.Do == "preview" {
		c.preview()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	f := c.face(ask.Face)
	if f == nil {
		http.Error(w, "this window is not needed any more", http.StatusGone)
		return
	}
	c.mu.Lock()
	window := f.window
	c.mu.Unlock()
	switch ask.Do {
	case "next":
		w.Header().Set("Content-Type", "application/json")
		select {
		case o := <-f.news:
			_ = json.NewEncoder(w).Encode(o)
		case <-time.After(25 * time.Second):
			_, _ = w.Write([]byte("{}"))
		}
		return
	case "size":
		c.fit(f, ask.Width, ask.Height)
	case "hide":
		c.mu.Lock()
		f.shown = false
		c.mu.Unlock()
		if window != nil {
			window.Hide()
		}
	case "type":
		// Pressed into the answer: only now it gets the keyboard
		if window != nil {
			front(window)
		}
	case "open":
		c.turns.End(ask.AccountID, ask.ChatID)
		c.b.show()
		if ask.ChatID != "" {
			c.b.openChat(ask.AccountID, ask.ChatID)
		}
	case "gone":
		// Closed or answered on one screen, it goes from the others too
		c.turns.End(ask.AccountID, ask.ChatID)
		c.tell(order{Do: "drop", Card: &card{Account: ask.AccountID, Chat: ask.ChatID}}, f.name)
	default:
		http.Error(w, "not understood", http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (c *cards) preview() {
	s := c.b.settings.get()
	sample := notify.Note{Title: c.b.name, Text: "This is how a new message looks."}
	if s.NotifyStyle == "windows" {
		c.b.later(func() { c.b.send(sample) })
	} else {
		c.b.later(func() { c.show(sample, "", false, false, s) })
	}
}
