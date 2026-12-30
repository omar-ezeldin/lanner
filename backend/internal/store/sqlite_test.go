package store

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/text"
)

func TestStoreIsolationAndWALMode(t *testing.T) {
	root := t.TempDir()
	s1, err := Open(root, "acc-personal")
	if err != nil {
		t.Fatalf("Open acc-personal: %v", err)
	}
	defer s1.Close()

	s2, err := Open(root, "acc-work")
	if err != nil {
		t.Fatalf("Open acc-work: %v", err)
	}
	defer s2.Close()

	// Verify exact path layout accounts/<accountId>/messages.db.
	wantDB1 := filepath.Join(root, "accounts", "acc-personal", "messages.db")
	if s1.DBPath() != wantDB1 {
		t.Fatalf("DBPath = %s, want %s", s1.DBPath(), wantDB1)
	}

	var mode string
	if err := s1.db.QueryRow("PRAGMA journal_mode;").Scan(&mode); err != nil {
		t.Fatalf("read journal_mode: %v", err)
	}
	if mode != "wal" {
		t.Fatalf("journal_mode = %q, want wal", mode)
	}

	// Verify strict account isolation.
	if err := s1.UpsertChat(domain.ChatSummary{
		ID:             "chat-1",
		AccountID:      "acc-personal",
		Title:          "Personal Thread",
		LastActivityAt: "2026-12-20T10:00:00Z",
	}); err != nil {
		t.Fatalf("UpsertChat s1: %v", err)
	}
	if _, err := s2.GetChat("chat-1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected acc-work not to see acc-personal chat, got %v", err)
	}
}

