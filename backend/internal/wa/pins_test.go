package wa

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func TestPinsEnd(t *testing.T) {
	m, acc, a := linkedPhone(t)
	pin := func(id string, ago time.Duration, long uint32) {
		e := event(annaJID, annaJID, false, "p"+id, &waE2E.Message{
			PinInChatMessage:   &waE2E.PinInChatMessage{Key: &waCommon.MessageKey{ID: proto.String(id)}, Type: waE2E.PinInChatMessage_PIN_FOR_ALL.Enum()},
			MessageContextInfo: &waE2E.MessageContextInfo{MessageAddOnDurationInSecs: proto.Uint32(long)}})
		e.Info.Timestamp = time.Now().Add(-ago)
		a.handleEvent(e)
	}
	pinned := func() (ids string) {
		m.endPins(acc)
		for _, g := range messages(t, m, annaJID) {
			if g.IsPinned {
				ids += g.ID
			}
		}
		return ids
	}
	a.handleEvent(written("A", time.Now().Add(-48*time.Hour)))
	a.handleEvent(written("B", time.Now().Add(-47*time.Hour)))
	const day = 24 * 3600
	pin("A", 23*time.Hour, day)
	if g := pinned(); g != "A" {
		t.Errorf("an hour is left: %q", g)
	}
	pin("A", 25*time.Hour, day)
	if g := pinned(); g != "" {
		t.Errorf("it is over: %q", g)
	}
	pin("A", 23*time.Hour, day)
	pin("B", 48*time.Hour, 0)
	if g := pinned(); g != "B" {
		t.Errorf("the next one, without an end: %q", g)
	}
	// What was pinned before it must not end the new one
	pin("B", 25*time.Hour, day)
	pin("B", 25*time.Hour, 30*day)
	if g := pinned(); g != "B" {
		t.Errorf("pinned again for longer: %q", g)
	}
}
