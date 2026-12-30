package wa

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

type goneFile struct{ *pretendPhone }

func (goneFile) Download(context.Context, domain.MessageRecord, []byte) ([]byte, error) {
	return nil, errors.New("410: not on the server any more")
}

// Both were loaded here before; then WhatsApp hands the sharp one over again (history), and doesn't have the file any more.
func TestSharpLoadedFilesSurvive(t *testing.T) {
	for _, way := range []string{"sharp comes, small was loaded", "old doubles, both loaded, history again", "sharp alone and loaded, small comes"} {
		t.Run(way, func(t *testing.T) {
			m, acc, p := pretend(t)
			load := func(id string) {
				if _, _, _, err := m.File(context.Background(), "acc", id); err != nil {
					t.Fatal(id, err)
				}
			}
			switch way {
			case "sharp comes, small was loaded":
				p.handleEvent(small())
				load("P")
				p.handleEvent(sharpE())
			case "sharp alone and loaded, small comes":
				p.handleEvent(sharpE())
				load("H")
				p.handleEvent(small())
			default:
				h := sharpE()
				h.Message, h.RawMessage = h.Message.AssociatedChildMessage.Message, h.Message.AssociatedChildMessage.Message // as the version before took it
				p.handleEvent(small())
				p.handleEvent(h)
				load("P")
				load("H")
				p.handleEvent(histOf(annaJID, 0, web(annaJID, "H", false, annaJID, time.Now().Unix(), sharpPhoto("P", inHD))))
			}
			time.Sleep(200 * time.Millisecond)
			acc.mu.Lock()
			acc.client = goneFile{p}
			acc.mu.Unlock()
			_, _, _, err := m.File(context.Background(), "acc", "P")
			_, n, _ := acc.media.TotalSize()
			if err != nil {
				t.Errorf("it could be seen before, now: %v; %d files on the disk", err, n)
			}
		})
	}
}
