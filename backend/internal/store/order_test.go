package store

import (
	"testing"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestOneSecondKeepsItsOrder(t *testing.T) {
	s := orderStore(t)
	at := "2026-12-20T10:00:00Z"
	put := func(id string) domain.MessageRecord {
		return domain.MessageRecord{ID: id, ChatID: "c", SenderID: "x", Kind: "text", Body: id, CreatedAt: at}
	}
	for _, id := range []string{"z", "m", "a", "k"} {
		if err := s.UpsertMessage(put(id)); err != nil {
			t.Fatal(err)
		}
	}
	// Something about an earlier one doesn't make it the last
	if err := s.UpsertMessage(put("z")); err != nil {
		t.Fatal(err)
	}
	ids := func(list []domain.MessageRecord) (out string) {
		for _, m := range list {
			out += m.ID
		}
		return
	}
	last, older, _, err := s.ListMessages("c", "", "", 2)
	if err != nil {
		t.Fatal(err)
	}
	first, _, _, err := s.ListMessages("c", older, "", 2)
	if err != nil || ids(first)+ids(last) != "zmak" {
		t.Fatalf("got %s %v", ids(first)+ids(last), err)
	}
	if d, _ := s.GetChat("c"); d.LastMessage == nil || d.LastMessage.ID != "k" {
		t.Fatalf("last: %+v", d.LastMessage)
	}
	// Old chats come the newest first
	if err := s.AddHistory(History{Messages: []domain.MessageRecord{put("3"), put("2"), put("1")}}); err != nil {
		t.Fatal(err)
	}
	if all, _, _, _ := s.ListMessages("c", "", "", 50); ids(all) != "zmak123" {
		t.Fatalf("history: %s", ids(all))
	}
}

func TestAMuteEnds(t *testing.T) {
	s := orderStore(t)
	yes, soon := true, time.Now().Add(60*time.Millisecond).UTC().Format(time.RFC3339Nano)
	c, err := s.SetChatMute("c", &yes, &soon)
	if err != nil || !c.IsMuted {
		t.Fatalf("%+v %v", c, err)
	}
	if over, _ := s.EndMutes(); len(over) != 0 {
		t.Fatal("too early")
	}
	time.Sleep(80 * time.Millisecond)
	if d, _ := s.GetChat("c"); d.IsMuted || d.MutedUntil != nil {
		t.Fatal("still muted")
	}
	if l, _, _ := s.ListChats(domain.ChatFilterAll, "", 10); len(l) != 1 || l[0].IsMuted {
		t.Fatalf("in the list: %+v", l)
	}
	if over, _ := s.EndMutes(); len(over) != 1 {
		t.Fatal("nobody is told")
	}
	if over, _ := s.EndMutes(); len(over) != 0 {
		t.Fatal("told twice")
	}
	if _, err := s.SetChatMute("c", &yes, nil); err != nil {
		t.Fatal(err)
	}
	if over, _ := s.EndMutes(); len(over) != 0 {
		t.Fatal("one without an end has ended")
	}
}

func orderStore(t *testing.T) *AccountStore {
	t.Helper()
	s, err := Open(t.TempDir(), "acc")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if err := s.AddChat(domain.ChatSummary{ID: "c", Title: "Chat"}, true); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestOnePersonReactsOnce(t *testing.T) {
	s := orderStore(t)
	m := domain.MessageRecord{ID: "r", ChatID: "c", SenderID: "x", Kind: "text", Body: "hi", CreatedAt: "2026-12-20T10:00:00Z",
		Reactions: []domain.Reaction{{Emoji: "👍", SenderID: "x"}, {Emoji: "👍", SenderID: "x"}}}
	if err := s.AddHistory(History{Messages: []domain.MessageRecord{m}}); err != nil {
		t.Fatalf("a whole piece of history is lost: %v", err)
	}
	if got, _ := s.GetMessage("r"); len(got.Reactions) != 1 {
		t.Fatalf("%+v", got.Reactions)
	}
}
