package links

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func anywhere(netip.AddrPort) bool { return true }

func site(t *testing.T) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var pic bytes.Buffer
	_ = png.Encode(&pic, image.NewRGBA(image.Rect(0, 0, 1200, 630)))
	asked := &atomic.Int32{}
	page := func(kind, body string) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) {
			asked.Add(1)
			w.Header().Set("Content-Type", kind)
			_, _ = w.Write([]byte(body))
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/full", page("text/html; charset=utf-8", `<html><head><title>Plain</title><meta property="og:title" content="Falcons &amp; hawks"><meta property="og:description" content="Two
		lines"><meta property="og:image" content="/pic.png"><meta property="og:type" content="video.other"></head><body><meta property="og:title" content="no"></body>`))
	mux.HandleFunc("/plain", page("text/html", `<title> Only a title </title><p>text`))
	mux.HandleFunc("/arabic", page("text/html; charset=windows-1256", "<title>\xc7\xe1\xda\xc7\xc6\xe1\xc9</title>"))
	mux.HandleFunc("/nothing", page("text/html", `<p>hello`))
	mux.HandleFunc("/file", page("application/zip", "PK"))
	mux.HandleFunc("/broken", page("text/html", `<meta property="og:title" content="Still"><meta property="og:image" content="/full">`))
	mux.HandleFunc("/on", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/full", http.StatusFound) })
	mux.HandleFunc("/round", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/round", http.StatusFound) })
	mux.HandleFunc("/out", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "file:///etc/passwd", http.StatusFound)
	})
	mux.HandleFunc("/pic.png", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(pic.Bytes())
	})
	s := httptest.NewServer(mux)
	t.Cleanup(s.Close)
	mux.HandleFunc("/oembed", page("application/json", `{"title":"Me at the zoo","author_name":"jawed","thumbnail_url":"`+s.URL+`/pic.png"}`))
	return s, asked
}

func TestPages(t *testing.T) {
	s, asked := site(t)
	r := with(anywhere)
	r.youtube = s.URL + "/oembed"
	get := func(p string) string {
		f := r.Get(context.Background(), p)
		if f == nil {
			return ""
		}
		out := f.Title + "|" + f.Description
		if f.ThumbURL != "" {
			out += "|picture"
		}
		if f.Video {
			out += "|video"
		}
		return out
	}
	for path, want := range map[string]string{
		"/full": "Falcons & hawks|Two lines|picture|video", "/on": "Falcons & hawks|Two lines|picture|video", "/plain": "Only a title|",
		"/arabic": "العائلة|", "/nothing": "", "/file": "", "/broken": "Still|", "/round": "", "/out": "", "/missing": "", "/pic.png": "pic.png||picture",
	} {
		if got := get(s.URL + path); got != want {
			t.Errorf("%s: %q, want %q", path, got, want)
		}
	}
	if got := get("https://youtu.be/jNQXAC9IVRw?si=x"); got != "Me at the zoo|jawed|picture|video" {
		t.Errorf("YouTube: %q", got)
	}
	// Known already, and many at once look only once
	before := asked.Load()
	if r.Ready(s.URL+"/full") == nil || get(s.URL+"/full") == "" || asked.Load() != before {
		t.Error("looked again")
	}
	var all sync.WaitGroup
	for range 8 {
		all.Go(func() { r.Get(context.Background(), s.URL+"/plain?new") })
	}
	all.Wait()
	if asked.Load() != before+1 {
		t.Errorf("looked %d times", asked.Load()-before)
	}
}

func TestStaysOutOfTheHouse(t *testing.T) {
	s, asked := site(t)
	if New().Get(context.Background(), s.URL+"/full") != nil || asked.Load() != 0 {
		t.Fatal("this computer was asked")
	}
	for at, want := range map[string]bool{
		"127.0.0.1:80": false, "10.0.0.1:443": false, "192.168.1.1:80": false, "172.16.0.1:80": false, "169.254.169.254:80": false,
		"100.76.30.120:80": false, "0.0.0.0:80": false, "[::1]:80": false, "[::ffff:192.168.1.1]:80": false, "[fd00::1]:443": false, "[fe80::1]:80": false,
		"[64:ff9b::c0a8:101]:80": false, "[2002:c0a8:101::1]:80": false, "224.0.0.1:80": false, "255.255.255.255:80": false,
		"140.82.121.3:443": true, "140.82.121.3:22": false, "140.82.121.3:8080": false, "[2a00:1450:4006:80b::200e]:443": true,
	} {
		if public(netip.MustParseAddrPort(at)) != want {
			t.Errorf("%s: want %v", at, want)
		}
	}
	for _, bad := range []string{"", "ftp://example.com", "javascript:alert(1)", "https://me:secret@example.com/", "https://", "http://" + strings.Repeat("a", 3000)} {
		if New().Get(context.Background(), bad) != nil {
			t.Errorf("%q was asked", bad)
		}
	}
}

func TestVideoAddresses(t *testing.T) {
	for in, want := range map[string]string{
		"https://www.youtube.com/watch?v=jNQXAC9IVRw&t=3": "jNQXAC9IVRw", "https://m.youtube.com/shorts/jNQXAC9IVRw": "jNQXAC9IVRw", "https://youtu.be/jNQXAC9IVRw": "jNQXAC9IVRw",
		"https://www.youtube.com/@github": "", "https://youtube.com/": "", "https://notyoutube.com/watch?v=jNQXAC9IVRw": "", "https://youtu.be/": "",
	} {
		u, _ := url.Parse(in)
		if got := youTube(u); got != want {
			t.Errorf("%s: %q", in, got)
		}
	}
}

func TestFacebook(t *testing.T) {
	for in, page := range map[string]bool{"https://www.facebook.com/facebook": true, "https://m.facebook.com/reel/123/": false, "https://www.facebook.com/watch/": false,
		"https://www.facebook.com/share/r/abc/": false, "https://example.com/facebook": false, "https://www.facebook.com/reelers": true} {
		u, _ := url.Parse(in)
		if facebookPage(u, in+"?v=1") != page {
			t.Error(in)
		}
	}
}

// Only by hand: LANNER_TRY_LINKS="https://… https://…" go test -run TestRealPages -v ./internal/links
func TestRealPages(t *testing.T) {
	list := strings.Fields(os.Getenv("LANNER_TRY_LINKS"))
	if len(list) == 0 {
		t.Skip("no addresses")
	}
	r := New()
	for _, a := range list {
		start := time.Now()
		f := r.Get(context.Background(), a)
		if f == nil {
			t.Logf("%s: nothing (%v)", a, time.Since(start).Round(time.Millisecond))
			continue
		}
		t.Logf("%s: %q | %.50q | %dx%d, %d KB | video %v (%v)", a, f.Title, f.Description, f.Width, f.Height, len(f.ThumbURL)>>10, f.Video, time.Since(start).Round(time.Millisecond))
	}
}