func TestStoreCRUDPaginationAndMedia(t *testing.T) {
	root := t.TempDir()
	s, err := Open(root, "acc-1")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s.Close()

	// Chats & filters.
	chats := []domain.ChatSummary{
		{ID: "c-pin", AccountID: "acc-1", Title: "Pinned", IsPinned: true, LastActivityAt: "2026-12-20T09:00:00Z"},
		{ID: "c-group", AccountID: "acc-1", Title: "Design Team", IsGroup: true, UnreadCount: 3, LastActivityAt: "2026-12-20T11:00:00Z"},
		{ID: "c-arch", AccountID: "acc-1", Title: "Archived", IsArchived: true, LastActivityAt: "2026-12-20T12:00:00Z"},
	}
	for _, c := range chats {
		if err := s.UpsertChat(c); err != nil {
			t.Fatalf("UpsertChat(%s): %v", c.ID, err)
		}
	}

	all, _, err := s.ListChats(domain.ChatFilterAll, "", 10)
	if err != nil {
		t.Fatalf("ListChats all: %v", err)
	}
	if len(all) != 2 || all[0].ID != "c-pin" || all[1].ID != "c-group" {
		t.Fatalf("unexpected all order: %+v", all)
	}

	unread, _, _ := s.ListChats(domain.ChatFilterUnread, "", 10)
	if len(unread) != 1 || unread[0].ID != "c-group" {
		t.Fatalf("unexpected unread: %+v", unread)
	}
	groups, _, _ := s.ListChats(domain.ChatFilterGroups, "", 10)
	if len(groups) != 1 || groups[0].ID != "c-group" {
		t.Fatalf("unexpected groups: %+v", groups)
	}
	pinned, _, _ := s.ListChats(domain.ChatFilterPinned, "", 10)
	if len(pinned) != 1 || pinned[0].ID != "c-pin" {
		t.Fatalf("unexpected pinned: %+v", pinned)
	}
	archived, _, _ := s.ListChats(domain.ChatFilterArchived, "", 10)
	if len(archived) != 1 || archived[0].ID != "c-arch" {
		t.Fatalf("unexpected archived: %+v", archived)
	}

	// Pin/mute/archive/draft/markRead.
	if err := s.SaveDraft("c-group", "مسودة رسالة"); err != nil {
		t.Fatalf("SaveDraft: %v", err)
	}
	until := "2099-12-21T00:00:00Z"
	muted := true
	chat, err := s.SetChatMute("c-group", &muted, &until)
	if err != nil || !chat.IsMuted || chat.MutedUntil == nil || *chat.MutedUntil != until {
		t.Fatalf("SetChatMute failed: %+v, err=%v", chat, err)
	}
	if err := s.MarkRead("c-group", ""); err != nil {
		t.Fatalf("MarkRead: %v", err)
	}
	d, err := s.GetChat("c-group")
	if err != nil || d.UnreadCount != 0 || d.DraftText != "مسودة رسالة" {
		t.Fatalf("GetChat after markRead/draft: %+v, err=%v", d, err)
	}

	// Insert messages incl. media, doc, link, poll.
	msgs := []domain.MessageRecord{
		{
			ID: "m-1", ChatID: "c-group", AccountID: "acc-1", SenderID: "u-ziad", SenderName: "Ziad",
			Kind: domain.MessageKindText, Body: "Check docs at https://lanner.app/docs right now",
			CreatedAt: "2026-12-20T10:01:00Z",
		},
		{
			ID: "m-2", ChatID: "c-group", AccountID: "acc-1", SenderID: "u-hana", SenderName: "Hana",
			Kind: domain.MessageKindImage, Body: "Sunset photo",
			Media: &domain.MediaAttachment{
				MediaID: "med-img-1", Kind: "image", MimeType: "image/webp", SizeBytes: 42000, Caption: "Sunset photo",
			},
			CreatedAt: "2026-12-20T10:02:00Z",
		},
		{
			ID: "m-3", ChatID: "c-group", AccountID: "acc-1", SenderID: "me", SenderName: "Karim", FromMe: true,
			Kind: domain.MessageKindDocument, Body: "Architecture PDF",
			Media: &domain.MediaAttachment{
				MediaID: "med-doc-1", Kind: "document", MimeType: "application/pdf", FileName: "arch.pdf", SizeBytes: 120000,
			},
			CreatedAt: "2026-12-20T10:03:00Z",
		},
		{
			ID: "m-4", ChatID: "c-group", AccountID: "acc-1", SenderID: "u-ziad", SenderName: "Ziad",
			Kind: domain.MessageKindPoll, Body: "Release day?",
			Poll: &domain.PollData{
				Question:    "Release day?",
				MultiSelect: false,
				Options: []domain.PollOption{
					{ID: "opt-1", Label: "Thursday", VoterIDs: []string{"u-ziad"}},
					{ID: "opt-2", Label: "Sunday", VoterIDs: []string{}},
				},
				TotalVotes: 1,
			},
			CreatedAt: "2026-12-20T10:04:00Z",
		},
	}
	if err := s.UpsertMessagesBatch(msgs); err != nil {
		t.Fatalf("UpsertMessagesBatch: %v", err)
	}

	// Cursor pagination (2 per page).
	page2, prev, _, err := s.ListMessages("c-group", "", "", 2)
	if err != nil || len(page2) != 2 || page2[0].ID != "m-3" || page2[1].ID != "m-4" || prev == "" {
		t.Fatalf("ListMessages page2 unexpected: ids=%v prev=%q err=%v", page2, prev, err)
	}
	page1, prev1, _, err := s.ListMessages("c-group", prev, "", 2)
	if err != nil || len(page1) != 2 || page1[0].ID != "m-1" || page1[1].ID != "m-2" || prev1 != "" {
		t.Fatalf("ListMessages page1 unexpected: ids=%v prev=%q err=%v", page1, prev1, err)
	}

	// Edit, react, star, vote poll, delete tombstone.
	edited, err := s.EditMessage("c-group", "m-1", "تم تعديل الرسالة https://lanner.app/docs")
	if err != nil || edited.Dir != domain.TextDirectionRTL || edited.EditedAt == "" {
		t.Fatalf("EditMessage failed: %+v, err=%v", edited, err)
	}
	reacted, err := s.ToggleReaction("c-group", "m-1", "me", "Karim", true, "🔥")
	if err != nil || len(reacted.Reactions) != 1 {
		t.Fatalf("ToggleReaction add failed: %+v, err=%v", reacted, err)
	}
	reacted, err = s.ToggleReaction("c-group", "m-1", "me", "Karim", true, "🔥")
	if err != nil || len(reacted.Reactions) != 0 {
		t.Fatalf("ToggleReaction remove failed: %+v, err=%v", reacted, err)
	}
	starred, err := s.StarMessage("c-group", "m-2", true)
	if err != nil || !starred.IsStarred {
		t.Fatalf("StarMessage failed: %+v, err=%v", starred, err)
	}
	voted, err := s.VotePoll("c-group", "m-4", "me", "opt-2")
	if err != nil || voted.Poll == nil || voted.Poll.TotalVotes != 2 || !voted.Poll.Options[1].VotedByMe {
		t.Fatalf("VotePoll failed: %+v, err=%v", voted, err)
	}

	// Media drawer categories.
	mediaItems, err := s.ListMedia("c-group", "media")
	if err != nil || len(mediaItems) != 1 || mediaItems[0].MediaID != "med-img-1" {
		t.Fatalf("ListMedia media unexpected: %+v, err=%v", mediaItems, err)
	}
	docItems, err := s.ListMedia("c-group", "documents")
	if err != nil || len(docItems) != 1 || docItems[0].MediaID != "med-doc-1" {
		t.Fatalf("ListMedia documents unexpected: %+v, err=%v", docItems, err)
	}
	linkItems, err := s.ListMedia("c-group", "links")
	if err != nil || len(linkItems) != 1 || linkItems[0].URL != "https://lanner.app/docs" {
		t.Fatalf("ListMedia links unexpected: %+v, err=%v", linkItems, err)
	}

	// Soft-delete tombstone removes item from search.
	del, err := s.DeleteMessage("c-group", "m-1", "everyone")
	if err != nil || !del.Deleted || del.DeletedScope != "everyone" || del.Body != "" {
		t.Fatalf("DeleteMessage failed: %+v, err=%v", del, err)
	}
	hits, _, err := s.SearchMessages("تعديل", "c-group", "", 10)
	if err != nil || len(hits) != 0 {
		t.Fatalf("expected deleted message excluded from FTS5 search, got %+v, err=%v", hits, err)
	}
}

