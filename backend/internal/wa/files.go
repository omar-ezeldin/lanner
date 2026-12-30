package wa

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/media"
)

// once lets the first one do the work and the others wait for it.
func (m *Manager) once(ctx context.Context, key string) (first bool, done func()) {
	mine := make(chan struct{})
	other, busy := m.loads.LoadOrStore(key, mine)
	if busy {
		select {
		case <-other.(chan struct{}):
		case <-ctx.Done():
		}
		return false, func() {}
	}
	return true, func() {
		m.loads.Delete(key)
		close(mine)
	}
}

// File gives a message's file, from this computer or, the first time, from WhatsApp.
func (m *Manager) File(ctx context.Context, accountID, msgID string) (path, mime, name string, err error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return "", "", "", err
	}
	for range 3 {
		f, err := acc.store.MessageFile(msgID)
		if err != nil {
			return "", "", "", mapStoreErr(err)
		}
		if blob, err := acc.media.FindByHash(f.SHA256); err == nil {
			return blob.Path, f.Mime, f.Name, nil
		}
		phone := acc.phone()
		if phone == nil || len(f.Raw) == 0 {
			return "", "", "", domain.NewTransportError(domain.ErrCodeNotFound, "the file is not here", false)
		}
		first, done := m.once(ctx, "file "+accountID+" "+msgID)
		if !first {
			continue
		}
		err = func() error {
			defer done()
			msg, err := acc.message(msgID)
			if err != nil {
				return mapStoreErr(err)
			}
			// Goes on when the chat is left meanwhile: next time it is there
			size := int64(0)
			if msg.Media != nil {
				size = msg.Media.SizeBytes
			}
			ctx, stop := context.WithTimeout(context.WithoutCancel(ctx), fileTime(size))
			defer stop()
			tell := func(p int, wrong string) {
				m.Emit(domain.TransportEvent{Type: "message.progress", AccountID: accountID, ChatID: msg.ChatID, MessageID: msgID, Incoming: true, Progress: &p, Error: wrong})
			}
			// Whoever began it, the window hears the end of it too
			tell(0, "")
			here := false
			defer func() {
				if here {
					tell(100, "")
				} else {
					tell(0, "the file did not come")
				}
			}()
			data, err := phone.Download(withProgress(ctx, percent(func(p int) { tell(p, "") })), msg, f.Raw)
			if err != nil {
				return err
			}
			// If the sharp copy came meanwhile, that is its file now, and the next round loads it
			_, err = acc.putFile(msgID, data, f.Mime, f.Name, f.Raw)
			here = err == nil
			m.dropFiles(acc) // its message may be deleted by now
			return err
		}()
		var said *domain.TransportError
		if errors.As(err, &said) && said.Code == domain.ErrCodeNotFound && acc.store.BackToSmall(msgID, f.Raw) {
			if now, err := acc.store.GetMessage(msgID); err == nil {
				now = acc.withQuotes([]domain.MessageRecord{now})[0]
				m.Emit(domain.TransportEvent{Type: "message.updated", AccountID: accountID, ChatID: now.ChatID, Message: &now})
			}
			continue
		}
		if err != nil {
			return "", "", "", err
		}
	}
	return "", "", "", domain.NewTransportError(domain.ErrCodeNotFound, "the file is not here", false)
}

// Thumb gives a small picture of a message's file without asking WhatsApp: the file itself
// when it is a photo that is here, else the one that came with the message.
func (m *Manager) Thumb(accountID, msgID string) (path string, small []byte, err error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return "", nil, err
	}
	if f, err := acc.store.MessageFile(msgID); err == nil && strings.HasPrefix(f.Mime, "image/") {
		if blob, err := acc.media.FindByHash(f.SHA256); err == nil {
			return blob.Path, nil, nil
		}
	}
	small64 := acc.store.Preview(msgID)
	if p, err := acc.store.Status(msgID); err == nil && p.Media != nil {
		small64 = cmp.Or(p.Media.PreviewURL, p.Media.ThumbURL)
	}
	if _, data, ok := strings.Cut(small64, ";base64,"); ok {
		if small, err := base64.StdEncoding.DecodeString(data); err == nil {
			return "", small, nil
		}
	}
	return "", nil, domain.NewTransportError(domain.ErrCodeNotFound, "no picture", false)
}

