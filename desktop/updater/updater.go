package updater

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Config says which app this is and where its versions are.
type Config struct {
	Version   string
	Channel   string // "stable" or "canary"
	AppID     string
	Repo      string // "owner/name" on GitHub
	PublicKey ed25519.PublicKey
	// Dir holds downloaded installers.
	Dir string
	// Install starts the installer and returns; the app ends right after.
	Install func(path string, restart bool) error
	// Quit ends the app, so the installer can replace it.
	Quit func()

	OS, Arch, Kind string
	// WebURL and APIURL are GitHub's, except in tests.
	WebURL, APIURL string
	Client         *http.Client
	Every          time.Duration
}

// Info and State have the shape of UpdateInfo and UpdateState in docs/contracts.md.
type Info struct {
	Version            string      `json:"version"`
	Channel            string      `json:"channel"`
	Tag                string      `json:"tag"`
	PublishedAt        time.Time   `json:"publishedAt"`
	MinUpdaterVersion  string      `json:"minUpdaterVersion"`
	NotesMarkdown      string      `json:"notesMarkdown"`
	AssetFile          string      `json:"assetFile"`
	AssetSizeBytes     int64       `json:"assetSizeBytes"`
	AssetSHA256        string      `json:"assetSha256"`
	SignatureKeyID     string      `json:"signatureKeyId"`
	SignatureAlgorithm string      `json:"signatureAlgorithm"`
	SignatureVerified  bool        `json:"signatureVerified"`
	Assets             []InfoAsset `json:"assets"`
}

type InfoAsset struct {
	File      string `json:"file"`
	OS        string `json:"os"`
	Arch      string `json:"arch"`
	Kind      string `json:"kind"`
	SizeBytes int64  `json:"sizeBytes"`
	SHA256    string `json:"sha256"`
}

type State struct {
	CurrentVersion  string     `json:"currentVersion"`
	Channel         string     `json:"channel"`
	Phase           string     `json:"phase"`
	AvailableUpdate *Info      `json:"availableUpdate"`
	Progress        int        `json:"progress"`
	BytesDownloaded int64      `json:"bytesDownloaded"`
	TotalBytes      int64      `json:"totalBytes"`
	LastCheckedAt   *time.Time `json:"lastCheckedAt,omitempty"`
	Error           string     `json:"error,omitempty"`
}

type Updater struct {
	cfg Config

	// one looks or downloads at a time
	work sync.Mutex

	mu        sync.Mutex
	state     State
	asset     *Asset
	base      string
	installed bool
}

func New(cfg Config) *Updater {
	if cfg.WebURL == "" {
		cfg.WebURL = "https://github.com"
	}
	if cfg.APIURL == "" {
		cfg.APIURL = "https://api.github.com"
	}
	if cfg.Client == nil {
		cfg.Client = &http.Client{}
	}
	if cfg.Every == 0 {
		cfg.Every = 4 * time.Hour
	}
	return &Updater{cfg: cfg, state: State{CurrentVersion: cfg.Version, Channel: cfg.Channel, Phase: "idle"}}
}

func (u *Updater) State() State {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.state
}

func (u *Updater) set(change func(*State)) {
	u.mu.Lock()
	defer u.mu.Unlock()
	change(&u.state)
}

// Run looks for a new version shortly after the start and then every few hours,
// and fetches it by itself. It is put in when the app is closed.
func (u *Updater) Run(ctx context.Context) {
	wait := 5 * time.Second
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = u.cfg.Every
		if info, err := u.Check(ctx); err != nil {
			// No connection just now: nothing the person has to deal with
			u.looked()
			wait = min(u.cfg.Every, 15*time.Minute)
		} else if info != nil {
			if err := u.Download(ctx); err != nil {
				wait = min(u.cfg.Every, 15*time.Minute)
			}
		}
	}
}

// looked puts away the error of a look nobody asked for. An update that is ready stays ready.
func (u *Updater) looked() {
	u.set(func(s *State) {
		if s.Phase == "error" {
			s.Phase, s.Error = "idle", ""
		}
	})
}