// Inside one chat the newest come first, also when an older one matches better.
func TestSearchInOneChatIsNewestFirst(t *testing.T) {
	s, err := Open(t.TempDir(), "acc-order")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s.Close()
	if err := s.UpsertChat(domain.ChatSummary{ID: "c", AccountID: "acc-order", Title: "Order"}); err != nil {
		t.Fatalf("UpsertChat: %v", err)
	}
	for i, body := range []string{"report", "report", "a much longer message that only mentions the report somewhere near its end"} {
		m := domain.MessageRecord{
			ID: fmt.Sprintf("m-%d", i), ChatID: "c", AccountID: "acc-order", SenderID: "x", Kind: domain.MessageKindText, Body: body,
			CreatedAt: fmt.Sprintf("2026-12-0%dT10:00:00Z", i+1),
		}
		if err := s.UpsertMessage(m); err != nil {
			t.Fatalf("UpsertMessage: %v", err)
		}
	}
	hits, _, err := s.SearchMessages("report", "c", "", 2)
	if err != nil || len(hits) != 2 || hits[0].MessageID != "m-2" || hits[1].MessageID != "m-1" {
		t.Fatalf("expected the two newest, newest first, got %+v, err=%v", hits, err)
	}
}

func TestStoreFTS5ArabicAndEnglishPerformance(t *testing.T) {
	root := t.TempDir()
	s, err := Open(root, "acc-bench")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s.Close()

	if err := s.UpsertChat(domain.ChatSummary{
		ID: "c-bench", AccountID: "acc-bench", Title: "Mixed Benchmark Chat",
		IsGroup: true, LastActivityAt: "2026-12-20T12:00:00Z",
	}); err != nil {
		t.Fatalf("UpsertChat: %v", err)
	}

	const totalMessages = 1200
	baseTime := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	msgs := make([]domain.MessageRecord, 0, totalMessages)

	for i := 0; i < totalMessages; i++ {
		var body string
		switch {
		case i == 321:
			body = "تَقْرِيرُ الأَدَاءِ النِّهَائِي لِنِظَامِ لانر — جاهز للمراجعة على الخادم"
		case i == 654:
			body = "إِبْرَاهِيمُ أرسل مِلَفَّ المِعماريّة (Architecture) لمشروع القاهِرَة الجديدة"
		case i == 987:
			body = "Completed SQLite WAL checkpoint and FTS5 benchmark with QuantumToken99"
		case i%2 == 0:
			body = fmt.Sprintf("English message #%d discussing sidebar virtualization, motion curves, and release readiness.", i)
		default:
			body = fmt.Sprintf("رسالة عربية رقم %d عن تطوير التطبيق وسرعة البحث المحلي وإدارة النسخ الاحتياطية.", i)
		}

		msgs = append(msgs, domain.MessageRecord{
			ID:         fmt.Sprintf("msg-%04d", i),
			ChatID:     "c-bench",
			AccountID:  "acc-bench",
			SenderID:   fmt.Sprintf("u-%d", i%5),
			SenderName: "Sender",
			Kind:       domain.MessageKindText,
			Body:       body,
			Dir:        domain.TextDirection(text.DetectDirection(body)),
			Status:     domain.MessageStatusRead,
			CreatedAt:  domain.FormatTimestamp(baseTime.Add(time.Duration(i) * time.Minute)),
		})
	}

	if err := s.UpsertMessagesBatch(msgs); err != nil {
		t.Fatalf("UpsertMessagesBatch(1200): %v", err)
	}
	if err := s.OptimizeFTS(); err != nil {
		t.Fatalf("OptimizeFTS: %v", err)
	}

	// Diacritic-insensitive + Alef/Ya/Ta-Marbuta normalized Arabic search!
	arHits, arTookMs, err := s.SearchMessages("تقرير الاداء النهائي", "", "", 20)
	if err != nil {
		t.Fatalf("Arabic FTS5 search: %v", err)
	}
	if len(arHits) != 1 || arHits[0].MessageID != "msg-0321" || arHits[0].Dir != domain.TextDirectionRTL {
		t.Fatalf("unexpected Arabic hits: %+v", arHits)
	}

	// Alef-Hamza & Ta-Marbuta insensitive Arabic search (ابراهيم + القاهره -> إِبْرَاهِيمُ + القاهِرَة).
	arHits2, arTookMs2, err := s.SearchMessages("ابراهيم القاهره", "", "", 20)
	if err != nil {
		t.Fatalf("Arabic normalized FTS5 search: %v", err)
	}
	if len(arHits2) != 1 || arHits2[0].MessageID != "msg-0654" {
		t.Fatalf("unexpected Arabic normalized hits: %+v", arHits2)
	}

	// English prefix search.
	enHits, enTookMs, err := s.SearchMessages("QuantumTok", "", "", 20)
	if err != nil {
		t.Fatalf("English FTS5 prefix search: %v", err)
	}
	if len(enHits) != 1 || enHits[0].MessageID != "msg-0987" || enHits[0].Dir != domain.TextDirectionLTR {
		t.Fatalf("unexpected English hits: %+v", enHits)
	}

	t.Logf("FTS5 1,200-msg latency: arabic_diacritics=%.3fms arabic_alef=%.3fms english_prefix=%.3fms", arTookMs, arTookMs2, enTookMs)
	if most := 5.0 * slower; arTookMs >= most || arTookMs2 >= most || enTookMs >= most {
		t.Errorf("FTS5 search exceeded its target: %.3fms / %.3fms / %.3fms", arTookMs, arTookMs2, enTookMs)
	}
}

