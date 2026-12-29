// Package hush turns the sound of other programs down while a voice message plays, and gives each its own volume back.
// Windows keeps what is set, also over a restart, so what was there before is on the disk before anything changes.
package hush

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	// Of what it was
	share = 0.2
	beat  = 2 * time.Second
	// The page says again and again that something plays. When it stops saying so, it is over
	gone  = 6 * time.Second
	later = 20 * time.Second
	steps = 10
)

// A Session is the sound of one program.
type Session struct {
	// ID is this one's; Program stays the same when that program is started again.
	ID, Program string
	Playing     bool
	Volume      func() float32
	Set         func(float32)
}

type level struct {
	Program  string
	Was, Now float32
}

type Hush struct {
	path string
	// sessions gives the ones of other programs to use, which is not to keep them
	sessions func(use func([]Session))
	pause    time.Duration

	mu     sync.Mutex
	wanted bool
	said   time.Time

	wake chan struct{}
	stop chan struct{}
	done chan struct{}
	// Only the loop has these
	down map[string]level
	left map[string]bool
}

// New also gives back what an earlier Lanner that broke off couldn't.
func New(path string, sessions func(use func([]Session))) *Hush {
	h := &Hush{path: path, sessions: sessions, pause: 25 * time.Millisecond, wake: make(chan struct{}, 1), stop: make(chan struct{}), done: make(chan struct{}), down: map[string]level{}, left: map[string]bool{}}
	if raw, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(raw, &h.down)
	}
	if h.down == nil {
		h.down = map[string]level{}
	}
	go h.run()
	return h
}

// Want says whether a voice message plays now.
func (h *Hush) Want(on bool) {
	h.mu.Lock()
	h.wanted, h.said = on, time.Now()
	h.mu.Unlock()
	select {
	case h.wake <- struct{}{}:
	default:
	}
}

// Close gives everything back.
func (h *Hush) Close() {
	close(h.stop)
	<-h.done
}

func (h *Hush) run() {
	defer close(h.done)
	for {
		h.mu.Lock()
		on := h.wanted && time.Since(h.said) < gone
		h.mu.Unlock()
		wait := 24 * time.Hour
		if on {
			h.lower()
			wait = beat
		} else {
			clear(h.left)
			h.giveBack()
			if len(h.down) > 0 {
				wait = later // that program isn't there now
			}
		}
		select {
		case <-h.wake:
		case <-time.After(wait):
		case <-h.stop:
			h.giveBack()
			return
		}
	}
}

func near(a, b float32) bool { return math.Abs(float64(a-b)) < 0.01 }

type move struct {
	of       Session
	from, to float32
}

// find gives what is known of a session: its own, or that of the same program before it was started again.
func (h *Hush) find(s Session, all []Session) (string, bool) {
	if _, ok := h.down[s.ID]; ok {
		return s.ID, true
	}
	for id, l := range h.down {
		alive := false
		for _, o := range all {
			alive = alive || o.ID == id
		}
		if l.Program == s.Program && !alive {
			return id, true
		}
	}
	return "", false
}

func (h *Hush) lower() {
	h.sessions(func(all []Session) {
		var moves []move
		for _, s := range all {
			if !s.Playing || h.left[s.ID] {
				continue
			}
			v := s.Volume()
			id, known := h.find(s, all)
			if known {
				l := h.down[id]
				if near(v, l.Now) {
					if id != s.ID {
						delete(h.down, id)
						h.down[s.ID] = l
					}
					continue
				}
				delete(h.down, id)
				if id == s.ID {
					h.left[s.ID] = true // somebody turned it up meanwhile: theirs counts
					continue
				}
			}
			if v < 0.02 {
				continue
			}
			h.down[s.ID] = level{s.Program, v, v * share}
			moves = append(moves, move{s, v, v * share})
		}
		if len(moves) > 0 && h.keep() == nil {
			h.glide(moves)
		} else {
			for _, m := range moves {
				delete(h.down, m.of.ID)
			}
		}
	})
}

func (h *Hush) giveBack() {
	if len(h.down) == 0 {
		return
	}
	h.sessions(func(all []Session) {
		var moves []move
		var over []string
		for _, s := range all {
			id, known := h.find(s, all)
			if !known {
				continue
			}
			if l, v := h.down[id], s.Volume(); near(v, l.Now) {
				moves = append(moves, move{s, v, l.Was})
			}
			over = append(over, id)
		}
		h.glide(moves)
		for _, id := range over {
			delete(h.down, id)
		}
		if len(over) > 0 {
			_ = h.keep()
		}
	})
}

func (h *Hush) glide(moves []move) {
	if len(moves) == 0 {
		return
	}
	for i := 1; i <= steps; i++ {
		for _, m := range moves {
			if i == steps {
				m.of.Set(m.to)
			} else {
				m.of.Set(m.from + (m.to-m.from)*float32(i)/steps)
			}
		}
		if i < steps {
			time.Sleep(h.pause)
		}
	}
}

func (h *Hush) keep() error {
	if len(h.down) == 0 {
		return os.Remove(h.path)
	}
	raw, err := json.Marshal(h.down)
	if err != nil {
		return err
	}
	_ = os.MkdirAll(filepath.Dir(h.path), 0o700)
	return os.WriteFile(h.path, raw, 0o600)
}
