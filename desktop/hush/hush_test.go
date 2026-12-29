package hush

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

type mixer struct {
	mu  sync.Mutex
	all map[string]*program
}

type program struct {
	name    string
	volume  float32
	playing bool
}

func (m *mixer) sessions(use func([]Session)) {
	m.mu.Lock()
	var out []Session
	for id, p := range m.all {
		out = append(out, Session{ID: id, Program: p.name, Playing: p.playing,
			Volume: func() float32 { m.mu.Lock(); defer m.mu.Unlock(); return p.volume },
			Set:    func(v float32) { m.mu.Lock(); defer m.mu.Unlock(); p.volume = v }})
	}
	m.mu.Unlock()
	use(out)
}

func (m *mixer) of(id string) float32 { m.mu.Lock(); defer m.mu.Unlock(); return m.all[id].volume }
func (m *mixer) do(f func())          { m.mu.Lock(); defer m.mu.Unlock(); f() }

func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for range 300 {
		if ok() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal(what)
}

func start(t *testing.T, m *mixer) (*Hush, string) {
	path := filepath.Join(t.TempDir(), "volumes.json")
	return New(path, m.sessions), path
}

func TestOthersGoDownAndComeBack(t *testing.T) {
	m := &mixer{all: map[string]*program{"music1": {"music", 0.8, true}, "game1": {"game", 0.5, true}, "quiet1": {"quiet", 1, false}, "off1": {"off", 0, true}}}
	h, path := start(t, m)
	h.Want(true)
	until(t, "not down", func() bool { return near(m.of("music1"), 0.16) && near(m.of("game1"), 0.1) })
	if m.of("quiet1") != 1 || m.of("off1") != 0 {
		t.Fatal("one that makes no sound was touched")
	}
	h.Want(true) // said again: not a fifth of a fifth
	time.Sleep(100 * time.Millisecond)
	if !near(m.of("music1"), 0.16) {
		t.Fatal(m.of("music1"))
	}
	// Turned up by hand meanwhile: that stays, now and after
	m.do(func() { m.all["game1"].volume = 0.7 })
	h.Want(true)
	time.Sleep(100 * time.Millisecond)
	h.Want(false)
	until(t, "not back", func() bool { return m.of("music1") == 0.8 })
	if m.of("game1") != 0.7 {
		t.Fatal(m.of("game1"))
	}
	until(t, "still on the disk", func() bool { _, err := os.Stat(path); return os.IsNotExist(err) })
	h.Close()
}

func TestABrokenOffLannerIsMadeGoodLater(t *testing.T) {
	m := &mixer{all: map[string]*program{"music1": {"music", 0.8, true}}}
	h, path := start(t, m)
	h.Want(true)
	until(t, "not down", func() bool { return near(m.of("music1"), 0.16) })
	left, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	h.Close()
	// As if it had been ended in the middle, and the music started again: Windows gives it the low volume
	if err := os.WriteFile(path, left, 0o600); err != nil {
		t.Fatal(err)
	}
	m.do(func() { m.all = map[string]*program{"music2": {"music", 0.16, true}} })
	h = New(path, m.sessions)
	until(t, "not back", func() bool { return m.of("music2") == 0.8 })
	h.Close()
}

func TestClosingGivesBack(t *testing.T) {
	m := &mixer{all: map[string]*program{"music1": {"music", 0.8, true}}}
	h, _ := start(t, m)
	h.Want(true)
	until(t, "not down", func() bool { return near(m.of("music1"), 0.16) })
	h.Close()
	if m.of("music1") != 0.8 {
		t.Fatal(m.of("music1"))
	}
}
