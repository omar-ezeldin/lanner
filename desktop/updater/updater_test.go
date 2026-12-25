package updater

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type shop struct {
	*httptest.Server
	private ed25519.PrivateKey
	public  ed25519.PublicKey
	files   map[string][]byte
	tags    []string
}

func newShop(t *testing.T) *shop {
	public, private, _ := ed25519.GenerateKey(nil)
	s := &shop{private: private, public: public, files: map[string][]byte{}}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/repos/o/r/releases" {
			var list []map[string]any
			for _, tag := range s.tags {
				list = append(list, map[string]any{"tag_name": tag})
			}
			_ = json.NewEncoder(w).Encode(list)
			return
		}
		body, ok := s.files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(body)
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *shop) release(version string, change func(*Manifest)) {
	body := []byte("installer " + version)
	sum := sha256.Sum256(body)
	m := Manifest{SchemaVersion: 1, AppID: "app", Channel: "canary", Version: version, Tag: "v" + version, NotesMarkdown: "- new",
		Assets: []Asset{{File: "L-" + version + "-setup.exe", OS: "windows", Arch: "amd64", Kind: "nsis", Size: int64(len(body)), SHA256: hex.EncodeToString(sum[:])}}}
	if change != nil {
		change(&m)
	}
	raw, _ := json.Marshal(m)
	at := "/o/r/releases/download/v" + version + "/"
	s.files[at+"manifest.json"], s.files[at+"manifest.json.sig"] = raw, ed25519.Sign(s.private, raw)
	s.files[at+"L-"+version+"-setup.exe"] = body
	s.tags = append(s.tags, "v"+version)
}

func (s *shop) updater(t *testing.T, version string, ran *[]string) *Updater {
	return New(Config{Version: version, Channel: "canary", AppID: "app", Repo: "o/r", PublicKey: s.public, Dir: filepath.Join(t.TempDir(), "u"),
		OS: "windows", Arch: "amd64", Kind: "nsis", WebURL: s.URL, APIURL: s.URL,
		Install: func(path string, restart bool) error {
			how := "quiet"
			if restart {
				how = "restart"
			}
			*ran = append(*ran, filepath.Base(path)+" "+how)
			return nil
		}})
}

func TestTheWholeWay(t *testing.T) {
	s, ran, ctx := newShop(t), []string{}, context.Background()
	s.release("0.1.0-canary.9", nil)
	s.release("0.1.0-canary.10", nil)
	s.tags = append(s.tags, "v9.0.0", "nonsense")
	u := s.updater(t, "0.1.0-canary.2", &ran)
	info, err := u.Check(ctx)
	if err != nil || info == nil || info.Version != "0.1.0-canary.10" {
		t.Fatalf("wanted canary.10, got %+v %v", info, err)
	}
	u.Closing()
	if len(ran) != 0 {
		t.Fatal("installed before the download")
	}
	if err := u.Download(ctx); err != nil || u.State().Phase != "ready" {
		t.Fatal(err, u.State())
	}
	if _, err := u.Check(ctx); err != nil || u.State().Phase != "ready" {
		t.Fatal("a second look lost the download", u.State())
	}
	u.Closing()
	u.Closing()
	if strings.Join(ran, ",") != "L-0.1.0-canary.10-setup.exe quiet" {
		t.Fatal(ran)
	}
}

func TestOneThatIsStillBeingBuilt(t *testing.T) {
	s, ran := newShop(t), []string{}
	s.release("0.1.0-canary.8", nil)
	s.release("0.1.0-canary.9", nil)
	s.tags = append(s.tags, "v0.1.0-canary.10")
	u := s.updater(t, "0.1.0-canary.2", &ran)
	if info, err := u.Check(context.Background()); err != nil || info == nil || info.Version != "0.1.0-canary.9" {
		t.Fatalf("wanted the newest that is there, got %+v %v", info, err)
	}
}

func TestNothingToDo(t *testing.T) {
	s, ran := newShop(t), []string{}
	u := s.updater(t, "0.2.0-canary.1", &ran)
	if info, err := u.Check(context.Background()); info != nil || err != nil {
		t.Fatal("nothing is released yet", info, err)
	}
	s.release("0.2.0-canary.1", nil)
	s.release("0.1.0-canary.7", nil)
	if info, _ := u.Check(context.Background()); info != nil || u.State().Phase != "up-to-date" {
		t.Fatal("went back or stayed", info)
	}
}