func TestStoreCheckpointAndSnapshotInto(t *testing.T) {
	root := t.TempDir()
	s, err := Open(root, "acc-snap")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s.Close()

	if err := s.UpsertChat(domain.ChatSummary{
		ID: "c-snap", AccountID: "acc-snap", Title: "Snapshot Test", LastActivityAt: "2026-12-20T10:00:00Z",
	}); err != nil {
		t.Fatalf("UpsertChat: %v", err)
	}
	if err := s.UpsertMessage(domain.MessageRecord{
		ID: "m-snap", ChatID: "c-snap", AccountID: "acc-snap", SenderID: "me", FromMe: true,
		Kind: domain.MessageKindText, Body: "Persisted across VACUUM INTO", CreatedAt: "2026-12-20T10:00:00Z",
	}); err != nil {
		t.Fatalf("UpsertMessage: %v", err)
	}

	if err := s.CheckpointWAL(); err != nil {
		t.Fatalf("CheckpointWAL: %v", err)
	}

	snapPath := filepath.Join(t.TempDir(), "snapshot.db")
	if err := s.SnapshotInto(snapPath); err != nil {
		t.Fatalf("SnapshotInto: %v", err)
	}
	if _, err := os.Stat(snapPath); err != nil {
		t.Fatalf("snapshot missing: %v", err)
	}

	snapDB, err := sql.Open("sqlite", snapPath)
	if err != nil {
		t.Fatalf("open snapshot: %v", err)
	}
	defer snapDB.Close()

	var body string
	if err := snapDB.QueryRow("SELECT body FROM messages WHERE id = 'm-snap';").Scan(&body); err != nil {
		t.Fatalf("query snapshot: %v", err)
	}
	if snapshotBody := body; snapshotBody != "Persisted across VACUUM INTO" {
		t.Fatalf("snapshot body = %q", snapshotBody)
	}
}

