package wa

import (
	"bytes"
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func TestLostStickersAreAskedForTogether(t *testing.T) {
	var l lostStickers
	now, one, two := time.Now(), bytes.Repeat([]byte{1}, 32), bytes.Repeat([]byte{2}, 32)
	s, first := l.want(one, now)
	if _, second := l.want(two, now); !first || second {
		t.Fatal("only the first sends")
	}
	if same, again := l.want(one, now.Add(time.Minute)); again || same != s {
		t.Fatal("asked twice")
	}
	keys := l.take()
	ask := askForStickers(keys).GetProtocolMessage().GetPeerDataOperationRequestMessage()
	if len(keys) != 2 || len(ask.GetRequestStickerReupload()) != 2 || ask.GetPeerDataOperationRequestType() != waE2E.PeerDataOperationRequestType_UPLOAD_STICKER || len(l.take()) != 0 {
		t.Fatalf("%v", ask)
	}

	a := &WhatsmeowAdapter{lost: lostStickers{all: l.all}}
	answer := func(device uint16, mine bool, sums ...[]byte) *events.Message {
		m := &waE2E.PeerDataOperationRequestResponseMessage{PeerDataOperationRequestType: waE2E.PeerDataOperationRequestType_UPLOAD_STICKER.Enum()}
		for _, sum := range sums {
			m.PeerDataOperationResult = append(m.PeerDataOperationResult, &waE2E.PeerDataOperationRequestResponseMessage_PeerDataOperationResult{
				StickerMessage: &waE2E.StickerMessage{FileSHA256: sum, DirectPath: proto.String("/new")}})
		}
		e := &events.Message{Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{PeerDataOperationRequestResponseMessage: m}}}
		e.Info.IsFromMe, e.Info.Sender = mine, types.JID{User: "1", Server: types.DefaultUserServer, Device: device}
		return e
	}
	for _, wrong := range []*events.Message{answer(0, false, one), answer(3, true, one), answer(0, true, bytes.Repeat([]byte{9}, 32))} {
		if !a.stickersAgain(wrong) || s.again != nil {
			t.Fatal("took an answer that isn't the phone's")
		}
	}
	a.handleMessage(context.Background(), answer(0, true, one, one)) // the second changes nothing
	select {
	case <-s.done:
	default:
		t.Fatal("not told")
	}
	old, _ := proto.Marshal(&waE2E.Message{StickerMessage: &waE2E.StickerMessage{DirectPath: proto.String("/old"), Audio: &waE2E.StickerMessage_AudioMessage{AudioMessage: &waE2E.AudioMessage{DirectPath: proto.String("/s")}}}})
	raw, err := refreshed(old, s.again)
	var m waE2E.Message
	if err != nil || proto.Unmarshal(raw, &m) != nil || m.GetStickerMessage().GetDirectPath() != "/new" || m.GetStickerMessage().GetAudioMessage().GetDirectPath() != "/s" {
		t.Fatalf("%v %v", &m, err)
	}
	if _, again := l.want(one, now.Add(lostPause+time.Second)); !again {
		t.Fatal("may be asked for again later")
	}
}
