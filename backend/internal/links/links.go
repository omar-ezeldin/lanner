// Package links finds out what a web address is about: its title, a line or two, and a picture.
//
// The address comes from what somebody typed, so nothing it answers is trusted, and nothing in the own network is
// ever asked: a page may send us on to any address it likes.
package links

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/net/html"
	"golang.org/x/net/html/charset"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
)

const (
	pageLimit    = 2 << 20
	pictureLimit = 6 << 20
	patience     = 8 * time.Second
	keepFound    = 30 * time.Minute
	keepNothing  = time.Minute
	keepMost     = 64
	pictureSide  = 640
)

// Many sites give their title and picture only to programs that say they make a chat's previews. This is the name
// other messengers use for it as well.
const agent = "WhatsApp/2"

// Reader reads pages and remembers them for a while.
type Reader struct {
	client *http.Client
	// Where YouTube tells about its videos
	youtube string

	mu   sync.Mutex
	seen map[string]*entry
}

type entry struct {
	done  chan struct{}
	found *domain.LinkPreview
	until time.Time
}

// New makes a reader for the public web.
func New() *Reader { return with(public) }

func with(allowed func(netip.AddrPort) bool) *Reader {
	dial := &net.Dialer{Timeout: 5 * time.Second, Control: func(_, address string, _ syscall.RawConn) error {
		// After the name was looked up: a name can lead anywhere, and to another place the second time
		at, err := netip.ParseAddrPort(address)
		if err != nil || !allowed(at) {
			return errors.New("links: not a public address")
		}
		return nil
	}}
	return &Reader{
		seen: map[string]*entry{}, youtube: "https://www.youtube.com/oembed",
		client: &http.Client{
			Timeout: patience,
			Transport: &http.Transport{DialContext: dial.DialContext, TLSHandshakeTimeout: 5 * time.Second,
				ForceAttemptHTTP2: true, MaxIdleConns: 4, IdleConnTimeout: 20 * time.Second, MaxResponseHeaderBytes: 64 << 10},
			CheckRedirect: func(r *http.Request, via []*http.Request) error {
				if len(via) >= 6 || !fits(r.URL) {
					return errors.New("links: sent on too often, or to nowhere")
				}
				r.Header.Del("Referer")
				return nil
			},
		},
	}
}

var closed = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
	// These carry an IPv4 address inside
	netip.MustParsePrefix("64:ff9b::/96"), netip.MustParsePrefix("64:ff9b:1::/48"), netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("2001::/32"),
	netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("fec0::/10"),
}

func public(at netip.AddrPort) bool {
	ip := at.Addr().Unmap()
	if at.Port() != 80 && at.Port() != 443 || !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return false
	}
	for _, p := range closed {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}

