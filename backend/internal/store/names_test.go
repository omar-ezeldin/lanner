package store

import (
	"fmt"
	"testing"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// Every connection brings all names and groups again. That must not hold up a message that is being sent.
func TestNamesDontHoldUpWriting(t *testing.T) {
	s, err := Open(t.TempDir(), "acc")
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]string{}
	g := domain.ChatDetails{ChatSummary: domain.ChatSummary{ID: "g@g.us", Title: "Group", IsGroup: true}}
	for i := range 3000 {
		id := fmt.Sprintf("%d@s.whatsapp.net", i)
		names[id] = fmt.Sprintf("Person %d", i)
		g.Participants = append(g.Participants, domain.ChatParticipant{ID: id, DisplayName: names[id], Role: "member"})
	}
	if err := s.PutGroups([]domain.ChatDetails{g}); err != nil {
		t.Fatal(err)
	}
	names["7@s.whatsapp.net"] = "Somebody new"
	if err := s.Rename(names); err != nil {
		t.Fatal(err)
	}
	d, err := s.GetChat("g@g.us")
	if err != nil || len(d.Participants) != 3000 {
		t.Fatalf("members: %d %v", len(d.Participants), err)
	}
	found := false
	for _, p := range d.Participants {
		found = found || p.ID == "7@s.whatsapp.net" && p.DisplayName == "Somebody new"
	}
	if !found {
		t.Fatal("the new name isn't there")
	}
	start := time.Now()
	if err := s.Rename(names); err != nil {
		t.Fatal(err)
	}
	if took := time.Since(start); took > 500*time.Millisecond {
		t.Fatalf("nothing new took %v", took)
	}
	// Somebody leaves
	g.Participants = g.Participants[1:]
	if err := s.PutGroups([]domain.ChatDetails{g}); err != nil {
		t.Fatal(err)
	}
	if d, _ = s.GetChat("g@g.us"); len(d.Participants) != 2999 {
		t.Fatalf("members after: %d", len(d.Participants))
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	if err := s.Rename(names); err == nil {
		t.Fatal("names went into a closed database")
	}
}