// Upload takes in a file that is going to be sent, and says under which name.
func (m *Manager) Upload(accountID string, r io.Reader, mime, name string) (media.BlobInfo, error) {
	acc, err := m.getAccount(accountID)
	if err != nil {
		return media.BlobInfo{}, err
	}
	// Nothing is deleted meanwhile: it could be the same file
	acc.dropping.Lock()
	acc.uploads.Add(1)
	acc.dropping.Unlock()
	defer acc.uploads.Add(-1)
	blob, err := acc.media.Put(r, mime, name)
	if err != nil {
		return blob, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	acc.handed.Store(blob.SHA256, time.Now())
	// If no message ever has it, it goes again
	_ = acc.store.Leave(blob.SHA256)
	return blob, nil
}

// handedFor is how long a file that was handed over waits for its message.
const handedFor = 10 * time.Minute

// dropFiles deletes the files of deleted messages, unless something else has them. What can't be deleted now, like a
// video that is still playing on Windows, is tried again a little later, also after a restart.
func (m *Manager) dropFiles(acc *managedAccount) {
	if !acc.begin() {
		return
	}
	go func() {
		defer acc.work.Done()
		files, err := acc.store.LeavingFiles()
		if err != nil {
			return
		}
		for _, f := range files {
			acc.dropFile(f)
		}
	}()
}

func (a *managedAccount) dropFile(hash string) {
	a.dropping.Lock()
	defer a.dropping.Unlock()
	// The same file is just being handed over for a new message, or was a moment ago
	if at, ok := a.handed.Load(hash); a.uploads.Load() > 0 || ok && time.Since(at.(time.Time)) < handedFor {
		return
	}
	// Asked again: another message may have got the same file since the list was made
	if !a.store.Unused(hash) {
		return
	}
	// It can be there more than once, with another ending
	for {
		blob, err := a.media.FindByHash(hash)
		if errors.Is(err, media.ErrNotFound) {
			break
		}
		if err != nil || os.Remove(blob.Path) != nil {
			return
		}
	}
	a.handed.Delete(hash)
	_ = a.store.FileLeft(hash)
}

// putFile keeps a file and notes whose it is, in one: between the two nobody deletes it as unused.
func (a *managedAccount) putFile(msgID string, data []byte, mime, name string, raw []byte) (media.BlobInfo, error) {
	a.dropping.Lock()
	defer a.dropping.Unlock()
	blob, err := a.media.PutBytes(data, mime, name)
	if err != nil {
		return blob, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	if len(raw) == 0 {
		return blob, mapStoreErr(a.store.SetFile(msgID, blob.SHA256))
	}
	return blob, mapStoreErr(a.store.SetFileOf(msgID, blob.SHA256, raw))
}

const avatarAge = 3 * 24 * time.Hour

func (a *managedAccount) avatarFile(id string) string {
	sum := sha256.Sum256([]byte(id))
	path := filepath.Join(a.dir, "avatars", hex.EncodeToString(sum[:12]))
	// Windows shows a picture in a notification only when its name says that it is one
	if _, err := os.Stat(path); err == nil {
		_ = os.Rename(path, path+".jpg")
	}
	return path + ".jpg"
}

// Avatar gives the file of somebody's picture. They are asked for one after the other and
// with a pause, only for who is on the screen: a list of names must not be a burst of questions.
func (m *Manager) Avatar(ctx context.Context, accountID, id string, whole bool) (string, error) {
	none := domain.NewTransportError(domain.ErrCodeNotFound, "no picture", false)
	acc, err := m.getAccount(accountID)
	if err != nil {
		return "", err
	}
	path := acc.avatarFile(id)
	if whole {
		path = acc.avatarFile(id + " whole")
	}
	have := func() (ok, fresh bool) {
		st, err := os.Stat(path)
		return err == nil && st.Size() > 0, err == nil && time.Since(st.ModTime()) < avatarAge
	}
	ok, fresh := have()
	if !fresh {
		phone := acc.phone()
		if phone != nil && phone.IsConnected() {
			m.avatars.Lock()
			if ok, fresh = have(); !fresh && ctx.Err() == nil {
				if data, err := phone.Avatar(ctx, id, whole); err == nil {
					_ = os.MkdirAll(filepath.Dir(path), 0o700)
					_ = os.WriteFile(path, data, 0o600)
					ok = len(data) > 0
				}
				time.Sleep(200 * time.Millisecond)
			}
			m.avatars.Unlock()
		}
	}
	if !ok {
		return "", none
	}
	return path, nil
}

func version(address, v string) string {
	address, _, _ = strings.Cut(address, "&v=")
	if v == "" {
		return address
	}
	return address + "&v=" + v
}

// ownID is the account's own address, as its picture is asked for.
func (a *managedAccount) ownID() string {
	u, err := url.Parse(a.snapshot().AvatarURL)
	if err != nil {
		return ""
	}
	return u.Query().Get("id")
}

// ownPicture asks for the account's own picture. The window can't: it wants it at once
// at the start, before there is a connection. The address changes with the picture.
func (m *Manager) ownPicture(acc *managedAccount) {
	id, phone := acc.ownID(), acc.phone()
	if id == "" || phone == nil {
		return
	}
	path := acc.avatarFile(id)
	if st, err := os.Stat(path); err == nil && time.Since(st.ModTime()) < 10*time.Minute && strings.Contains(acc.snapshot().AvatarURL, "&v=") {
		return // the connection was away for a moment
	}
	ctx, stop := context.WithTimeout(context.Background(), time.Minute)
	defer stop()
	m.avatars.Lock()
	data, err := phone.Avatar(ctx, id, false)
	if err == nil {
		_ = os.MkdirAll(filepath.Dir(path), 0o700)
		err = os.WriteFile(path, data, 0o600)
	}
	m.avatars.Unlock()
	if err != nil {
		return
	}
	v := ""
	if len(data) > 0 {
		sum := sha256.Sum256(data)
		v = hex.EncodeToString(sum[:4])
	}
	m.mu.Lock()
	acc.mu.Lock()
	before := acc.summary.AvatarURL
	acc.summary.AvatarURL = version(before, v)
	same := acc.summary.AvatarURL == before
	acc.mu.Unlock()
	if !same {
		_ = m.saveRegistryLocked()
	}
	m.mu.Unlock()
	if !same {
		m.emitAccount(acc)
		m.nameSelf(acc)
	}
}
