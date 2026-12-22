package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/omar-ezeldin/lanner/backend/engine"
	"github.com/omar-ezeldin/lanner/desktop/handover"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// files opens and saves what came with a message. The page names the message, never a path.
type files struct {
	app      *application.App
	window   application.Window
	settings *settingsFile
	dir      string // the copies that were opened
	mu       sync.Mutex
	saved    map[string]string // what "Show in folder" may show
}

func (f *files) tidy() { handover.Tidy(f.dir, 3*24*time.Hour) }

func (f *files) serve(chats *engine.Engine, w http.ResponseWriter, r *http.Request) {
	var ask struct {
		Do, URL, Name, Text, ID string
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 512<<20)).Decode(&ask); err != nil {
		http.Error(w, "That can't be saved.", http.StatusBadRequest)
		return
	}
	if ask.Do == "show" {
		f.mu.Lock()
		path := f.saved[ask.ID]
		f.mu.Unlock()
		if path == "" {
			http.Error(w, "The file isn't there any more.", http.StatusNotFound)
		} else if err := f.app.Env.OpenFileManager(path, true); err != nil {
			http.Error(w, "The folder didn't open.", http.StatusInternalServerError)
		} else {
			w.WriteHeader(http.StatusNoContent) // Wails makes an error of no answer
		}
		return
	}

	from, name := "", handover.Name(ask.Name, "")
	if ask.Text == "" {
		u, err := url.Parse(ask.URL)
		if err != nil || u.Path != "/api/file" {
			http.Error(w, "That file can't be saved.", http.StatusBadRequest)
			return
		}
		q := u.Query()
		path, kind, own, err := chats.File(r.Context(), q.Get("accountId"), q.Get("messageId"))
		if err != nil {
			http.Error(w, "The file couldn't be fetched. Try again.", http.StatusNotFound)
			return
		}
		if own == "" {
			own = ask.Name
		}
		from, name = path, handover.Name(own, kind)
	}

	switch ask.Do {
	case "open":
		if from == "" || !handover.CanOpen(name) {
			http.Error(w, "Lanner only saves this kind of file.", http.StatusForbidden)
			return
		}
		path, err := handover.ForOpening(f.dir, from, name)
		if err == nil {
			err = openFile(path)
		}
		if err != nil {
			http.Error(w, "No program on this computer opens this file. Save it instead.", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	case "save":
		to, err := f.ask(name)
		if err != nil {
			http.Error(w, "The window for saving didn't open.", http.StatusInternalServerError)
			return
		}
		if to == "" {
			w.WriteHeader(http.StatusNoContent) // changed their mind
			return
		}
		if from != "" {
			err = handover.Copy(from, to)
		} else {
			err = handover.Write(strings.NewReader(ask.Text), to)
		}
		if err != nil {
			why := "It couldn't be saved there. Choose another folder."
			if errors.Is(err, os.ErrPermission) {
				why = "Windows doesn't let Lanner write there. Choose another folder."
			}
			http.Error(w, why, http.StatusInternalServerError)
			return
		}
		_ = f.settings.change(func(s *settings) { s.SaveIn = filepath.Dir(to) })
		id := strconv.FormatInt(time.Now().UnixNano(), 36)
		f.mu.Lock()
		if f.saved == nil {
			f.saved = map[string]string{}
		}
		f.saved[id] = to
		f.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"id": id, "name": filepath.Base(to)})
	default:
		http.Error(w, "open, save or show", http.StatusBadRequest)
	}
}

// ask lets the person choose the place; empty when they changed their mind.
func (f *files) ask(name string) (string, error) {
	in := f.settings.get().SaveIn
	if st, err := os.Stat(in); in == "" || err != nil || !st.IsDir() {
		in = ""
		if home, err := os.UserHomeDir(); err == nil {
			in = filepath.Join(home, "Downloads")
		}
	}
	d := f.app.Dialog.SaveFile().SetFilename(name).SetDirectory(in).AttachToWindow(f.window)
	ext := filepath.Ext(name)
	if ext != "" {
		d.AddFilter(strings.ToUpper(ext[1:]), "*"+ext).AddFilter("All files", "*.*")
	}
	path, err := d.PromptForSingleSelection()
	if err != nil && strings.Contains(strings.ToLower(err.Error()), "cancel") {
		return "", nil
	}
	return path, err
}
