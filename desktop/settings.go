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

// writeWhole leaves the old file or the new one, never half of one: that would put every setting back.
func writeWhole(path string, raw []byte) error {
	next, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(next.Name()) }()
	_, err = next.Write(raw)
	if err == nil {
		err = next.Sync()
	}
	if shut := next.Close(); err == nil {
		err = shut
	}
	if err != nil {
		return err
	}
	return os.Rename(next.Name(), path)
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
	if err := writeWhole(f.path, raw); err != nil {
		return err
	}
	f.now = next
	return nil
}
