package wa

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// How many stickers from chats the picker shows, beside the kept ones. They are loaded one by one, as they come into view.
const stickersShown = 200

// The phone may take long to send one again, and the window has six connections for everything.
var stickerPatience = 1500 * time.Millisecond

// keptSticker is one of the favorites, or one the phone used lately. Its picture is in
// the folder "stickers" once it was seen, so that it outlives the message it came with.
type keptSticker struct {
	Raw      []byte    `json:"raw,omitempty"` // a sticker message, to load it with
	SHA      string    `json:"sha,omitempty"`
	Favorite time.Time `json:"favorite,omitzero"`
	Used     time.Time `json:"used,omitzero"`
	Width    int       `json:"width,omitempty"`
	Height   int       `json:"height,omitempty"`
}

type shelf struct {
	mu     sync.Mutex
	dir    string
	Asked  bool                   `json:"asked2"` // the phone's favorites were asked for, with their sounds
	Sounds bool                   `json:"sounds"` // stickers from before have their sounds
	People bool                   `json:"people"` // and its contacts
	Mutes  bool                   `json:"mutes"`  // and its mutes
	Kept   map[string]keptSticker `json:"kept"`
}

func (s *shelf) with(dir string, do func() (save bool)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	file := filepath.Join(dir, "stickers.json")
	if s.Kept == nil {
		if raw, err := os.ReadFile(file); err == nil {
			_ = json.Unmarshal(raw, s)
		}
		if s.Kept == nil {
			s.Kept = map[string]keptSticker{}
		}
	}
	if !do() {
		return
	}
	if raw, err := json.Marshal(s); err == nil {
		if os.WriteFile(file+".new", raw, 0o600) == nil {
			_ = os.Rename(file+".new", file)
		}
	}
}

func (a *managedAccount) keptSticker(id string) (k keptSticker, ok bool) {
	a.shelf.with(a.dir, func() bool { k, ok = a.shelf.Kept[id]; return false })
	return k, ok
}

// keep takes over what the phone says about its stickers.
func (a *managedAccount) keep(news map[string]func(*keptSticker)) {
	a.shelf.with(a.dir, func() bool {
		for id, change := range news {
			k, known := a.shelf.Kept[id]
			change(&k)
			if !known && k.SHA != "" {
				// The same picture under another file: it was sent up again
				for other, before := range a.shelf.Kept {
					if before.SHA == k.SHA {
						change(&before)
						id, k = other, before
						break
					}
				}
			}
			if k.Favorite.IsZero() && k.Used.IsZero() {
				delete(a.shelf.Kept, id)
			} else {
				a.shelf.Kept[id] = k
			}
		}
		return true
	})
}

func (a *managedAccount) stickerPath(id string) string {
	return filepath.Join(a.dir, "stickers", filepath.Base(id)+".webp")
}

func stickerURL(accountID, id string) string {
	return "/api/sticker?" + url.Values{"accountId": {accountID}, "id": {id}}.Encode()
}

func shown(mime string) bool { return mime == "" || strings.HasPrefix(mime, "image/") }

