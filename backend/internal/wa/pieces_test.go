package wa

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func TestHistoryWaitsForRoom(t *testing.T) {
	m, acc, a := linkedPhone(t)
	free := hold(t, pathOf(t, a, "messages.db"))
	a.handleEvent(&events.HistorySync{Data: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_RECENT.Enum(), Progress: proto.Uint32(100),
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(annaJID.String()), UnreadCount: proto.Uint32(1), Messages: []*waHistorySync.HistorySyncMsg{{Message: &waWeb.WebMessageInfo{
			Key: &waCommon.MessageKey{ID: proto.String("O"), RemoteJID: proto.String(annaJID.String())}, Message: says("old"), MessageTimestamp: proto.Uint64(uint64(time.Now().Unix()))}}}}}}})
	if !acc.snapshot().HeldBack {
		t.Error("nobody says so")
	}
	free()
	m.historyAgain(acc)
	if g := messages(t, m, annaJID); len(g) != 1 || g[0].Body != "old" || unreadOf(t, acc, annaJID) != 1 {
		t.Fatalf("lost: %+v", g)
	}
	if acc.snapshot().HeldBack {
		t.Error("still says so")
	}
}
