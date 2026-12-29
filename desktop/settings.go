package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

// settings is what the person chose for the program itself. The page shows it (Settings).
type settings struct {
	// KeepRunning: closing the window leaves Lanner beside the clock.
	KeepRunning bool `json:"keepRunning"`
	Notify      bool `json:"notify"`
	// NotifyText shows what was written; without it only who wrote.
	NotifyText bool `json:"notifyText"`
	// NotifySound is for Lanner's own cards; Windows has its own.
	NotifySound bool `json:"notifySound"`
	// QuietOthers turns other programs down while a voice message plays.
	QuietOthers bool `json:"quietOthers"`
	// NotifyStyle is "card", "pill" or "windows"; NotifyPlace "" is where that style usually is.
	NotifyStyle string `json:"notifyStyle"`
	NotifyPlace string `json:"notifyPlace"`
	// NotifyScreens is "all" or "main".
	NotifyScreens string `json:"notifyScreens"`
	// NotifySeconds is how long one stays; 0 until it is closed.
	NotifySeconds int `json:"notifySeconds"`
	// Alongside: Canary notifies also for accounts Lanner already does.
	Alongside bool `json:"alongside"`
	// Told: it was explained once that closing doesn't end the program.
	Told bool `json:"told"`
	// SaveIn is the folder the last file was saved in.
	SaveIn string `json:"saveIn,omitempty"`
}

type settingsFile struct {
	path string
	mu   sync.Mutex
	now  settings
}

func openSettings(path string) *settingsFile {
	f := &settingsFile{path: path, now: settings{KeepRunning: true, Notify: true, NotifyText: true, NotifySound: true, QuietOthers: true, NotifyStyle: "card", NotifyScreens: "all", NotifySeconds: 6}}
	if raw, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(raw, &f.now)
	}
	return f
}

func (f *settingsFile) get() settings {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.now
}

func (f *settingsFile) change(change func(*settings)) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	next := f.now
	change(&next)
	raw, err := json.Marshal(next)
	if err != nil {
		return err
	}
	_ = os.MkdirAll(filepath.Dir(f.path), 0o700)
	if err := os.WriteFile(f.path, raw, 0o600); err != nil {
		return err
	}
	f.now = next
	return nil
}