// Stickers lists the favorites, the ones used lately and the ones that came in chats, each once.
func (m *Manager) Stickers(accountID string) ([]domain.ClipChoice, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return nil, err
	}
	sent, err := acc.store.Stickers()
	if err != nil {
		return nil, mapStoreErr(err)
	}
	out, at := []domain.ClipChoice{}, map[string]int{}
	add := func(c domain.ClipChoice, keys ...string) {
		for _, k := range keys {
			if i, ok := at[k]; ok && k != "" {
				if out[i].UsedAt < c.UsedAt {
					out[i].UsedAt = c.UsedAt
				}
				return
			}
		}
		for _, k := range keys {
			if k != "" {
				at[k] = len(out)
			}
		}
		c.URL = stickerURL(accountID, c.ID)
		c.Label, c.MimeType = cmp.Or(c.Label, "Sticker"), cmp.Or(c.MimeType, "image/webp")
		c.Width, c.Height = cmp.Or(c.Width, 512), cmp.Or(c.Height, 512)
		out = append(out, c)
	}
	kept := 0
	acc.shelf.with(acc.dir, func() bool {
		ids := make([]string, 0, len(acc.shelf.Kept))
		for id := range acc.shelf.Kept {
			ids = append(ids, id)
		}
		slices.SortFunc(ids, func(x, y string) int {
			a, b := acc.shelf.Kept[x], acc.shelf.Kept[y]
			return cmp.Or(b.Favorite.Compare(a.Favorite), b.Used.Compare(a.Used), strings.Compare(x, y))
		})
		for _, id := range ids {
			k := acc.shelf.Kept[id]
			c := domain.ClipChoice{ID: id, Width: k.Width, Height: k.Height, Favorite: !k.Favorite.IsZero()}
			if !k.Used.IsZero() {
				c.UsedAt = domain.FormatTimestamp(k.Used)
			}
			if stickerAudio(k.Raw) != nil {
				c.SoundURL = soundURL(accountID, id)
			}
			add(c, id, k.SHA)
		}
		kept = len(out)
		return false
	})
	for _, s := range sent {
		var msg waE2E.Message
		if proto.Unmarshal(s.Raw, &msg) != nil || !shown(s.Media.MimeType) || len(out) >= kept+stickersShown {
			continue
		}
		c := domain.ClipChoice{ID: s.ID, Label: s.Media.Caption, MimeType: s.Media.MimeType, SizeBytes: s.Media.SizeBytes, Width: s.Media.Width, Height: s.Media.Height}
		if s.FromMe {
			c.UsedAt = s.CreatedAt
		}
		sticker := msg.GetStickerMessage()
		if audible(sticker.GetAudioMessage()) {
			c.SoundURL = soundURL(accountID, s.ID)
		}
		add(c, hex.EncodeToString(sticker.GetFileEncSHA256()), cmp.Or(hex.EncodeToString(sticker.GetFileSHA256()), s.SHA256))
	}
	return out, nil
}

// StickerFile gives a sticker's picture: a kept one by its key, any other by its message. The phone
// is asked to send a favorite up again when WhatsApp has deleted it, all that are missed in one request; never for
// those of messages.
func (m *Manager) StickerFile(ctx context.Context, accountID, id string) (string, error) {
	return m.stickerFile(ctx, accountID, id, time.Minute)
}

// StickerSoon is StickerFile for a list that shows many: it waits a moment only. What takes longer goes on by itself,
// and the error says that it can be asked for again.
func (m *Manager) StickerSoon(ctx context.Context, accountID, id string) (string, error) {
	return m.stickerFile(ctx, accountID, id, stickerPatience)
}

func (m *Manager) stickerFile(ctx context.Context, accountID, id string, patience time.Duration) (string, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return "", err
	}
	kept, isKept := acc.keptSticker(id)
	path, raw, sha := acc.stickerPath(id), kept.Raw, ""
	if !isKept {
		f, err := acc.store.MessageFile(id)
		if err != nil {
			return "", mapStoreErr(err)
		}
		if !shown(f.Mime) {
			return "", domain.NewTransportError(domain.ErrCodeNotFound, "not a picture", false)
		}
		raw, sha = f.Raw, f.SHA256
	}
	have := func() string {
		if isKept {
			if st, err := os.Stat(path); err == nil && st.Size() > 0 {
				return path
			}
		} else if blob, err := acc.media.FindByHash(sha); err == nil {
			return blob.Path
		}
		return ""
	}
	if p := have(); p != "" {
		return p, nil
	}
	none := domain.NewTransportError(domain.ErrCodeNotFound, "the sticker is not here", false)
	phone := acc.phone()
	if phone == nil || len(raw) == 0 {
		return "", none
	}
	coming := domain.NewTransportError(domain.ErrCodeDisconnected, "the sticker is on its way", true)
	soon, stopWaiting := context.WithTimeout(ctx, patience)
	defer stopWaiting()
	first, done := m.once(soon, "sticker "+accountID+id)
	if !first {
		if !isKept {
			if f, err := acc.store.MessageFile(id); err == nil {
				sha = f.SHA256
			}
		}
		if p := have(); p != "" {
			return p, nil
		}
		if soon.Err() != nil {
			return "", coming
		}
		return "", none
	}
	type result struct {
		path string
		err  error
	}
	came := make(chan result, 1)
	go func() {
		defer done()
		ctx, stop := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
		defer stop()
		p, err := m.fetchSticker(ctx, acc, phone, id, kept, isKept, raw)
		came <- result{p, err}
	}()
	select {
	case r := <-came:
		return r.path, r.err
	case <-soon.Done():
		return "", coming
	}
}

