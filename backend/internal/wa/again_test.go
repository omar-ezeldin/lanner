package wa

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"go.mau.fi/libsignal/ecc"
	"go.mau.fi/libsignal/keys/identity"
	"go.mau.fi/libsignal/keys/prekey"
	option "go.mau.fi/libsignal/util/optional"
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/sqlite"
)

// heard keeps what the library says. Without a connection it says so each time it wants to confirm a message.
type heard struct {
	waLog.Logger
	mu  sync.Mutex
	all []string
}

func (h *heard) Warnf(f string, a ...any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.all = append(h.all, fmt.Sprintf(f, a...))
}

func (h *heard) confirmed(id string) (n int) {
	time.Sleep(50 * time.Millisecond) // it does that on the side
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, line := range h.all {
		if strings.Contains(line, "Failed to send receipt for "+id) || strings.Contains(line, "Failed to send ack") {
			n++
		}
	}
	return n
}

// fromAnna writes to the phone in earnest: with Anna's keys, and locked for this account.
func fromAnna(t *testing.T, a *WhatsmeowAdapter) func(id, body string) *waBinary.Node {
	t.Helper()
	ctx := context.Background()
	db, err := sqlite.Open(filepath.Join(t.TempDir(), "anna.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	c := sqlstore.NewWithDB(db, "sqlite3", waLog.Noop)
	if err := c.Upgrade(ctx); err != nil {
		t.Fatal(err)
	}
	d := c.NewDevice()
	id := annaLID
	d.ID, d.LID, d.Account = &id, annaLID, a.cli.Store.Account
	if err := d.Save(ctx); err != nil {
		t.Fatal(err)
	}
	me := a.cli.Store
	one, err := me.PreKeys.GenOnePreKey(ctx)
	if err != nil {
		t.Fatal(err)
	}
	bundle := prekey.NewBundle(me.RegistrationID, 7, option.NewOptionalUint32(one.KeyID), me.SignedPreKey.KeyID,
		ecc.NewDjbECPublicKey(*one.Pub), ecc.NewDjbECPublicKey(*me.SignedPreKey.Pub), *me.SignedPreKey.Signature,
		identity.NewKey(ecc.NewDjbECPublicKey(*me.IdentityKey.Pub)))
	anna := whatsmeow.NewClient(d, waLog.Noop)
	return func(id, body string) *waBinary.Node {
		plain, err := proto.Marshal(says(body))
		if err != nil {
			t.Fatal(err)
		}
		enc, _, err := anna.DangerousInternals().EncryptMessageForDevice(ctx, plain, meJID, bundle, nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		bundle = nil
		enc.Attrs["v"] = "2"
		return &waBinary.Node{Tag: "message", Attrs: waBinary.Attrs{"from": annaJID, "sender_lid": annaLID, "id": id, "type": "text",
			"t": fmt.Sprint(time.Now().Unix()), "notify": "Anna"}, Content: []waBinary.Node{*enc}}
	}
}

// hold keeps a database busy for everybody else, as something that can't be written now.
func hold(t *testing.T, path string) (free func()) {
	t.Helper()
	db, err := sqlite.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	var once sync.Once
	free = func() { once.Do(func() { _ = tx.Rollback(); _ = db.Close() }) }
	t.Cleanup(free)
	return free
}

func pathOf(t *testing.T, a *WhatsmeowAdapter, name string) string {
	t.Helper()
	p := filepath.Join(a.dir, name)
	if _, err := os.Stat(p); err != nil {
		t.Fatal(err)
	}
	return p
}

// The whole way: a locked message comes, can't be stored, isn't confirmed, comes again and is there once.
func TestOnlyWhatIsStoredIsConfirmed(t *testing.T) {
	for _, file := range []string{"messages.db", "whatsmeow.db"} {
		t.Run(file, func(t *testing.T) {
			t.Parallel()
			ctx := context.Background()
			m, acc, a := linkedPhone(t)
			said := &heard{Logger: waLog.Noop}
			a.cli.Log = said
			take := func(n *waBinary.Node) { a.cli.DangerousInternals().HandleEncryptedMessage(ctx, n) }
			write := fromAnna(t, a)

			take(write("A1", "first"))
			if g := messages(t, m, annaJID); len(g) != 1 || g[0].Body != "first" || said.confirmed("A1") != 1 {
				t.Fatalf("an ordinary one: %+v, confirmed %d", g, said.confirmed("A1"))
			}

			lost := write("A2", "second")
			free := hold(t, pathOf(t, a, file))
			take(lost)
			free()
			if acc.store.HasMessage("A2") {
				t.Fatal("it was stored: the test holds nothing")
			}
			if n := said.confirmed("A2"); n != 0 {
				t.Fatalf("confirmed without being stored: %q", said.all)
			}
			if !a.held.isDue(time.Now().Add(2 * time.Minute)) {
				t.Error("nobody will ask for it again")
			}
			if !acc.snapshot().HeldBack {
				t.Error("nobody is told")
			}
			a.handleEvent(&events.Connected{})
			if acc.snapshot().HeldBack || a.held.isDue(time.Now().Add(time.Hour)) {
				t.Error("a new connection brings it")
			}

			// WhatsApp sends the very same one again, and once more after that
			take(lost)
			if g := messages(t, m, annaJID); len(g) != 2 || g[1].Body != "second" || said.confirmed("A2") != 1 {
				t.Fatalf("it came again: %+v, confirmed %d", g, said.confirmed("A2"))
			}
			take(lost)
			if g := messages(t, m, annaJID); len(g) != 2 || said.confirmed("A2") != 2 {
				t.Fatalf("a third time: %d messages, confirmed %d", len(g), said.confirmed("A2"))
			}
			if u := unreadOf(t, acc, annaJID); u != 2 {
				t.Errorf("unread %d, want 2", u)
			}
			// Its text isn't kept beside the chats
			var kept int
			if err := a.db.QueryRow("SELECT COUNT(*) FROM whatsmeow_event_buffer WHERE plaintext IS NOT NULL;").Scan(&kept); err != nil || kept != 0 {
				t.Errorf("%d texts kept, %v", kept, err)
			}
			take(write("A3", "third"))
			if g := messages(t, m, annaJID); len(g) != 3 {
				t.Errorf("the next one: %d messages", len(g))
			}
		})
	}
}

// What would fail each time, or was never meant to be stored, must not come back for ever.
func TestWhatCannotBeStoredIsConfirmed(t *testing.T) {
	_, acc, a := linkedPhone(t)
	if !a.handleEvent(written("A", time.Now())) || !a.handleEvent(written("A", time.Now())) {
		t.Error("an ordinary one, or the same one again")
	}
	if !a.handleEvent(event(types.StatusBroadcastJID, annaJID, false, "S", says("status"))) {
		t.Error("a status")
	}
	if !a.handleEvent(event(annaJID, annaJID, false, "R", &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("X")}, Text: proto.String("👍")}})) {
		t.Error("a reaction to nothing")
	}
	if _, err := sqlOpenExec(pathOf(t, a, "messages.db"), "CREATE TRIGGER no BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'no'); END;"); err != nil {
		t.Fatal(err)
	}
	if !a.handleEvent(written("B", time.Now())) || acc.store.HasMessage("B") {
		t.Error("one that never can be stored")
	}
	if a.held.isDue(time.Now().Add(time.Hour)) {
		t.Error("nothing of this has to come again")
	}
}