func TestStoreFixedWidthTimestampOrderingAndCorruptJSONError(t *testing.T) {
	root := t.TempDir()
	s, err := Open(root, "acc-ts")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s.Close()

	if err := s.UpsertChat(domain.ChatSummary{
		ID: "c-ts", AccountID: "acc-ts", Title: "Timestamp Chat",
		LastActivityAt: "2026-12-20T12:00:00Z",
	}); err != nil {
		t.Fatalf("UpsertChat: %v", err)
	}

	// Mix RFC3339 (no fraction) and RFC3339Nano within the exact same second.
	// Without normalization, 'Z' (ASCII 90) sorts AFTER '.' (ASCII 46), breaking chronological order!
	msgs := []domain.MessageRecord{
		{ID: "m-mid", ChatID: "c-ts", AccountID: "acc-ts", SenderID: "me", Body: "middle", CreatedAt: "2026-12-20T12:00:00.250Z"},
		{ID: "m-first", ChatID: "c-ts", AccountID: "acc-ts", SenderID: "me", Body: "first", CreatedAt: "2026-12-20T12:00:00Z"},
		{ID: "m-nano", ChatID: "c-ts", AccountID: "acc-ts", SenderID: "me", Body: "second", CreatedAt: "2026-12-20T12:00:00.050123Z"},
	}
	if err := s.UpsertMessagesBatch(msgs); err != nil {
		t.Fatalf("UpsertMessagesBatch: %v", err)
	}

	listed, _, _, err := s.ListMessages("c-ts", "", "", 10)
	if err != nil {
		t.Fatalf("ListMessages: %v", err)
	}
	if len(listed) != 3 || listed[0].ID != "m-first" || listed[1].ID != "m-nano" || listed[2].ID != "m-mid" {
		t.Fatalf("unexpected chronological order: %+v", listed)
	}
	if listed[0].CreatedAt != "2026-12-20T12:00:00.000Z" ||
		listed[1].CreatedAt != "2026-12-20T12:00:00.050Z" ||
		listed[2].CreatedAt != "2026-12-20T12:00:00.250Z" {
		t.Fatalf("expected fixed-width millisecond UTC timestamps, got %q, %q, %q",
			listed[0].CreatedAt, listed[1].CreatedAt, listed[2].CreatedAt)
	}

	chat, err := s.GetChat("c-ts")
	if err != nil {
		t.Fatalf("GetChat: %v", err)
	}
	if chat.LastActivityAt != "2026-12-20T12:00:00.250Z" || chat.LastMessage == nil || chat.LastMessage.ID != "m-mid" {
		t.Fatalf("expected latest chat activity to point to m-mid (00.250Z), got %+v", chat.ChatSummary)
	}

	// Corrupt media_json directly in SQLite and verify GetMessage returns an error (not swallowed).
	if _, err := s.db.Exec("UPDATE messages SET media_json = '{bad-json' WHERE id = 'm-first';"); err != nil {
		t.Fatalf("corrupt media_json: %v", err)
	}
	if _, err := s.GetMessage("m-first"); err == nil {
		t.Fatal("expected GetMessage to return error on corrupt media_json")
	}
	if _, err := s.db.Exec("UPDATE messages SET media_json = NULL, voice_note_json = '{bad-json' WHERE id = 'm-first';"); err != nil {
		t.Fatalf("corrupt voice_note_json: %v", err)
	}
	if _, err := s.GetMessage("m-first"); err == nil {
		t.Fatal("expected GetMessage to return error on corrupt voice_note_json")
	}
}

