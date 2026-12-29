// Lanner for the desktop: the window, and the updater behind it.
package main

import (
	"context"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/omar-ezeldin/lanner/backend/engine"
	"github.com/omar-ezeldin/lanner/desktop/hush"
	"github.com/omar-ezeldin/lanner/desktop/updater"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

//go:embed all:web
var web embed.FS

//go:embed updater.pub
var publicKey string

// Set by build.sh.
var (
	version = "0.0.0-canary.0"
	repo    = "omar-ezeldin/lanner"
	// Only for trying an update on one's own computer; empty in a release.
	feed = ""
	// "1" makes a build that writes to nobody but oneself.
	selfOnly = ""
)

// The address Wails gives the window on Windows. Only it may use the engine's port.
const origin = "http://wails.localhost"

// quitArg, given to a second Lanner, ends the first.
const quitArg = "--quit"

func main() {
	channel, name, id := "stable", "Lanner", "com.lanner.stable"
	if strings.Contains(version, "-canary.") {
		channel, name, id = "canary", "Lanner Canary", "com.lanner.canary"
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(publicKey))
	if err != nil {
		log.Fatal(err)
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		log.Fatal(err)
	}
	data := filepath.Join(cache, name)

	var app *application.App
	var window *application.WebviewWindow
	var others *hush.Hush
	back := &background{name: name, canary: channel == "canary", settings: openSettings(filepath.Join(data, "desktop.json")), toasts: notifications.New()}
	up := updater.New(updater.Config{
		Version: version, Channel: channel, AppID: id, Repo: repo, PublicKey: key,
		Dir: filepath.Join(data, "update"), OS: runtime.GOOS, Arch: runtime.GOARCH, Kind: "nsis",
		WebURL: feed, APIURL: feed,
		Install: install, Quit: func() { back.quit() },
	})

	handed := &files{settings: back.settings, dir: filepath.Join(data, "open")}
	go handed.tidy()
	screens, err := fs.Sub(web, "web")
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	var chats *engine.Engine
	var chatsErr error
	var running atomic.Pointer[engine.Engine]
	// After the check that this is the only Lanner: two on the same files would be trouble
	start := sync.OnceFunc(func() {
		chats, chatsErr = engine.Open(engine.Config{
			DataDir: filepath.Join(data, "chats"), Version: version, Channel: channel, Origin: origin, SelfOnly: selfOnly == "1",
		})
		if chatsErr == nil {
			running.Store(chats)
			back.watch(chats)
		}
	})
	app = application.New(application.Options{
		Name:        name,
		Description: "WhatsApp on the desktop",
		Services:    []application.Service{application.NewService(back.toasts)},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(screens),
			Middleware: func(next http.Handler) http.Handler {
				api := up.Handler()
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.Method == http.MethodPost && r.URL.Path == "/api/desktop/open" {
						openOutside(app, w, r)
						return
					}
					if r.Method == http.MethodPost && r.URL.Path == "/api/desktop/frame" {
						back.cards.dark.Store(paintFrame(window, w, r))
						back.match()
						return
					}
					if r.Method == http.MethodPost && r.URL.Path == "/api/desktop/notice" {
						back.cards.serve(w, r)
						return
					}
					if r.URL.Path == "/api/desktop/sound" {
						name, bluetooth := speaker()
						w.Header().Set("Content-Type", "application/json")
						_ = json.NewEncoder(w).Encode(map[string]any{"name": name, "bluetooth": bluetooth})
						return
					}
					if r.Method == http.MethodPost && r.URL.Path == "/api/desktop/quiet" {
						var ask struct{ On bool }
						if json.NewDecoder(io.LimitReader(r.Body, 1<<10)).Decode(&ask) != nil {
							http.Error(w, "on or off", http.StatusBadRequest)
							return
						}
						others.Want(ask.On && back.settings.get().QuietOthers)
						w.WriteHeader(http.StatusNoContent)
						return
					}
					if r.URL.Path == "/api/desktop/settings" {
						back.serveSettings(w, r)
						return
					}
					if strings.HasPrefix(r.URL.Path, "/api/updater") {
						api.ServeHTTP(w, r)
						return
					}
					if strings.HasPrefix(r.URL.Path, "/api/") {
						start()
						if chatsErr != nil {
							http.Error(w, chatsErr.Error(), http.StatusInternalServerError)
							return
						}
						if r.Method == http.MethodPost && r.URL.Path == "/api/desktop/file" {
							handed.serve(chats, w, r)
							return
						}
						if r.URL.Path == "/api/desktop/engine" {
							address, token := chats.Stream()
							w.Header().Set("Content-Type", "application/json")
							_ = json.NewEncoder(w).Encode(map[string]string{"address": address, "token": token})
							return
						}
						chats.Handler().ServeHTTP(w, r)
						return
					}
					next.ServeHTTP(w, r)
				})
			},
			DisableLogging: true,
		},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: id,
			OnSecondInstanceLaunch: func(second application.SecondInstanceData) {
				if window == nil {
					return
				}
				// The installer asks a Lanner that runs without a window to make room
				if slices.Contains(second.Args, quitArg) {
					back.quit()
					return
				}
				back.show()
			},
		},
		Windows:    application.WindowsOptions{WebviewUserDataPath: filepath.Join(data, "window")},
		OnShutdown: stop,
	})
	window = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: name, URL: "/",
		Width: 1240, Height: 800, MinWidth: 400, MinHeight: 520,
		BackgroundColour: application.NewRGB(11, 15, 13),
		Windows: application.WindowsWindow{
			Theme: application.Dark,
			// A question from the browser part would look foreign: pressing the button is the yes
			Permissions: map[application.CoreWebView2PermissionKind]application.CoreWebView2PermissionState{
				application.CoreWebView2PermissionKindMicrophone:    application.CoreWebView2PermissionStateAllow,
				application.CoreWebView2PermissionKindCamera:        application.CoreWebView2PermissionStateAllow,
				application.CoreWebView2PermissionKindClipboardRead: application.CoreWebView2PermissionStateAllow,
			},
		},
	})
	back.app, back.window, back.up = app, window, up
	handed.app, handed.window = app, window
	back.chats = func() *engine.Engine { return running.Load() }
	back.start()
	// The chats open while the page is being drawn, not after it
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) { go start() })
	go up.Run(ctx)
	// No other Lanner was there to be ended
	if slices.Contains(os.Args, quitArg) {
		return
	}
	others = hush.New(filepath.Join(data, "volumes.json"), otherSounds)
	err = app.Run()
	others.Close()
	start() // closed while they were opening: wait for that
	if chats != nil {
		chats.Close()
	}
	// The window is gone: nobody waits for this
	up.Closing()
	if err != nil {
		log.Fatal(err)
	}
}

