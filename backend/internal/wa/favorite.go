package wa

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"google.golang.org/protobuf/proto"
)

// favoritePatch is how WhatsApp's own web app says it: by the sum of the picture, in this part of the settings.
func favoritePatch(sum []byte, action *waSyncAction.StickerAction) appstate.PatchInfo {
	return appstate.PatchInfo{Type: appstate.WAPatchRegularLow, Mutations: []appstate.MutationInfo{{
		Index:   []string{appstate.IndexFavoriteSticker, base64.StdEncoding.EncodeToString(sum)},
		Version: 7,
		Value:   &waSyncAction.SyncActionValue{StickerAction: action},
	}}}
}

// stickerAction describes a favorite so that the phone can load it. Raw is the message it came with: its sound stays.
func stickerAction(up whatsmeow.UploadResponse, k keptSticker) *waSyncAction.StickerAction {
	action := &waSyncAction.StickerAction{
		URL: &up.URL, DirectPath: &up.DirectPath, MediaKey: up.MediaKey, FileEncSHA256: up.FileEncSHA256, FileLength: &up.FileLength,
		Mimetype: proto.String("image/webp"), IsFavorite: proto.Bool(true),
	}
	var msg waE2E.Message
	_ = proto.Unmarshal(k.Raw, &msg)
	s := msg.GetStickerMessage()
	if w, h := max(uint32(k.Width), s.GetWidth()), max(uint32(k.Height), s.GetHeight()); w > 0 && h > 0 {
		action.Width, action.Height = &w, &h
	}
	if sound := s.GetAudioMessage(); audible(sound) {
		action.Audio = &waSyncAction.StickerAudio{URL: sound.URL, Mimetype: sound.Mimetype, FileSHA256: sound.FileSHA256, FileLength: sound.FileLength,
			Seconds: sound.Seconds, MediaKey: sound.MediaKey, FileEncSHA256: sound.FileEncSHA256, DirectPath: sound.DirectPath,
			MediaKeyTimestamp: sound.MediaKeyTimestamp, Waveform: sound.Waveform}
	}
	return action
}

// FavoriteSticker changes the phone's favorites. The picture goes up again: the place it came from may be gone soon.
// Without a picture it is taken out.
func (a *WhatsmeowAdapter) FavoriteSticker(ctx context.Context, k keptSticker, picture []byte) error {
	if a.options.SelfOnly {
		return errOffline // tests change nothing on a phone
	}
	if !a.IsConnected() {
		return errOffline
	}
	if picture == nil {
		sum, err := hex.DecodeString(k.SHA)
		if err != nil || len(sum) != 32 {
			return errors.New("not known by its sum")
		}
		return a.cli.SendAppState(ctx, favoritePatch(sum, &waSyncAction.StickerAction{IsFavorite: proto.Bool(false)}))
	}
	up, err := a.cli.Upload(ctx, picture, whatsmeow.MediaImage)
	if err != nil {
		return err
	}
	return a.cli.SendAppState(ctx, favoritePatch(up.FileSHA256, stickerAction(up, k)))
}
