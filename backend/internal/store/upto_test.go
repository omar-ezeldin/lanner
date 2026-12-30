package store

import (
	"testing"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestATickNeverGoesBack(t *testing.T) {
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
	must(s.AddChat(domain.ChatSummary{ID: "c", Title: "C"}, true))
	msg := domain.MessageRecord{ID: "m", ChatID: "c", AccountID: "acc", FromMe: true, Kind: domain.MessageKindText, Body: "hi", Status: domain.MessageStatusFailed, CreatedAt: nowISO()}
	for _, step := range []struct{ write, want domain.MessageStatus }{
		{domain.MessageStatusFailed, domain.MessageStatusFailed},
		{domain.MessageStatusSending, domain.MessageStatusSending}, // tried again
		{domain.MessageStatusDelivered, domain.MessageStatusDelivered},
		{domain.MessageStatusSent, domain.MessageStatusDelivered},
		{domain.MessageStatusRead, domain.MessageStatusRead},
		{domain.MessageStatusDelivered, domain.MessageStatusRead},
	} {
		msg.Status = step.write
		must(s.UpsertMessage(msg))
		if now, err := s.GetMessage("m"); err != nil || now.Status != step.want {
			t.Fatalf("wrote %s: %s, want %s (%v)", step.write, now.Status, step.want, err)
		}
	}
}

func TestAChatKeepsItsSettingsWhenItMoves(t *testing.T) {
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
	for _, there := range []bool{false, true} {
		from, to := "1@lid", "1@s.whatsapp.net"
		if there {
			from, to = "2@lid", "2@s.whatsapp.net"
			must(s.AddChat(domain.ChatSummary{ID: to, Title: "B"}, true))
		}
		must(s.AddChat(domain.ChatSummary{ID: from, Title: "A"}, true))
		must(s.ChangeExtra(from, func(e *domain.ChatExtra) { e.IsFavorite, e.DisappearAfter, e.Labels = true, 86400, []string{"x"} }))
		must(s.SaveDraft(from, "half"))
		must(s.SetPlace(from, true, false, false, nil))
		must(s.MoveChat(from, domain.ChatSummary{ID: to, Title: "A"}))
		c, err := s.GetChat(to)
		if err != nil || !c.IsFavorite || c.DisappearAfter != 86400 || len(c.Labels) != 1 || c.DraftText != "half" || !c.IsPinned {
			t.Fatalf("there before %v: %+v %v", there, c.ChatSummary, err)
		}
	}
}
