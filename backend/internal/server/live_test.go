package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/wa"
)

const page = "http://wails.localhost"

func TestPortOnlyForTheWindow(t *testing.T) {
	m, err := wa.NewManager(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	if _, err := m.CreateAccount(wa.AccountConfig{ID: "acc", Label: "Me", DisplayName: "Me", PhoneNumber: "+1"}); err != nil {
		t.Fatal(err)
	}
	s := New(m, Config{AuthToken: "key", AllowedOrigins: []string{page}})
	defer s.Close()
	port := httptest.NewServer(s.Stream())
	defer port.Close()
	ask := func(method, path, key, origin, body string) (*http.Response, string) {
		r, _ := http.NewRequest(method, port.URL+path, strings.NewReader(body))
		if key != "" {
			r.Header.Set("Authorization", "Bearer "+key)
		}
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "image/png")
		a, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer a.Body.Close()
		b, _ := io.ReadAll(a.Body)
		return a, string(b)
	}
	if a, _ := ask("POST", "/api/uploads?accountId=acc", "", page, "x"); a.StatusCode != http.StatusUnauthorized {
		t.Fatalf("without the key: %d", a.StatusCode)
	}
	if a, _ := ask("GET", "/api/chats?accountId=acc", "key", page, ""); a.StatusCode != http.StatusNotFound {
		t.Fatalf("chats over the port: %d", a.StatusCode)
	}
	if a, _ := ask("OPTIONS", "/api/uploads", "", "http://evil.example", ""); a.Header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("another page may ask")
	}
	a, body := ask("POST", "/api/uploads?accountId=acc&name=a.png", "key", page, "hello")
	if a.StatusCode != 200 || a.Header.Get("Access-Control-Allow-Origin") != page || !strings.Contains(body, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824") {
		t.Fatalf("upload: %d %s", a.StatusCode, body)
	}
}

func TestSentPagesDontRun(t *testing.T) {
	m, err := wa.NewManager(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	_, _ = m.CreateAccount(wa.AccountConfig{ID: "acc", Label: "Me", DisplayName: "Me", PhoneNumber: "+1"})
	s := New(m, Config{})
	defer s.Close()
	blob, err := m.Upload("acc", strings.NewReader("<script>1</script>"), "text/html", "a.html")
	if err != nil {
		t.Fatal(err)
	}
	_ = m.CallbacksFor("acc").OnMessage(domain.MessageRecord{ID: "M", ChatID: "x@s.whatsapp.net", AccountID: "acc", Kind: domain.MessageKindDocument, CreatedAt: domain.NowISO(),
		Media: &domain.MediaAttachment{MediaID: blob.SHA256, Kind: "document", MimeType: "text/html", FileName: "a.html"}})
	w := httptest.NewRecorder()
	s.Inside().ServeHTTP(w, httptest.NewRequest("GET", "/api/file?accountId=acc&messageId=M", nil))
	h := w.Header()
	if w.Code != 200 || h.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(h.Get("Content-Disposition"), "attachment") || h.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("%d %v %s", w.Code, h, w.Body)
	}
	for _, path := range []string{"/api/quiet", "/api/hidden", "/api/link", "/api/stickers?accountId=acc"} {
		w := httptest.NewRecorder()
		s.Inside().ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body)
		}
	}
}
