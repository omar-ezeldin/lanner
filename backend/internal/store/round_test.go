package store

import (
	"testing"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// Video notes from before were kept as any other video.
func TestOldVideoNotesAreFoundOnce(t *testing.T) {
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
	must(s.AddChat(domain.ChatSummary{ID: "1@s.whatsapp.net", Title: "Anna"}, true))
	put := func(id, body string, w, h, ms int, gif bool) {
		must(s.UpsertMessage(domain.MessageRecord{ID: id, ChatID: "1@s.whatsapp.net", SenderID: "1@s.whatsapp.net", Kind: "video", Body: body, CreatedAt: "2026-12-01T10:00:00Z",
			Media: &domain.MediaAttachment{MediaID: id, Kind: "video", MimeType: "video/mp4", Width: w, Height: h, DurationMs: ms, Gif: gif}}))
	}
	put("note", "", 480, 480, 9000, false)
	put("words", "look", 480, 480, 9000, false)
	put("wide", "", 640, 480, 9000, false)
	put("long", "", 480, 480, 90000, false)
	put("gif", "", 480, 480, 3000, true)
	put("sizeless", "", 0, 0, 3000, false)
	for range 2 {
		if _, err := s.db.Exec("PRAGMA user_version = 3;"); err != nil {
			t.Fatal(err)
		}
		must(s.migrate())
	}
	for _, id := range []string{"note", "words", "wide", "long", "gif", "sizeless"} {
		m, err := s.GetMessage(id)
		if err != nil || m.Media == nil || m.Media.Round != (id == "note") || m.Media.Gif != (id == "gif") {
			t.Fatalf("%s: %+v %v", id, m.Media, err)
		}
	}
}
