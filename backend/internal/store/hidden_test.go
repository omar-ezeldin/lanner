package store

import (
	"testing"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func listed(t *testing.T, s *AccountStore) map[string]string {
	t.Helper()
	items, _, err := s.ListChats(domain.ChatFilterAll, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, c := range items {
		out[c.ID] = c.LastActivityAt
	}
	return out
}

// Somebody never written to stays out of the list when WhatsApp tells their number.
func TestEmptyChatsStayHiddenWhenTheyMove(t *testing.T) {
	s, err := Open(t.TempDir(), "acc")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(s.AddChat(domain.ChatSummary{ID: "1@lid", Title: "Nobody"}, false))
	must(s.MoveChat("1@lid", domain.ChatSummary{ID: "1@s.whatsapp.net", Title: "Nobody"}))
	if l := listed(t, s); len(l) != 0 {
		t.Fatalf("an empty chat came into the list: %v", l)
	}
	if d, err := s.GetChat("1@s.whatsapp.net"); err != nil || !d.IsNew {
		t.Fatalf("%+v %v", d, err)
	}
	old := "2025-03-01T10:00:00Z"
	must(s.AddChat(domain.ChatSummary{ID: "2@lid", Title: "Friend", LastActivityAt: old}, true))
	must(s.UpsertMessage(domain.MessageRecord{ID: "m", ChatID: "2@lid", SenderID: "2@lid", Kind: "text", Body: "hi", CreatedAt: old}))
	must(s.AddChat(domain.ChatSummary{ID: "2@s.whatsapp.net", Title: "Friend"}, false))
	must(s.MoveChat("2@lid", domain.ChatSummary{ID: "2@s.whatsapp.net", Title: "Friend"}))
	if l := listed(t, s); len(l) != 1 || l["2@s.whatsapp.net"][:10] != old[:10] {
		t.Fatalf("the chat with a message: %v", l)
	}

	// What an earlier version put there goes away once; a cleared chat stays
	must(s.AddChat(domain.ChatSummary{ID: "3@s.whatsapp.net", Title: "Stranger"}, true))
	must(s.Clear("2@s.whatsapp.net"))
	if l := listed(t, s); len(l) != 2 {
		t.Fatalf("before: %v", l)
	}
	if _, err := s.db.Exec("PRAGMA user_version = 2;"); err != nil {
		t.Fatal(err)
	}
	must(s.migrate())
	if l := listed(t, s); len(l) != 1 || l["2@s.whatsapp.net"] == "" {
		t.Fatalf("after: %v", l)
	}
}
