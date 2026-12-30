package wa

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestD8SendWhileMoving(t *testing.T) {
	m, acc, p := pretend(t)
	p.handleEvent(event(bobL, bobL, false, "B1", says("hi")))
	var mu sync.Mutex
	var evs []domain.TransportEvent
	m.Subscribe(func(e domain.TransportEvent) { mu.Lock(); evs = append(evs, e); mu.Unlock() })
	sent, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: bobL.String(), Body: "slow"})
	if err != nil {
		t.Fatal(err)
	}
	e := event(bobL, bobL, false, "B2", says("hi"))
	e.Info.SenderAlt = bobN
	p.handleEvent(e)
	until(t, "not sent", func() bool { g, _ := acc.store.GetMessage(sent.ID); return g.Status == domain.MessageStatusSent })
	time.Sleep(50 * time.Millisecond)
	g, _ := acc.store.GetMessage(sent.ID)
	if g.ChatID != bobN.String() || acc.store.HasChat(bobL.String()) {
		t.Errorf("chat %s", g.ChatID)
	}
	mu.Lock()
	defer mu.Unlock()
	for _, e := range evs {
		if e.Message != nil && e.Message.ID == sent.ID {
			t.Logf("%s event chat=%s message chat=%s status=%s", e.Type, e.ChatID, e.Message.ChatID, e.Message.Status)
			if e.Type == "message.updated" && e.Message.Status == domain.MessageStatusSent && e.ChatID != bobN.String() {
				t.Errorf("told for a chat that is gone")
			}
		}
	}
}
func TestD6Resend(t *testing.T) {
	m, acc, p := pretend(t)
	p.fail = true
	sent, err := m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: "x"})
	if err != nil {
		t.Fatal(err)
	}
	is := func(s domain.MessageStatus) func() bool {
		return func() bool { g, _ := acc.store.GetMessage(sent.ID); return g.Status == s }
	}
	until(t, "f", is(domain.MessageStatusFailed))
	p.mu.Lock()
	p.fail = false
	p.mu.Unlock()
	if _, err := m.Resend(context.Background(), "acc", annaJID.String(), sent.ID); err != nil {
		t.Fatal(err)
	}
	until(t, "s", is(domain.MessageStatusSent))
	rc := func(ty types.ReceiptType) {
		p.handleEvent(&events.Receipt{MessageSource: types.MessageSource{Chat: annaLID, Sender: annaLID}, Type: ty, MessageIDs: []string{sent.ID}, Timestamp: time.Now()})
	}
	rc(types.ReceiptTypeRead)
	rc(types.ReceiptTypeDelivered)
	if !is(domain.MessageStatusRead)() {
		t.Fatal("back")
	}
}
func TestD1Group(t *testing.T) {
	m, acc, a := linkedPhone(t)
	now := time.Now()
	for i := range 4 {
		e := event(club, benJID, false, fmt.Sprint("G", i), says("x"))
		e.Info.Timestamp = now.Add(time.Duration(i-10) * time.Minute)
		a.handleEvent(e)
	}
	a.handleEvent(event(annaJID, annaJID, false, "A", says("x")))
	a.handleEvent(&events.DeleteChat{JID: club, Timestamp: now, Action: &waSyncAction.DeleteChatAction{MessageRange: upTo(now.Add(-9 * time.Minute))}})
	a.handleEvent(&events.Receipt{MessageSource: types.MessageSource{Chat: club, Sender: meLID, IsFromMe: true, IsGroup: true}, Type: types.ReceiptTypeRead, MessageIDs: []string{"G2"}, Timestamp: now})
	if g := ids(messages(t, m, club)); len(g) != 2 || unreadOf(t, acc, club) != 1 {
		t.Fatal(g, unreadOf(t, acc, club))
	}
	l, _, _ := m.ListChats("acc", domain.ChatFilterAll, "", 9)
	if l[0].ID != annaJID.String() || l[1].LastMessage.ID != "G3" {
		t.Fatal("order")
	}
}

// everything at once: a deadlock shows as a timeout
func TestDAtOnce(t *testing.T) {
	was := waitingPause
	waitingPause = time.Millisecond
	defer func() { time.Sleep(50 * time.Millisecond); waitingPause = was }()
	m, acc, p := pretend(t)
	done := make(chan struct{})
	go func() {
		defer close(done)
		var wg sync.WaitGroup
		for w := range 6 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for i := range 40 {
					id := fmt.Sprint("W", i)
					switch w {
					case 0:
						p.handleEvent(lostOne(id))
					case 1:
						p.handleEvent(written(id, time.Now()))
					case 2:
						p.handleEvent(change(id, waE2E.ProtocolMessage_REVOKE, nil))
					case 3:
						e := event(bobL, bobL, false, fmt.Sprint("b", i), says("x"))
						if i%2 == 1 {
							e.Info.SenderAlt = bobN
						}
						p.handleEvent(e)
					case 4:
						_, _ = m.SendMessage(context.Background(), domain.SendMessageInput{AccountID: "acc", ChatID: annaJID.String(), Body: "x"})
					case 5:
						_ = m.MarkRead("acc", annaJID.String(), "")
						p.handleEvent(readSelf(id))
					}
				}
			}()
		}
		wg.Wait()
	}()
	select {
	case <-done:
	case <-time.After(40 * time.Second):
		panic("stuck")
	}
	time.Sleep(200 * time.Millisecond)
	bad := 0
	for i := range 40 {
		if g, err := acc.store.GetMessage(fmt.Sprint("W", i)); err != nil || !g.Deleted {
			bad++
		}
	}
	t.Logf("taken back but still shown: %d of 40", bad)
	if bad > 0 {
		t.Error("lost take-backs")
	}
}
func TestDCloseWithLineWaiting(t *testing.T) {
	quick(t)
	m, _, a := linkedPhone(t)
	a.handleEvent(lostOne("L"))
	_ = m.Close()
	time.Sleep(80 * time.Millisecond)
}