func fits(u *url.URL) bool {
	return (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" && u.User == nil
}

// Get tells what an address is about, or nil when there is nothing to show. Asked twice at once it looks once.
func (r *Reader) Get(ctx context.Context, address string) *domain.LinkPreview {
	u, err := url.Parse(address)
	if err != nil || len(address) > 2048 || !fits(u) {
		return nil
	}
	r.mu.Lock()
	e := r.seen[address]
	if e != nil {
		select {
		case <-e.done:
			if time.Now().After(e.until) {
				e = nil
			}
		default:
		}
	}
	if e == nil {
		e = &entry{done: make(chan struct{})}
		r.room()
		r.seen[address] = e
		go func() {
			// Its own time: whoever asked may be gone, and the message still wants it
			ctx, stop := context.WithTimeout(context.Background(), patience)
			defer stop()
			found := r.look(ctx, u)
			if found != nil {
				found.URL = address
			}
			e.found, e.until = found, time.Now().Add(keepFound)
			if found == nil {
				e.until = time.Now().Add(keepNothing)
			}
			close(e.done)
		}()
	}
	r.mu.Unlock()
	select {
	case <-e.done:
		if e.found == nil {
			return nil
		}
		out := *e.found
		return &out
	case <-ctx.Done():
		return nil
	}
}

// Ready is what is known already, without waiting.
func (r *Reader) Ready(address string) *domain.LinkPreview {
	r.mu.Lock()
	e := r.seen[address]
	r.mu.Unlock()
	if e == nil {
		return nil
	}
	select {
	case <-e.done:
		if e.found != nil {
			out := *e.found
			return &out
		}
	default:
	}
	return nil
}

// room forgets the one that ends first when there are too many.
func (r *Reader) room() {
	for len(r.seen) >= keepMost {
		first := ""
		for k, e := range r.seen {
			select {
			case <-e.done:
				if first == "" || e.until.Before(r.seen[first].until) {
					first = k
				}
			default:
			}
		}
		if first == "" {
			return
		}
		delete(r.seen, first)
	}
}

func (r *Reader) fetch(ctx context.Context, address, accept string, limit int64) (body []byte, kind string, at *url.URL, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, "", nil, err
	}
	req.Header.Set("User-Agent", agent)
	req.Header.Set("Accept", accept)
	req.Header.Set("Accept-Language", "en;q=0.9, *;q=0.5")
	resp, err := r.client.Do(req)
	if err != nil {
		return nil, "", nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", nil, errors.New("links: " + resp.Status)
	}
	body, err = io.ReadAll(io.LimitReader(resp.Body, limit))
	// What came before it broke off is often enough
	if err != nil && len(body) == 0 {
		return nil, "", nil, err
	}
	return body, resp.Header.Get("Content-Type"), resp.Request.URL, nil
}

func (r *Reader) look(ctx context.Context, u *url.URL) *domain.LinkPreview {
	if id := youTube(u); id != "" {
		if found := r.lookYouTube(ctx, id); found != nil {
			return found
		}
	}
	body, kind, at, err := r.fetch(ctx, u.String(), "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.1", pageLimit)
	if err != nil {
		return nil
	}
	plain, _, _ := mime.ParseMediaType(kind)
	if strings.HasPrefix(plain, "image/") {
		if len(body) == pageLimit {
			body, _, _, _ = r.fetch(ctx, u.String(), "image/*", pictureLimit)
		}
		out := &domain.LinkPreview{Title: short(path.Base(at.Path), 120)}
		if !picture(out, body) {
			return nil
		}
		return out
	}
	if plain != "" && plain != "text/html" && plain != "application/xhtml+xml" {
		return nil
	}
	p := read(body, kind)
	out := &domain.LinkPreview{
		Title: short(p.first("og:title", "twitter:title", "title"), 200),
		// Without one of these there is still the text for search engines
		Description: short(p.first("og:description", "twitter:description", "description"), 300),
		Video:       p.first("og:video", "og:video:url", "og:video:secure_url") != "" || strings.HasPrefix(p.first("og:type"), "video") && !facebookPage(at, p.first("og:url")),
	}
	if src := p.first("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src", "image_src"); src != "" {
		if to, err := at.Parse(src); err == nil && fits(to) {
			if data, _, _, err := r.fetch(ctx, to.String(), "image/jpeg,image/png,image/webp,image/gif", pictureLimit); err == nil {
				picture(out, data)
			}
		}
	}
	if out.Title == "" && out.ThumbURL == "" {
		return nil
	}
	return out
}

func picture(out *domain.LinkPreview, data []byte) bool {
	small, w, h, err := media.Jpeg(data, pictureSide, 78)
	// A dot that counts visitors is not a picture
	if err != nil || w < 32 || h < 32 {
		return false
	}
	out.ThumbURL, out.Width, out.Height = media.DataURL("image/jpeg", small), w, h
	return true
}

// --- YouTube: its pages ask for consent first, but it tells about a video at an address of its own ---

var facebookVideo = regexp.MustCompile(`/(reel|reels|watch|videos|share/[rv])(/|$)`)

