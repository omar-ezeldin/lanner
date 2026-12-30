package wa

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/libsignal/ecc"
	"go.mau.fi/libsignal/groups"
	"go.mau.fi/libsignal/keys/identity"
	"go.mau.fi/libsignal/keys/prekey"
	"go.mau.fi/libsignal/protocol"
	option "go.mau.fi/libsignal/util/optional"
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"

	"github.com/omar-ezeldin/lanner/backend/internal/sqlite"
	"github.com/omar-ezeldin/lanner/backend/internal/store"
)

func p7take(a *WhatsmeowAdapter) func(*waBinary.Node) {
	return func(n *waBinary.Node) { a.cli.DangerousInternals().HandleEncryptedMessage(context.Background(), n) }
}

// p7group writes to the club: the first one brings the key of the group along
func p7group(t *testing.T, a *WhatsmeowAdapter) func(id, body string) *waBinary.Node {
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
	b := groups.NewGroupSessionBuilder(d, wastore.SignalProtobufSerializer)
	name := protocol.NewSenderKeyName(club.String(), annaLID.SignalAddress())
	key, err := b.Create(ctx, name)
	if err != nil {
		t.Fatal(err)
	}
	first := true
	return func(id, body string) *waBinary.Node {
		var parts []waBinary.Node
		if first {
			first = false
			plain, _ := proto.Marshal(&waE2E.Message{SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{GroupID: proto.String(club.String()), AxolotlSenderKeyDistributionMessage: key.Serialize()}})
			enc, _, err := anna.DangerousInternals().EncryptMessageForDevice(ctx, plain, meJID, bundle, nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			enc.Attrs["v"] = "2"
			parts = append(parts, *enc)
		}
		plain, _ := proto.Marshal(says(body))
		out, err := groups.NewGroupCipher(b, name, d).Encrypt(ctx, append(plain, 1))
		if err != nil {
			t.Fatal(err)
		}
		parts = append(parts, waBinary.Node{Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": "skmsg"}, Content: out.(protocol.GroupCiphertextMessage).SignedSerialize()})
		return &waBinary.Node{Tag: "message", Attrs: waBinary.Attrs{"from": club, "participant": annaLID, "participant_pn": annaJID, "addressing_mode": "lid", "id": id, "type": "text",
			"t": fmt.Sprint(time.Now().Unix()), "notify": "Anna"}, Content: parts}
	}
}

// a group, the first message with the key, both databases
func TestP1Group(t *testing.T) {
	for _, file := range []string{"messages.db", "whatsmeow.db"} {
		t.Run(file, func(t *testing.T) {
			t.Parallel()
			m, _, a := linkedPhone(t)
			said := &heard{Logger: waLog.Noop}
			a.cli.Log = said
			take, write := p7take(a), p7group(t, a)
			one, two := write("G1", "one"), write("G2", "two")
			free := hold(t, pathOf(t, a, file))
			take(one)
			take(two)
			free()
			if n := said.confirmed("G1") + said.confirmed("G2"); n != 0 {
				t.Errorf("confirmed %d: %q", n, said.all)
			}
			take(one)
			take(two)
			take(write("G3", "three"))
			var got []string
			for _, g := range messages(t, m, club) {
				got = append(got, g.Body)
			}
			if fmt.Sprint(got) != "[one two three]" {
				t.Fatalf("%v, log %q", got, said.all)
			}
		})
	}
}

// several in a row, come again in the other order
func TestP2Row(t *testing.T) {
	t.Parallel()
	m, acc, a := linkedPhone(t)
	said := &heard{Logger: waLog.Noop}
	a.cli.Log = said
	take, write := p7take(a), fromAnna(t, a)
	var l []*waBinary.Node
	for i := range 4 {
		l = append(l, write(fmt.Sprint("R", i), fmt.Sprint(i)))
	}
	free := hold(t, pathOf(t, a, "messages.db"))
	take(l[0])
	take(l[1])
	free()
	take(l[3])
	take(l[2])
	take(l[1])
	take(l[0])
	if g := messages(t, m, annaJID); len(g) != 4 || unreadOf(t, acc, annaJID) != 4 {
		t.Fatalf("%d messages, unread %d, %q", len(g), unreadOf(t, acc, annaJID), said.all)
	}
}

// the program ends while messages come
func TestP3Closing(t *testing.T) {
	t.Parallel()
	m, _, a := linkedPhone(t)
	said := &heard{Logger: waLog.Noop}
	a.cli.Log = said
	take, write := p7take(a), fromAnna(t, a)
	take(write("C1", "x"))
	acc, _ := m.getAccount("acc")
	n := write("C2", "y")
	_ = acc.store.Close()
	take(n)
	if said.confirmed("C2") != 0 {
		t.Fatal("confirmed after the chats were closed")
	}
	n = write("C3", "y")
	_ = m.Close()
	take(n)
	if said.confirmed("C3") != 0 {
		t.Fatal("confirmed after closing")
	}
}

type p7bad struct{ wastore.EventBuffer }

func (p7bad) GetBufferedEvent(context.Context, [32]byte) (*wastore.BufferedEvent, error) {
	return nil, errors.New("sql: database is closed")
}

// the look whether it was read before fails: not confirmed, so somebody has to ask again
func TestP5LookFails(t *testing.T) {
	t.Parallel()
	_, acc, a := linkedPhone(t)
	said := &heard{Logger: waLog.Noop}
	a.cli.Log = said
	if !store.MayPass(errors.New("sql: database is closed")) {
		t.Fatal("test")
	}
	n := a.cli.Store.EventBuffer.(noting)
	n.EventBuffer = p7bad{n.EventBuffer}
	a.cli.Store.EventBuffer = n
	p7take(a)(fromAnna(t, a)("L1", "x"))
	if said.confirmed("L1") != 0 || acc.store.HasMessage("L1") {
		t.Fatal("test")
	}
	if !a.held.isDue(time.Now().Add(time.Hour)) || !acc.snapshot().HeldBack {
		t.Fatal("not confirmed, and nobody asks again or says so")
	}
}

// damaged first, then right; cleared chat, then the same one again
func TestP6Unreadable(t *testing.T) {
	quick(t)
	m, acc, a := linkedPhone(t)
	take, write := p7take(a), fromAnna(t, a)
	take(write("U0", "x"))
	good := write("U1", "y")
	enc := good.Content.([]waBinary.Node)[0]
	bytes := append([]byte{}, enc.Content.([]byte)...)
	bytes[len(bytes)-12] ^= 1
	_, _ = rand.Read(nil)
	bad := *good
	e := enc
	e.Content = bytes
	bad.Content = []waBinary.Node{e}
	take(&bad)
	time.Sleep(100 * time.Millisecond)
	t.Log("line there:", acc.store.HasMessage("U1"))
	take(good)
	if g := messages(t, m, annaJID); len(g) != 2 || g[1].Body != "y" {
		t.Fatalf("%+v", g)
	}
	if err := m.ClearChat("acc", annaJID.String()); err != nil {
		t.Fatal(err)
	}
	take(good)
	if g := messages(t, m, annaJID); len(g) != 0 {
		t.Fatal("back after the chat was cleared")
	}
}

// what is missed before the library says "connected" belongs to this connection
func TestP7MissBeforeConnected(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.cli.LastSuccessfulConnect = time.Now() // logged in, the messages come
	time.Sleep(5 * time.Millisecond)
	a.miss()
	a.handleEvent(&events.Connected{}) // said on the side, a moment later
	if !a.held.isDue(time.Now().Add(time.Hour)) || !acc.snapshot().HeldBack {
		t.Fatal("forgotten until the next connection")
	}
}

// messages.db can't be written for hours, the folder can; statuses go on coming (they aren't messages in it)
func TestP8PausesWithOthersBetween(t *testing.T) {
	_, _, a := linkedPhone(t)
	for i := range 5 {
		a.miss()
		if i > 0 && a.held.isDue(time.Now().Add(90*time.Second)) {
			t.Fatalf("round %d: a new connection after a minute again, want longer pauses", i)
		}
		a.handleEvent(&events.Connected{})
		a.handleEvent(event(types.StatusBroadcastJID, annaJID, false, "S", says("status")))
	}
}

// stored, but the number couldn't be written; it comes again
func TestP9Number(t *testing.T) {
	_, acc, a := linkedPhone(t)
	a.handleEvent(written("A", time.Now()))
	p := pathOf(t, a, "messages.db")
	if _, err := sqlOpenExec(p, "CREATE TRIGGER no BEFORE UPDATE OF unread_count ON chats BEGIN SELECT RAISE(ABORT, 'no'); END;"); err != nil {
		t.Fatal(err)
	}
	ok := a.handleEvent(written("B", time.Now()))
	_, _ = sqlOpenExec(p, "DROP TRIGGER no;")
	a.handleEvent(written("B", time.Now()))
	if u := unreadOf(t, acc, annaJID); u != 2 {
		t.Fatalf("confirmed %v, stored %v, unread %d, want 2", ok, acc.store.HasMessage("B"), u)
	}
}