func (m *Manager) fetchSticker(ctx context.Context, acc *managedAccount, phone Phone, id string, kept keptSticker, isKept bool, raw []byte) (string, error) {
	data, err := phone.Sticker(ctx, raw)
	if isKept && noLonger(err) {
		sum, _ := hex.DecodeString(kept.SHA)
		again, failed := phone.StickerAgain(ctx, raw, sum)
		if failed != nil {
			return "", failed
		}
		data, err = phone.Sticker(ctx, again)
		if err == nil {
			acc.keep(map[string]func(*keptSticker){id: func(k *keptSticker) { k.Raw = again }})
		}
	}
	if err != nil {
		return "", err
	}
	if !isKept {
		blob, err := acc.media.PutBytes(data, "image/webp", "")
		if err != nil {
			return "", domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
		}
		err = acc.store.SetFile(id, blob.SHA256)
		m.dropFiles(acc)
		return blob.Path, mapStoreErr(err)
	}
	if err := acc.putSticker(id, data); err != nil {
		return "", err
	}
	sum := sha256.Sum256(data)
	acc.keep(map[string]func(*keptSticker){id: func(k *keptSticker) { k.SHA = hex.EncodeToString(sum[:]) }})
	return acc.stickerPath(id), nil
}

func (a *managedAccount) putSticker(id string, data []byte) error {
	return putFile(a.stickerPath(id), data)
}

func putFile(path string, data []byte) error {
	err := os.MkdirAll(filepath.Dir(path), 0o700)
	if err == nil {
		err = os.WriteFile(path+".new", data, 0o600)
	}
	if err == nil {
		err = os.Rename(path+".new", path)
	}
	if err != nil {
		return domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	return nil
}

// stickerKey is the key a sticker is kept under: the message's own, unless one of the kept ones is the same.
func (a *managedAccount) stickerKey(id string) (key string, raw []byte, sha string, err error) {
	if _, ok := a.keptSticker(id); ok {
		return id, nil, "", nil
	}
	f, err := a.store.MessageFile(id)
	if err != nil {
		return "", nil, "", mapStoreErr(err)
	}
	var msg waE2E.Message
	_ = proto.Unmarshal(f.Raw, &msg)
	sticker := msg.GetStickerMessage()
	sha = cmp.Or(hex.EncodeToString(sticker.GetFileSHA256()), f.SHA256)
	key = cmp.Or(hex.EncodeToString(sticker.GetFileEncSHA256()), sha)
	if key == "" {
		return "", nil, "", domain.NewTransportError(domain.ErrCodeNotFound, "not a sticker", false)
	}
	a.shelf.with(a.dir, func() bool {
		for other, k := range a.shelf.Kept {
			if other == key || (sha != "" && k.SHA == sha) {
				key = other
				break
			}
		}
		return false
	})
	return key, f.Raw, sha, nil
}

// --- Sounds ---

func soundURL(accountID, id string) string {
	return "/api/sticker/sound?" + url.Values{"accountId": {accountID}, "id": {id}}.Encode()
}

func audible(a *waE2E.AudioMessage) bool {
	return a.GetDirectPath() != "" && len(a.GetFileEncSHA256()) > 0
}

func stickerAudio(raw []byte) *waE2E.AudioMessage {
	var msg waE2E.Message
	if len(raw) == 0 || proto.Unmarshal(raw, &msg) != nil {
		return nil
	}
	if a := msg.GetStickerMessage().GetAudioMessage(); audible(a) {
		return a
	}
	return nil
}

// StickerSound gives a sticker's sound, from this computer or, the first time, from WhatsApp.
func (m *Manager) StickerSound(ctx context.Context, accountID, id string) (path, mime string, err error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return "", "", err
	}
	kept, isKept := acc.keptSticker(id)
	raw := kept.Raw
	if !isKept {
		f, err := acc.store.MessageFile(id)
		if err != nil {
			return "", "", mapStoreErr(err)
		}
		raw = f.Raw
	}
	none := domain.NewTransportError(domain.ErrCodeNotFound, "this sticker has no sound here", false)
	sound := stickerAudio(raw)
	if sound == nil {
		return "", "", none
	}
	mime, _, _ = strings.Cut(sound.GetMimetype(), ";")
	if !strings.HasPrefix(mime, "audio/") {
		mime = "audio/ogg"
	}
	path = filepath.Join(acc.dir, "stickers", hex.EncodeToString(sound.GetFileEncSHA256())+".sound")
	have := func() bool { st, err := os.Stat(path); return err == nil && st.Size() > 0 }
	if have() {
		return path, mime, nil
	}
	first, done := m.once(ctx, "sound "+path)
	if !first {
		if have() {
			return path, mime, nil
		}
		return "", "", none
	}
	defer done()
	phone := acc.phone()
	if phone == nil {
		return "", "", none
	}
	ask, err := proto.Marshal(&waE2E.Message{AudioMessage: sound})
	if err != nil {
		return "", "", err
	}
	ctx, stop := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer stop()
	data, err := phone.Sticker(ctx, ask)
	if err != nil {
		return "", "", err
	}
	return path, mime, putFile(path, data)
}