func sqlOpenExec(path, query string) (sql.Result, error) {
	db, err := sqlite.Open(path)
	if err != nil {
		return nil, err
	}
	defer db.Close()
	return db.Exec(query)
}

func TestThePausesGetLonger(t *testing.T) {
	var g heldBack
	now := time.Now()
	for _, want := range []time.Duration{1, 2, 4, 8, 15, 15} {
		g.miss(now)
		g.miss(now.Add(time.Second)) // more of them don't put it off
		if g.isDue(now.Add(want*time.Minute-time.Second)) || !g.isDue(now.Add(want*time.Minute)) {
			t.Fatalf("not after %d minutes", want)
		}
		g.connected(now.Add(time.Minute))
		if g.isDue(now.Add(time.Hour)) {
			t.Fatal("a new connection brings them")
		}
	}
	g.miss(now.Add(time.Hour))
	if !g.isDue(now.Add(time.Hour + time.Minute)) {
		t.Fatal("after a quiet hour it is a minute again")
	}
	if g.connected(now.Add(time.Hour-time.Second)) || !g.isDue(now.Add(2*time.Hour)) {
		t.Fatal("missed in this very connection")
	}
	if dir := t.TempDir(); !canWrite(dir) || canWrite(filepath.Join(dir, "nowhere")) {
		t.Error("room")
	} else if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Error("the try stays")
	}
}