// A message can still be on its way when the account is closed.
func TestUseAfterClose(t *testing.T) {
	s, err := Open(t.TempDir(), "acc")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetChat("chat"); err == nil {
		t.Fatal("a closed store answered")
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestSearchFindsAnArabicSenderAndAFile(t *testing.T) {
	s, err := Open(t.TempDir(), "acc-names")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s.Close()
	if err := s.UpsertChat(domain.ChatSummary{ID: "c", AccountID: "acc-names", Title: "Group", IsGroup: true}); err != nil {
		t.Fatalf("UpsertChat: %v", err)
	}
	for i, name := range []string{"أحمد", "فاطمة", "منى"} {
		if err := s.UpsertMessage(domain.MessageRecord{
			ID: fmt.Sprintf("m-%d", i), ChatID: "c", AccountID: "acc-names", SenderID: fmt.Sprintf("u-%d", i), SenderName: name,
			Kind: domain.MessageKindText, Body: "hello", CreatedAt: fmt.Sprintf("2026-12-0%dT10:00:00Z", i+1),
		}); err != nil {
			t.Fatalf("UpsertMessage: %v", err)
		}
		for _, words := range []string{name, name + " hello", text.NormalizeSearchText(name)} {
			hits, _, err := s.SearchMessages(words, "c", "", 10)
			if err != nil || len(hits) != 1 {
				t.Errorf("%s: %d hits, err=%v", words, len(hits), err)
			}
		}
	}
	if err := s.UpsertMessage(domain.MessageRecord{ID: "doc", ChatID: "c", SenderID: "x", Kind: domain.MessageKindDocument,
		Media: &domain.MediaAttachment{MediaID: "doc", Kind: "document", FileName: "thermal-sheet.pdf"}, CreatedAt: "2026-12-11T10:00:00Z"}); err != nil {
		t.Fatal(err)
	}
	hits, _, err := s.SearchMessages("thermal", "c", "", 10)
	if err != nil || len(hits) != 1 || hits[0].Snippet != "thermal-sheet.pdf" {
		t.Fatalf("got %+v, err=%v", hits, err)
	}
}

func TestExportOfAVeryLongChat(t *testing.T) {
	s, err := Open(t.TempDir(), "acc")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.UpsertChat(domain.ChatSummary{ID: "c", Title: "c"}); err != nil {
		t.Fatal(err)
	}
	all := make([]domain.MessageRecord, 32767)
	for i := range all {
		all[i] = domain.MessageRecord{ID: fmt.Sprint("m", i), ChatID: "c", Body: "x", CreatedAt: time.Unix(int64(1700000000+i), 0).UTC().Format(time.RFC3339Nano)}
	}
	if err := s.UpsertMessagesBatch(all); err != nil {
		t.Fatal(err)
	}
	if got, err := s.AllMessagesForExport("c"); err != nil || len(got) != len(all) {
		t.Fatal(len(got), err)
	}
}

func TestDeletedForMeStaysGone(t *testing.T) {
	s, err := Open(t.TempDir(), "acc")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.UpsertChat(domain.ChatSummary{ID: "c", Title: "c"}); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertMessage(domain.MessageRecord{ID: "m", ChatID: "c", Body: "x"}); err != nil {
		t.Fatal(err)
	}
	for _, scope := range []string{"me", "everyone"} {
		msg, err := s.DeleteMessage("c", "m", scope)
		if err != nil || msg.DeletedScope != "me" {
			t.Fatal(scope, msg, err)
		}
	}
}