// oldSounds gives the stickers from before the sounds they came with. Once per account.
func (m *Manager) oldSounds(acc *managedAccount) {
	if !acc.begin() {
		return
	}
	defer acc.work.Done()
	done := false
	acc.shelf.with(acc.dir, func() bool { done = acc.shelf.Sounds; return false })
	if done {
		return
	}
	all, err := acc.store.Stickers()
	if err != nil {
		return
	}
	found := map[string]string{}
	for _, s := range all {
		if s.Media.SoundURL == "" && stickerAudio(s.Raw) != nil {
			found[s.ID] = soundURL(acc.summary.ID, s.ID)
		}
	}
	if len(found) > 0 && acc.store.SetStickerSounds(found) != nil {
		return
	}
	acc.shelf.with(acc.dir, func() bool { acc.shelf.Sounds = true; return true })
}

// SetStickerFavorite keeps a sticker, or lets go of it, here and on the phone. It counts here also when the phone
// can't be told; onPhone says whether it was.
func (m *Manager) SetStickerFavorite(ctx context.Context, accountID, id string, on bool) (onPhone bool, err error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return false, err
	}
	key, raw, sha, err := acc.stickerKey(id)
	if err != nil {
		return false, err
	}
	if _, kept := acc.keptSticker(key); on && !kept {
		path, err := m.StickerFile(ctx, accountID, id)
		if err != nil {
			return false, err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return false, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
		}
		if err := acc.putSticker(key, data); err != nil {
			return false, err
		}
	}
	before, _ := acc.keptSticker(key)
	acc.keep(map[string]func(*keptSticker){key: func(k *keptSticker) {
		k.Favorite = time.Time{}
		if on {
			k.Favorite = time.Now()
		}
		if len(k.Raw) == 0 {
			k.Raw, k.SHA = raw, cmp.Or(sha, k.SHA)
		}
	}})
	phone := acc.phone()
	k, was := acc.keptSticker(key)
	if !was {
		k = before
	}
	if phone == nil {
		return false, nil
	}
	ctx, stop := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
	defer stop()
	var picture []byte
	if on {
		path, err := m.StickerFile(ctx, accountID, key)
		if err != nil {
			return false, nil
		}
		if picture, err = os.ReadFile(path); err != nil || len(picture) == 0 {
			return false, nil
		}
		sum := sha256.Sum256(picture)
		k.SHA = hex.EncodeToString(sum[:])
		acc.keep(map[string]func(*keptSticker){key: func(k *keptSticker) { k.SHA = hex.EncodeToString(sum[:]) }})
	}
	return phone.FavoriteSticker(ctx, k, picture) == nil, nil
}