// facebookPage: Facebook says of everything it has that it is a video.
func facebookPage(at *url.URL, self string) bool {
	host := strings.ToLower(at.Hostname())
	if host != "facebook.com" && !strings.HasSuffix(host, ".facebook.com") {
		return false
	}
	path, _, _ := strings.Cut(self, "?")
	return !facebookVideo.MatchString(at.Path) && !facebookVideo.MatchString(path)
}

var videoID = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)

func youTube(u *url.URL) string {
	id, parts := "", strings.Split(strings.Trim(u.Path, "/"), "/")
	switch strings.TrimPrefix(strings.TrimPrefix(strings.ToLower(u.Hostname()), "www."), "m.") {
	case "youtu.be":
		id = parts[0]
	case "youtube.com", "music.youtube.com":
		if parts[0] == "watch" {
			id = u.Query().Get("v")
		} else if len(parts) > 1 && (parts[0] == "shorts" || parts[0] == "live" || parts[0] == "embed") {
			id = parts[1]
		}
	}
	if !videoID.MatchString(id) {
		return ""
	}
	return id
}

func (r *Reader) lookYouTube(ctx context.Context, id string) *domain.LinkPreview {
	body, _, _, err := r.fetch(ctx, r.youtube+"?format=json&url="+url.QueryEscape("https://www.youtube.com/watch?v="+id), "application/json", pageLimit)
	if err != nil {
		return nil
	}
	var said struct {
		Title  string `json:"title"`
		Author string `json:"author_name"`
		Thumb  string `json:"thumbnail_url"`
	}
	if json.Unmarshal(body, &said) != nil || said.Title == "" {
		return nil
	}
	out := &domain.LinkPreview{Title: short(said.Title, 200), Description: short(said.Author, 100), Video: true}
	// The wide one has no black bars; old videos don't have it
	for _, src := range []string{strings.Replace(said.Thumb, "/hqdefault.jpg", "/hq720.jpg", 1), said.Thumb} {
		if data, _, _, err := r.fetch(ctx, src, "image/jpeg", pictureLimit); err == nil && picture(out, data) {
			break
		}
	}
	return out
}

// --- What a page says about itself ---

type said map[string]string

func (s said) first(names ...string) string {
	for _, n := range names {
		if v := strings.TrimSpace(s[n]); v != "" {
			return v
		}
	}
	return ""
}

func read(body []byte, kind string) said {
	out := said{}
	in, err := charset.NewReader(bytes.NewReader(body), kind)
	if err != nil {
		in = bytes.NewReader(body)
	}
	z, inTitle := html.NewTokenizer(in), false
	set := func(k, v string) {
		if k = strings.ToLower(k); k != "" && v != "" && out[k] == "" {
			out[k] = v
		}
	}
	for {
		switch z.Next() {
		case html.ErrorToken:
			return out
		case html.TextToken:
			if inTitle {
				set("title", string(z.Text()))
			}
		case html.EndTagToken:
			name, _ := z.TagName()
			if string(name) == "title" {
				inTitle = false
			}
			if string(name) == "head" && out["og:title"] != "" {
				return out
			}
		case html.StartTagToken, html.SelfClosingTagToken:
			t := z.Token()
			at := map[string]string{}
			for _, a := range t.Attr {
				at[a.Key] = a.Val
			}
			switch t.Data {
			case "title":
				inTitle = out["title"] == ""
			case "meta":
				set(at["property"], at["content"])
				set(at["name"], at["content"])
			case "link":
				if strings.EqualFold(at["rel"], "image_src") {
					set("image_src", at["href"])
				}
			}
		}
	}
}

// short makes one line of it, no longer than most letters.
func short(s string, most int) string {
	s = strings.Join(strings.Fields(strings.ToValidUTF8(s, "")), " ")
	if r := []rune(s); len(r) > most {
		s = strings.TrimSpace(string(r[:most-1])) + "…"
	}
	return s
}