func TestWhatIsRefused(t *testing.T) {
	ctx := context.Background()
	at := "/o/r/releases/download/v1.0.0-canary.1/"
	cases := map[string]func(*shop){
		"changed list": func(s *shop) {
			s.release("1.0.0-canary.1", nil)
			s.files[at+"manifest.json"] = append(s.files[at+"manifest.json"], ' ')
		},
		"no signature": func(s *shop) { s.release("1.0.0-canary.1", nil); delete(s.files, at+"manifest.json.sig") },
		"another key": func(s *shop) {
			_, other, _ := ed25519.GenerateKey(nil)
			s.private = other
			s.release("1.0.0-canary.1", nil)
		},
		"another app": func(s *shop) { s.release("1.0.0-canary.1", func(m *Manifest) { m.AppID = "other" }) },
		"a path":      func(s *shop) { s.release("1.0.0-canary.1", func(m *Manifest) { m.Assets[0].File = "../../x.exe" }) },
		"old version, new tag": func(s *shop) {
			s.release("1.0.0-canary.1", func(m *Manifest) { m.Version = "0.0.1-canary.1" })
		},
	}
	for name, make := range cases {
		s, ran := newShop(t), []string{}
		make(s)
		u := s.updater(t, "0.5.0-canary.1", &ran)
		if info, _ := u.Check(ctx); info != nil {
			t.Errorf("%s: was offered", name)
		}
		if err := u.Download(ctx); err == nil {
			t.Errorf("%s: was downloaded", name)
		}
	}
}

func TestDamagedFiles(t *testing.T) {
	s, ran, ctx := newShop(t), []string{}, context.Background()
	s.release("1.0.0-canary.1", nil)
	file := "/o/r/releases/download/v1.0.0-canary.1/L-1.0.0-canary.1-setup.exe"
	good := s.files[file]
	s.files[file] = []byte("installer 1.0.0-canary.X")
	u := s.updater(t, "0.5.0-canary.1", &ran)
	_, _ = u.Check(ctx)
	if err := u.Download(ctx); !errors.Is(err, ErrDamaged) {
		t.Fatal(err)
	}
	if left, _ := os.ReadDir(u.cfg.Dir); len(left) != 0 {
		t.Fatal("left something behind")
	}
	s.files[file] = good
	_, _ = u.Check(ctx)
	if err := u.Download(ctx); err != nil {
		t.Fatal(err)
	}
	// Swapped on the disk after the check
	_ = os.WriteFile(filepath.Join(u.cfg.Dir, "L-1.0.0-canary.1-setup.exe"), []byte("installer 1.0.0-canary.Z"), 0o600)
	if err := u.Apply(); !errors.Is(err, ErrDamaged) || len(ran) != 0 {
		t.Fatal("ran a swapped file", err, ran)
	}
}

func TestTheFeedIsEnough(t *testing.T) {
	s, ran, ctx := newShop(t), []string{}, context.Background()
	s.release("0.1.0-canary.9", nil)
	s.release("0.1.0-canary.10", nil)
	s.tags = nil // as good as an API that has had enough
	s.files["/o/r/releases.atom"] = []byte(`<link rel="alternate" href="https://github.com/o/r/releases/tag/v0.1.0-canary.9"/>
		<link href="https://github.com/o/r/releases/tag/v0.1.0-canary.10"/><link href="https://github.com/o/r/releases/tag/v9.0.0"/>`)
	info, err := s.updater(t, "0.1.0-canary.2", &ran).Check(ctx)
	if err != nil || info == nil || info.Version != "0.1.0-canary.10" {
		t.Fatalf("%+v %v", info, err)
	}
}

func TestItSaysWhatIsWrong(t *testing.T) {
	for code, want := range map[int]string{403: "too many questions", 429: "too many questions", 502: "answered 502"} {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(code) }))
		u := New(Config{Version: "0.1.0-canary.2", Channel: "canary", Repo: "o/r", WebURL: s.URL, APIURL: s.URL})
		if _, err := u.Check(context.Background()); err == nil || !strings.Contains(u.State().Error, want) {
			t.Errorf("%d: %q", code, u.State().Error)
		}
		s.Close()
	}
}

func TestAReadyOneStaysReadyWithoutAConnection(t *testing.T) {
	s, ran := newShop(t), []string{}
	s.release("0.1.0-canary.9", nil)
	u := s.updater(t, "0.1.0-canary.2", &ran)
	if _, err := u.Check(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := u.Download(context.Background()); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if _, err := u.Check(context.Background()); err == nil {
		t.Fatal("the shop is closed")
	}
	u.looked()
	u.Closing()
	if len(ran) != 1 {
		t.Fatalf("forgotten: %+v", u.State())
	}
}