// Check asks for the newest version of this channel. Nil: there is nothing newer.
func (u *Updater) Check(ctx context.Context) (*Info, error) {
	u.work.Lock()
	defer u.work.Unlock()
	before := u.State()
	if before.Phase == "restarting" {
		return before.AvailableUpdate, nil
	}
	u.set(func(s *State) { s.Phase, s.Error = "checking", "" })
	info, asset, base, err := u.find(ctx)
	now := time.Now().UTC()
	if err != nil {
		u.set(func(s *State) {
			// What is downloaded already stays good
			if before.Phase == "ready" {
				s.Phase = "ready"
				return
			}
			s.Phase, s.Error = "error", words(err)
		})
		return nil, err
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	u.state.LastCheckedAt = &now
	if info == nil {
		u.state.Phase, u.state.AvailableUpdate = "up-to-date", nil
		return nil, nil
	}
	if before.Phase == "ready" && u.asset != nil && u.asset.SHA256 == asset.SHA256 {
		u.state.Phase = "ready"
		return u.state.AvailableUpdate, nil
	}
	u.asset, u.base = asset, base
	u.state.Phase, u.state.AvailableUpdate = "available", info
	u.state.Progress, u.state.BytesDownloaded, u.state.TotalBytes = 0, 0, asset.Size
	return info, nil
}

func (u *Updater) find(ctx context.Context) (*Info, *Asset, string, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	releases := u.cfg.WebURL + "/" + u.cfg.Repo + "/releases"
	places := []string{releases + "/latest/download"}
	if u.cfg.Channel != "stable" {
		tags, err := u.newestTags(ctx)
		if err != nil {
			return nil, nil, "", err
		}
		places = nil
		for _, tag := range tags[:min(len(tags), 4)] {
			places = append(places, releases+"/download/"+tag)
		}
	}
	// GitHub names a version some minutes before its files are built; until then the one before it is the newest
	var raw []byte
	base, err := "", errMissing
	for _, base = range places {
		if raw, err = u.get(ctx, base+"/manifest.json", 1<<20); !errors.Is(err, errMissing) {
			break
		}
	}
	if errors.Is(err, errMissing) {
		return nil, nil, "", nil // nothing released yet
	}
	if err != nil {
		return nil, nil, "", err
	}
	signature, err := u.get(ctx, base+"/manifest.json.sig", 1<<10)
	if err != nil {
		return nil, nil, "", err
	}
	m, err := ReadManifest(raw, signature, u.cfg.PublicKey)
	if err != nil {
		return nil, nil, "", err
	}
	if m.AppID != u.cfg.AppID || m.Channel != u.cfg.Channel {
		return nil, nil, "", errors.New("the update is for another app")
	}
	if !Newer(m.Version, u.cfg.Version) {
		return nil, nil, "", nil
	}
	asset, err := m.AssetFor(u.cfg.OS, u.cfg.Arch, u.cfg.Kind)
	if err != nil {
		return nil, nil, "", err
	}
	info := &Info{
		Version: m.Version, Channel: m.Channel, Tag: m.Tag, PublishedAt: m.PublishedAt, NotesMarkdown: m.NotesMarkdown,
		AssetFile: asset.File, AssetSizeBytes: asset.Size, AssetSHA256: asset.SHA256,
		SignatureKeyID: hex.EncodeToString(u.cfg.PublicKey[:4]), SignatureAlgorithm: "Ed25519", SignatureVerified: true,
	}
	for _, a := range m.Assets {
		info.Assets = append(info.Assets, InfoAsset{a.File, a.OS, a.Arch, a.Kind, a.Size, a.SHA256})
	}
	return info, asset, base, nil
}

// newestTags, the newest first: test versions are marked as such on GitHub, so "latest" never shows them.
func (u *Updater) newestTags(ctx context.Context) ([]string, error) {
	// The page's own feed first: the API answers only 60 times an hour for everybody
	// behind the same address, which one provider can share among many homes.
	feed, err := u.get(ctx, u.cfg.WebURL+"/"+u.cfg.Repo+"/releases.atom", 4<<20)
	if err == nil {
		var tags []string
		for _, m := range feedTag.FindAllSubmatch(feed, -1) {
			tags = append(tags, string(m[1]))
		}
		if found := u.newest(tags); len(found) > 0 {
			return found, nil
		}
	}
	return u.newestFromAPI(ctx)
}

var feedTag = regexp.MustCompile(`/releases/tag/([^"/<>?#]+)"`)

func (u *Updater) newest(tags []string) []string {
	var found []string
	for _, tag := range tags {
		if strings.Contains(tag, "-"+u.cfg.Channel+".") && safeName.MatchString(tag) && !slices.Contains(found, tag) {
			found = append(found, tag)
		}
	}
	slices.SortStableFunc(found, func(a, b string) int {
		a, b = strings.TrimPrefix(a, "v"), strings.TrimPrefix(b, "v")
		switch {
		case Newer(a, b):
			return -1
		case Newer(b, a):
			return 1
		}
		return 0
	})
	return found
}

func (u *Updater) newestFromAPI(ctx context.Context) ([]string, error) {
	raw, err := u.get(ctx, u.cfg.APIURL+"/repos/"+u.cfg.Repo+"/releases?per_page=30", 4<<20)
	if errors.Is(err, errMissing) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var list []struct {
		Tag   string `json:"tag_name"`
		Draft bool   `json:"draft"`
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, err
	}
	var tags []string
	for _, r := range list {
		if !r.Draft {
			tags = append(tags, r.Tag)
		}
	}
	return u.newest(tags), nil
}

// Download fetches the installer and checks it. One that is there already is used.
func (u *Updater) Download(ctx context.Context) error {
	u.work.Lock()
	defer u.work.Unlock()
	u.mu.Lock()
	asset, base, phase := u.asset, u.base, u.state.Phase
	u.mu.Unlock()
	if phase == "ready" || phase == "restarting" {
		return nil
	}
	if asset == nil {
		return errors.New("there is nothing to download")
	}
	fail := func(err error) error {
		u.set(func(s *State) { s.Phase, s.Error = "error", words(err) })
		return err
	}
	path := filepath.Join(u.cfg.Dir, asset.File)
	if fits(path, asset) != nil {
		if err := u.fetch(ctx, base+"/"+asset.File, path, asset); err != nil {
			return fail(err)
		}
	}
	u.set(func(s *State) {
		s.Phase, s.Progress, s.BytesDownloaded, s.Error = "ready", 100, asset.Size, ""
	})
	return nil
}

func (u *Updater) fetch(ctx context.Context, url, path string, asset *Asset) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	// Older installers, and a download that broke off
	_ = os.RemoveAll(u.cfg.Dir)
	if err := os.MkdirAll(u.cfg.Dir, 0o700); err != nil {
		return err
	}
	u.set(func(s *State) {
		s.Phase, s.Progress, s.BytesDownloaded, s.TotalBytes, s.Error = "downloading", 0, 0, asset.Size, ""
	})
	body, err := u.open(ctx, url)
	if err != nil {
		return err
	}
	defer body.Close()
	part := path + ".part"
	file, err := os.OpenFile(part, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(io.MultiWriter(file, &meter{u: u, total: asset.Size}), io.LimitReader(body, asset.Size+1))
	if closed := file.Close(); err == nil {
		err = closed
	}
	if err == nil {
		u.set(func(s *State) { s.Phase = "verifying" })
		err = fits(part, asset)
	}
	if err == nil {
		err = os.Rename(part, path)
	}
	if err != nil {
		_ = os.Remove(part)
	}
	return err
}

type meter struct {
	u           *Updater
	done, total int64
}

func (m *meter) Write(p []byte) (int, error) {
	m.done += int64(len(p))
	m.u.set(func(s *State) {
		s.BytesDownloaded, s.Progress = min(m.done, m.total), int(min(100, m.done*100/m.total))
	})
	return len(p), nil
}

// ErrDamaged means the file isn't the one that was signed.
var ErrDamaged = errors.New("the downloaded file is not the one that was released")

func fits(path string, asset *Asset) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	sum := sha256.New()
	size, err := io.Copy(sum, file)
	if err != nil {
		return err
	}
	if size != asset.Size || hex.EncodeToString(sum.Sum(nil)) != asset.SHA256 {
		return ErrDamaged
	}
	return nil
}

