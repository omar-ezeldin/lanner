package wa

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func TestFavoritesGoToThePhoneAndComeBackOnce(t *testing.T) {
	m, acc, a := linkedPhone(t)
	sum := bytes.Repeat([]byte{5}, 32)
	raw, _ := proto.Marshal(&waE2E.Message{StickerMessage: &waE2E.StickerMessage{DirectPath: proto.String("/old"), Width: proto.Uint32(512), Height: proto.Uint32(512),
		Audio: &waE2E.StickerMessage_AudioMessage{AudioMessage: &waE2E.AudioMessage{DirectPath: proto.String("/s"), FileEncSHA256: sum, MediaKey: sum, Mimetype: proto.String("audio/ogg")}}}})
	saved := keptSticker{Raw: raw, SHA: hex.EncodeToString(sum), Favorite: time.Now()}
	acc.keep(map[string]func(*keptSticker){"first": func(k *keptSticker) { *k = saved }})

	action := stickerAction(whatsmeow.UploadResponse{URL: "https://x/new", DirectPath: "/new", MediaKey: sum, FileEncSHA256: bytes.Repeat([]byte{6}, 32), FileSHA256: sum, FileLength: 9}, saved)
	p := favoritePatch(sum, action)
	one := p.Mutations[0]
	if p.Type != appstate.WAPatchRegularLow || one.Version != 7 || one.Index[0] != "favoriteSticker" || one.Index[1] != base64.StdEncoding.EncodeToString(sum) {
		t.Fatalf("%+v", p)
	}
	if !action.GetIsFavorite() || action.GetWidth() != 512 || action.GetAudio().GetDirectPath() != "/s" || action.GetMimetype() != "image/webp" {
		t.Fatalf("%v", action)
	}

	// WhatsApp tells every change back, also the own ones: under the sum of the new file, but it is the same sticker
	tell := func(action *waSyncAction.StickerAction) {
		a.handleEvent(&events.AppState{Index: one.Index, SyncActionValue: &waSyncAction.SyncActionValue{Timestamp: proto.Int64(time.Now().UnixMilli()), StickerAction: action}})
	}
	tell(action)
	list, err := m.Stickers("acc")
	if err != nil || len(list) != 1 || list[0].ID != "first" || !list[0].Favorite || list[0].SoundURL == "" {
		t.Fatalf("%+v %v", list, err)
	}
	// Taken out on the phone: that may come without the file
	tell(&waSyncAction.StickerAction{IsFavorite: proto.Bool(false)})
	if list, _ := m.Stickers("acc"); len(list) != 0 {
		t.Fatalf("%+v", list)
	}
	tell(&waSyncAction.StickerAction{IsFavorite: proto.Bool(false)}) // one that isn't known
	if list, _ := m.Stickers("acc"); len(list) != 0 {
		t.Fatalf("%+v", list)
	}
}
