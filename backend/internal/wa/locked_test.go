package wa

import (
	"context"
	"testing"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/util/gcmutil"
	"go.mau.fi/whatsmeow/util/hkdfutil"
	"google.golang.org/protobuf/proto"
)

// Newer phones lock a change with the key that came with the message itself.
func TestLockedChanges(t *testing.T) {
	m, _, a := linkedPhone(t)
	ctx, key := context.Background(), make([]byte, 32)
	locked := func(by types.JID, id, target string, with []byte, msg *waE2E.Message) {
		t.Helper()
		plain, err := proto.Marshal(msg)
		if err != nil {
			t.Fatal(err)
		}
		who, iv := by.ToNonAD().String(), make([]byte, 12)
		secret := hkdfutil.SHA256(with, nil, []byte(target+who+who+"Message Edit"), 32)
		enc, err := gcmutil.Encrypt(secret, iv, plain, nil)
		if err != nil {
			t.Fatal(err)
		}
		a.handleEvent(event(club, by, by == meLID, id, &waE2E.Message{SecretEncryptedMessage: &waE2E.SecretEncryptedMessage{
			TargetMessageKey: &waCommon.MessageKey{RemoteJID: proto.String(club.String()), FromMe: proto.Bool(true), ID: &target},
			EncPayload:       enc, EncIV: iv, SecretEncType: waE2E.SecretEncryptedMessage_MESSAGE_EDIT.Enum()}}))
	}
	for id, by := range map[string]types.JID{"M1": meLID, "M2": annaLID} {
		a.handleEvent(event(club, by, by == meLID, id, says("before")))
		if err := a.cli.Store.MsgSecrets.PutMessageSecret(ctx, club, by, id, key); err != nil {
			t.Fatal(err)
		}
	}
	body := func(id string) string {
		for _, r := range messages(t, m, club) {
			if r.ID == id {
				if (r.EditedAt != "") != (r.Body != "before") {
					t.Fatalf("not marked as edited: %+v", r)
				}
				return r.Body
			}
		}
		return ""
	}
	locked(annaLID, "E0", "M1", key, says("not hers"))
	locked(meLID, "E1", "M1", make([]byte, 31), says("wrong key"))
	if got := body("M1"); got != "before" {
		t.Fatalf("changed by what can't be opened: %q", got)
	}
	locked(meLID, "E2", "M1", key, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("M1")}, EditedMessage: says("from my phone")}})
	locked(annaLID, "E3", "M2", key, says("from hers"))
	if one, two := body("M1"), body("M2"); one != "from my phone" || two != "from hers" {
		t.Fatalf("not changed: %q, %q", one, two)
	}
	if got := messages(t, m, club); len(got) != 2 {
		t.Fatalf("a change became a message: %d", len(got))
	}
}