// Apply closes the app, puts the new version in and starts it.
func (u *Updater) Apply() error {
	if err := u.install(true); err != nil {
		return err
	}
	u.set(func(s *State) { s.Phase = "restarting" })
	if u.cfg.Quit != nil {
		// After the answer to the window
		time.AfterFunc(300*time.Millisecond, u.cfg.Quit)
	}
	return nil
}

// Closing puts in what is ready, quietly, while the app ends. It does nothing otherwise.
func (u *Updater) Closing() { _ = u.install(false) }

func (u *Updater) install(restart bool) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.installed {
		return nil
	}
	if u.state.Phase != "ready" || u.asset == nil {
		return errors.New("the update isn't downloaded yet")
	}
	path := filepath.Join(u.cfg.Dir, u.asset.File)
	// It has been lying on the disk since the download
	if err := fits(path, u.asset); err != nil {
		u.state.Phase, u.state.Error = "error", words(err)
		return err
	}
	if err := u.cfg.Install(path, restart); err != nil {
		return fmt.Errorf("the installer didn't start: %w", err)
	}
	u.installed = true
	return nil
}

var errMissing = errors.New("not there")

func (u *Updater) open(ctx context.Context, url string) (io.ReadCloser, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Lanner")
	res, err := u.cfg.Client.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode == http.StatusOK {
		return res.Body, nil
	}
	res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return nil, errMissing
	}
	return nil, refused(res.StatusCode)
}

func (u *Updater) get(ctx context.Context, url string, most int64) ([]byte, error) {
	body, err := u.open(ctx, url)
	if err != nil {
		return nil, err
	}
	defer body.Close()
	return io.ReadAll(io.LimitReader(body, most))
}

// refused is an answer that isn't the file.
type refused int

func (r refused) Error() string { return fmt.Sprintf("GitHub answered %d", int(r)) }

func words(err error) string {
	var no refused
	var disk *os.PathError
	switch {
	case errors.As(err, &no) && (no == http.StatusForbidden || no == http.StatusTooManyRequests):
		return "GitHub gets too many questions from your network right now. Try again in an hour."
	case errors.As(err, &no):
		return fmt.Sprintf("GitHub has a problem (it answered %d). Try again later.", int(no))
	case errors.As(err, &disk):
		return "The update couldn’t be saved on this computer. Is the disk full?"
	case errors.Is(err, context.DeadlineExceeded):
		return "GitHub took too long to answer. Try again."
	case errors.Is(err, ErrSignature):
		return "This update isn’t signed by Lanner, so it wasn’t used."
	case errors.Is(err, ErrDamaged):
		return "The download was damaged, so it wasn’t used. Try again."
	default:
		return "Check your connection and try again."
	}
}
