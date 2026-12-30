package store

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestAFullDiskMayPass(t *testing.T) {
	s, err := Open(t.TempDir(), "acc")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertChat(domain.ChatSummary{ID: "c", AccountID: "acc", Title: "Anna"}); err != nil {
		t.Fatal(err)
	}
	put := func(id, chat, body string) error {
		return s.UpsertMessage(domain.MessageRecord{ID: id, ChatID: chat, AccountID: "acc", Kind: domain.MessageKindText, Body: body, CreatedAt: domain.NowISO()})
	}
	// One connection, with not a page more than it has now: what a full disk looks like to it
	s.db.SetMaxOpenConns(1)
	var pages int
	if err := s.db.QueryRow("PRAGMA page_count;").Scan(&pages); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(fmt.Sprintf("PRAGMA max_page_count = %d;", pages)); err != nil {
		t.Fatal(err)
	}
	if err := put("m", "c", strings.Repeat("long ", 100000)); !MayPass(err) {
		t.Errorf("full: %v", err)
	}
	if _, err := s.db.Exec("PRAGMA max_page_count = 1000000;"); err != nil {
		t.Fatal(err)
	}
	if err := put("m", "c", "short"); err != nil {
		t.Errorf("there is room again: %v", err)
	}
	if err := put("n", "nowhere", "x"); err == nil || MayPass(err) {
		t.Errorf("a chat that isn't there: %v", err)
	}
	if MayPass(nil) || MayPass(errors.New("something else")) {
		t.Error("nothing, or something unknown, doesn't pass")
	}
	_ = s.Close()
	if err := put("o", "c", "x"); !MayPass(err) {
		t.Errorf("closed: %v", err)
	}
}