// openOutside shows a web address in the person's browser. Only web addresses: a
// message must not be able to start a program.
func openOutside(app *application.App, w http.ResponseWriter, r *http.Request) {
	var ask struct {
		URL string `json:"url"`
	}
	err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&ask)
	address, bad := url.Parse(ask.URL)
	if err != nil || bad != nil || (address.Scheme != "https" && address.Scheme != "http") || address.Host == "" {
		http.Error(w, "not a web address", http.StatusBadRequest)
		return
	}
	if err := app.Browser.OpenURL(address.String()); err != nil {
		http.Error(w, "no browser", http.StatusInternalServerError)
	}
}

// paintFrame gives the title bar the colours of the theme that is on.
func paintFrame(window *application.WebviewWindow, w http.ResponseWriter, r *http.Request) (dark bool) {
	var ask struct {
		Bar  string `json:"bar"`
		Text string `json:"text"`
		Dark bool   `json:"dark"`
	}
	err := json.NewDecoder(io.LimitReader(r.Body, 1<<10)).Decode(&ask)
	bar, badBar := colour(ask.Bar)
	text, badText := colour(ask.Text)
	if err != nil || badBar != nil || badText != nil || window == nil || window.NativeWindow() == nil {
		http.Error(w, "not a colour", http.StatusBadRequest)
		return ask.Dark
	}
	frame(window.NativeWindow(), bar, text, ask.Dark)
	return ask.Dark
}

// colour turns #rrggbb into the 0x00bbggrr that Windows wants.
func colour(hex string) (uint32, error) {
	v, err := strconv.ParseUint(strings.TrimPrefix(hex, "#"), 16, 32)
	if err != nil || len(hex) != 7 {
		return 0, errors.New("not a colour")
	}
	return uint32(v&0xff<<16 | v&0xff00 | v>>16), nil
}
