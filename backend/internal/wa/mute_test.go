package wa

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waSyncAction"
	libstore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

type placeBook struct {
	libstore.ChatSettingsStore
	rows map[types.JID]types.LocalChatSettings
}

func (b placeBook) change(chat types.JID, how func(*types.LocalChatSettings)) error {
	s := b.rows[chat]
	s.Found = true
	how(&s)
	b.rows[chat] = s
	return nil
}
func (b placeBook) PutMutedUntil(_ context.Context, chat types.JID, until time.Time) error {
	return b.change(chat, func(s *types.LocalChatSettings) { s.MutedUntil = until })
}
func (b placeBook) PutPinned(_ context.Context, chat types.JID, on bool) error {
	return b.change(chat, func(s *types.LocalChatSettings) { s.Pinned = on })
}
func (b placeBook) PutArchived(_ context.Context, chat types.JID, on bool) error {
	return b.change(chat, func(s *types.LocalChatSettings) { s.Archived = on })
}
func (b placeBook) GetChatSettings(_ context.Context, chat types.JID) (types.LocalChatSettings, error) {
	return b.rows[chat], nil
}

// The phone may have written an old mute under the number and the newest word under the hidden address.
func TestTheNewestMuteCounts(t *testing.T) {
	ctx := context.Background()
	a, err := NewWhatsmeowAdapter(ctx, "a", t.TempDir(), ClientCallbacks{}, ClientOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	book := placeBook{rows: map[types.JID]types.LocalChatSettings{}}
	a.cli.Store.ChatSettings, a.cli.Store.LIDs = book, a.container.LIDMap
	pn, lid := types.NewJID("15550100", types.DefaultUserServer), types.NewJID("990001", types.HiddenUserServer)
	if err := a.cli.Store.LIDs.PutLIDMapping(ctx, lid, pn); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	// As the library does: it writes the row, then tells
	say := func(jid types.JID, muted bool, at time.Time) {
		end, until := int64(-1), time.Time{}
		if muted {
			until = libstore.MutedForever
		}
		_ = book.PutMutedUntil(ctx, jid, until)
		a.muted(ctx, &events.Mute{JID: jid, Timestamp: at, Action: &waSyncAction.MuteAction{Muted: &muted, MuteEndTimestamp: &end}})
	}
	is := func(step string, want bool) {
		t.Helper()
		if _, _, muted, _, found := a.Place(ctx, pn.String()); !found || muted != want {
			t.Fatalf("%s: muted %v found %v, want %v", step, muted, found, want)
		}
	}
	say(pn, true, now.Add(-2*time.Hour))
	is("muted under the number", true)
	say(lid, false, now.Add(-time.Hour))
	is("unmuted under the hidden address", false)
	say(pn, true, now.Add(-2*time.Hour))
	is("the old one comes again", false)
	say(lid, true, now)
	is("muted again", true)
}