// StickerInfo says what a sticker is called and who made it, as its file has it.
func (m *Manager) StickerInfo(ctx context.Context, accountID, id string) (domain.StickerInfo, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return domain.StickerInfo{}, err
	}
	key, _, _, err := acc.stickerKey(id)
	if err != nil {
		return domain.StickerInfo{}, err
	}
	kept, _ := acc.keptSticker(key)
	info := domain.StickerInfo{Favorite: !kept.Favorite.IsZero()}
	// Without the file the rest is still true
	if path, err := m.StickerFile(ctx, accountID, id); err == nil {
		if data, err := os.ReadFile(path); err == nil {
			info.Name, info.Owner = stickerPack(data)
		}
	}
	return info, nil
}

// stickerPack reads what sticker makers write into the picture: JSON in its EXIF part.
func stickerPack(webp []byte) (name, owner string) {
	if len(webp) < 12 || string(webp[:4]) != "RIFF" || string(webp[8:12]) != "WEBP" {
		return "", ""
	}
	for rest := webp[12:]; len(rest) >= 8; {
		size := uint64(binary.LittleEndian.Uint32(rest[4:8]))
		if size > uint64(len(rest)-8) {
			return "", ""
		}
		part := rest[8 : 8+size]
		if string(rest[:4]) == "EXIF" {
			from, to := bytes.IndexByte(part, '{'), bytes.LastIndexByte(part, '}')
			var pack struct {
				Name  string `json:"sticker-pack-name"`
				Owner string `json:"sticker-pack-publisher"`
			}
			if from >= 0 && to > from {
				_ = json.Unmarshal(part[from:to+1], &pack)
			}
			return strings.TrimSpace(pack.Name), strings.TrimSpace(pack.Owner)
		}
		rest = rest[min(uint64(len(rest)), 8+size+size%2):]
	}
	return "", ""
}

// askOnce fetches what the library didn't tell the first time: the phone's mutes and favorite stickers, and
// the contacts under a hidden address. Once per account; after that news come by themselves.
func (m *Manager) askOnce(acc *managedAccount) {
	phone := acc.phone()
	if phone == nil {
		return
	}
	for _, one := range []struct {
		asked *bool
		ask   func(context.Context) error
	}{{&acc.shelf.Mutes, phone.AskMutes}, {&acc.shelf.People, phone.AskPeople}, {&acc.shelf.Asked, phone.AskStickers}} {
		before := false
		// Noted first: the answer leads here again. Kept on disk only when it was asked, so that closing in between asks again next time
		acc.shelf.with(acc.dir, func() bool { before, *one.asked = *one.asked, true; return false })
		if before {
			continue
		}
		ctx, stop := context.WithTimeout(context.Background(), 2*time.Minute)
		failed := one.ask(ctx) != nil
		stop()
		if !acc.begin() {
			return
		}
		acc.shelf.with(acc.dir, func() bool { *one.asked = !failed; return !failed })
		acc.work.Done()
	}
}

// --- The phone's side ---

// Sticker loads a sticker from WhatsApp, if it is still there.
func (a *WhatsmeowAdapter) Sticker(ctx context.Context, raw []byte) ([]byte, error) {
	if !a.IsConnected() {
		return nil, errOffline
	}
	var msg waE2E.Message
	if err := proto.Unmarshal(raw, &msg); err != nil {
		return nil, err
	}
	if msg.AudioMessage != nil { // only its sound
		return a.fetch(ctx, &msg)
	}
	s := msg.GetStickerMessage()
	if s == nil || s.GetDirectPath() == "" {
		return nil, domain.NewTransportError(domain.ErrCodeNotFound, "the sticker is not here", false)
	}
	data, err := a.cli.DownloadMediaWithPath(ctx, s.GetDirectPath(), s.GetFileEncSHA256(), s.GetFileSHA256(), s.GetMediaKey(), whatsmeow.MediaImage, "", len(s.GetFileSHA256()) == 0)
	return stickerData(data, err, s.GetFileSHA256())
}

