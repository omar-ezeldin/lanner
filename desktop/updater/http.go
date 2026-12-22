package updater

import (
	"context"
	"encoding/json"
	"net/http"
)

// Handler answers the updater calls of docs/contracts.md. It is only reachable from
// the app's own window: there is no port.
func (u *Updater) Handler() http.Handler {
	mux := http.NewServeMux()
	reply := func(w http.ResponseWriter, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(v)
	}
	mux.HandleFunc("GET /api/updater", func(w http.ResponseWriter, _ *http.Request) { reply(w, u.State()) })
	mux.HandleFunc("POST /api/updater/check", func(w http.ResponseWriter, r *http.Request) {
		// What went wrong is in the state, and the window shows it from there
		_, _ = u.Check(context.WithoutCancel(r.Context()))
		reply(w, u.State())
	})
	mux.HandleFunc("POST /api/updater/download", func(w http.ResponseWriter, r *http.Request) {
		go func() { _ = u.Download(context.WithoutCancel(r.Context())) }()
		reply(w, u.State())
	})
	mux.HandleFunc("POST /api/updater/apply", func(w http.ResponseWriter, _ *http.Request) {
		_ = u.Apply()
		reply(w, u.State())
	})
	return mux
}
