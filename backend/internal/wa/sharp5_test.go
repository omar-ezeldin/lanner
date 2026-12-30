package wa

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// An old double: the person deleted the small one and kept the sharp one. Then the sharp one is handed over again.
func TestSharpKeptKeptTheSharpOne(t *testing.T) {
	for _, way := range []string{"history", "live"} {
		t.Run(way, func(t *testing.T) {
			m, acc, p := pretend(t)
			h := sharpE()
			h.Message, h.RawMessage = h.Message.AssociatedChildMessage.Message, h.Message.AssociatedChildMessage.Message // as the version before took it
			p.handleEvent(small())
			p.handleEvent(h)
			loadNow(t, m, "H")
			if _, err := m.DeleteMessage(context.Background(), "acc", annaJID.String(), "P", "me"); err != nil {
				t.Fatal(err)
			}
			if way == "live" {
				p.handleEvent(sharpE())
			} else {
				p.handleEvent(histOf(annaJID, 0, web(annaJID, "H", false, annaJID, time.Now().Unix(), sharpPhoto("P", inHD))))
			}
			time.Sleep(200 * time.Millisecond)
			g, err := acc.store.GetMessage("H")
			_, n, _ := acc.media.TotalSize()
			if err != nil || g.Deleted {
				t.Errorf("the photo the person kept is deleted (%v), %d files left", err, n)
			}
		})
	}
}

func rows(t *testing.T, acc *managedAccount) int {
	c, err := acc.store.Copies("")
	if err != nil {
		t.Fatal(err)
	}
	return len(c)
}

func TestSharpKeptDeletedLeavesNothing(t *testing.T) {
	del := func(t *testing.T, m *Manager, chat types.JID, id string) {
		if _, err := m.DeleteMessage(context.Background(), "acc", chat.String(), id, "me"); err != nil {
			t.Fatal(err)
		}
	}
	t.Run("alone", func(t *testing.T) {
		m, acc, p := pretend(t)
		p.handleEvent(sharpE())
		before := rows(t, acc)
		del(t, m, annaJID, "H")
		if n := rows(t, acc); before != 1 || n != 0 {
			t.Errorf("%d then %d", before, n)
		}
	})
	t.Run("its small one is a waiting line", func(t *testing.T) {
		quickLines(t)
		m, acc, p := pretend(t)
		p.handleEvent(lostOne("P"))
		time.Sleep(100 * time.Millisecond)
		p.handleEvent(sharpE())
		del(t, m, annaJID, "H")
		if n := rows(t, acc); n != 0 {
			t.Errorf("%d copy with key and picture stays", n)
		}
	})
	t.Run("somebody else's parent", func(t *testing.T) {
		m, acc, p := pretend(t)
		p.handleEvent(event(club, benJID, false, "P", smallPhoto("sea")))
		p.handleEvent(event(club, annaJID, false, "H", sharpPhoto("P", inHD)))
		del(t, m, club, "H")
		p.handleEvent(&events.Connected{})
		time.Sleep(100 * time.Millisecond)
		if n := rows(t, acc); n != 0 {
			t.Errorf("%d copy with key and picture stays", n)
		}
	})
	t.Run("waits for its file, small one deleted", func(t *testing.T) {
		m, acc, p := pretend(t)
		p.handleEvent(small())
		loadNow(t, m, "P")
		setPhone(acc, goneFile{p})
		p.handleEvent(sharpE())
		time.Sleep(100 * time.Millisecond)
		before := rows(t, acc)
		del(t, m, annaJID, "P")
		if n := rows(t, acc); before != 1 || n != 0 {
			t.Errorf("%d then %d", before, n)
		}
	})
	t.Run("cleared", func(t *testing.T) {
		m, acc, p := pretend(t)
		p.handleEvent(small())
		loadNow(t, m, "P")
		setPhone(acc, goneFile{p})
		p.handleEvent(sharpE())
		p.handleEvent(event(annaJID, annaJID, false, "H9", sharpPhoto("P9", inHD)))
		time.Sleep(100 * time.Millisecond)
		before := rows(t, acc)
		if err := acc.store.ClearUntil(annaJID.String(), ""); err != nil {
			t.Fatal(err)
		}
		if n := rows(t, acc); before != 2 || n != 0 {
			t.Errorf("%d then %d", before, n)
		}
	})
}

// The number became known, and Lanner was started again since.
func TestSharpKeptMovedThenRestart(t *testing.T) {
	m, acc, p := pretend(t)
	benLID := types.NewJID("900003", types.HiddenUserServer)
	p.handleEvent(event(benLID, benLID, false, "P", smallPhoto("sea")))
	loadNow(t, m, "P")
	setPhone(acc, goneFile{p})
	p.handleEvent(event(benLID, benLID, false, "H", sharpPhoto("P", inHD)))
	time.Sleep(100 * time.Millisecond)
	e := event(benLID, benLID, false, "X", says("x"))
	e.Info.SenderAlt = benJID
	p.handleEvent(e)
	acc.moves.Clear() // only in memory
	setPhone(acc, p)
	p.handleEvent(&events.Connected{})
	time.Sleep(300 * time.Millisecond)
	if w := widthOf(acc, "P"); w != 4160 {
		t.Errorf("P stays %d, %d copies wait for ever", w, rows(t, acc))
	}
}

func TestSharpKeptConnectedWhileClosing(t *testing.T) {
	for range 15 {
		m, _, p := pretend(t)
		p.handleEvent(small())
		p.handleEvent(event(annaJID, annaJID, false, "H9", sharpPhoto("P9", inHD)))
		go p.handleEvent(&events.Connected{})
		_ = m.Close()
	}
	time.Sleep(200 * time.Millisecond)
}