// stickerData: a favorite comes without the sum of its picture, and the library then calls every picture wrong. By
// that point it was already checked twice: the sum of the locked file, and the signature inside it.
func stickerData(data []byte, err error, sum []byte) ([]byte, error) {
	if len(sum) == 0 && len(data) > 0 && errors.Is(err, whatsmeow.ErrInvalidMediaSHA256) {
		return data, nil
	}
	if err != nil {
		return nil, fileError(err)
	}
	return data, nil
}

// AskStickers has WhatsApp send that part of the phone's settings again, with the favorites in it.
func (a *WhatsmeowAdapter) AskStickers(ctx context.Context) error {
	return a.again(ctx, appstate.WAPatchRegularLow)
}

func (a *WhatsmeowAdapter) favoriteSticker(index []string, action *waSyncAction.StickerAction, at time.Time) {
	key := hex.EncodeToString(action.GetFileEncSHA256())
	if key == "" && len(index) > 1 && !action.GetIsFavorite() {
		key = "without " + index[1] // taken out: only the sum of the picture is told
	}
	if a.callbacks.OnStickers == nil || key == "" || action.GetIsLottie() || !shown(action.GetMimetype()) {
		return
	}
	var sha []byte
	if len(index) > 1 {
		if sum, err := base64.StdEncoding.DecodeString(index[1]); err == nil && len(sum) == sha256.Size && !bytes.Equal(sum, action.GetFileEncSHA256()) {
			sha = sum
		}
	}
	a.callbacks.OnStickers(map[string]func(*keptSticker){key: func(k *keptSticker) {
		k.Favorite = time.Time{}
		if action.GetIsFavorite() {
			k.Favorite = at
		}
		// Not asked for when loading: whether that is the picture's own sum isn't documented
		if action.GetDirectPath() != "" || len(k.Raw) == 0 {
			k.fill(action.DirectPath, action.URL, action.MediaKey, action.FileEncSHA256, nil, action.GetWidth(), action.GetHeight(), action.GetAudio())
		}
		k.SHA = cmp.Or(k.SHA, hex.EncodeToString(sha))
	}})
}

func (a *WhatsmeowAdapter) recentStickers(list []*waHistorySync.StickerMetadata) {
	news := map[string]func(*keptSticker){}
	for _, s := range list {
		key := hex.EncodeToString(s.GetFileEncSHA256())
		if key == "" || s.GetIsLottie() || !shown(s.GetMimetype()) || s.GetLastStickerSentTS() <= 0 {
			continue
		}
		news[key] = func(k *keptSticker) {
			at := time.Unix(s.GetLastStickerSentTS(), 0)
			if s.GetLastStickerSentTS() > 1e11 {
				at = time.UnixMilli(s.GetLastStickerSentTS())
			}
			if at.After(k.Used) {
				k.Used = at
			}
			k.fill(s.DirectPath, s.URL, s.MediaKey, s.FileEncSHA256, s.FileSHA256, s.GetWidth(), s.GetHeight(), s.GetAudio())
			k.SHA = cmp.Or(k.SHA, hex.EncodeToString(s.GetFileSHA256()))
		}
	}
	if len(news) > 0 && a.callbacks.OnStickers != nil {
		a.callbacks.OnStickers(news)
	}
}

func (k *keptSticker) fill(path, url *string, key, enc, sha []byte, width, height uint32, sound *waSyncAction.StickerAudio) {
	k.Width, k.Height = int(width), int(height)
	sticker := &waE2E.StickerMessage{DirectPath: path, URL: url, MediaKey: key, FileEncSHA256: enc, FileSHA256: sha}
	if sound != nil {
		sticker.Audio = &waE2E.StickerMessage_AudioMessage{AudioMessage: &waE2E.AudioMessage{URL: sound.URL, Mimetype: sound.Mimetype, FileSHA256: sound.FileSHA256,
			FileLength: sound.FileLength, Seconds: sound.Seconds, MediaKey: sound.MediaKey, FileEncSHA256: sound.FileEncSHA256, DirectPath: sound.DirectPath,
			MediaKeyTimestamp: sound.MediaKeyTimestamp, Waveform: sound.Waveform}}
	}
	if raw, err := proto.Marshal(&waE2E.Message{StickerMessage: sticker}); err == nil {
		k.Raw = raw
	}
}
