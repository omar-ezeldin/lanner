package wa

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"io"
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
	for range 2 {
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
		first, done := m.once(ctx, "file "+msgID)
		if !first {
			continue
		}
		err = func() error {
			defer done()
			msg, err := acc.store.GetMessage(msgID)
			if err != nil {
				return mapStoreErr(err)
			}
			// Goes on when the chat is left meanwhile: next time it is there
			ctx, stop := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Minute)
			defer stop()
			data, err := phone.Download(ctx, msg, f.Raw)
			if err != nil {
				return err
			}
			blob, err := acc.media.PutBytes(data, f.Mime, f.Name)
			if err != nil {
				return domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
			}
			return acc.store.SetFile(msgID, blob.SHA256)
		}()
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
	if _, data, ok := strings.Cut(acc.store.Preview(msgID), ";base64,"); ok {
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
	blob, err := acc.media.Put(r, mime, name)
	if err != nil {
		return blob, domain.NewTransportError(domain.ErrCodeStorage, err.Error(), false)
	}
	return blob, nil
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
func (m *Manager) Avatar(ctx context.Context, accountID, id string) (string, error) {
	none := domain.NewTransportError(domain.ErrCodeNotFound, "no picture", false)
	acc, err := m.getAccount(accountID)
	if err != nil {
		return "", err
	}
	path := acc.avatarFile(id)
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
				if data, err := phone.Avatar(ctx, id); err == nil {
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
