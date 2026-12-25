package wa

import (
	"context"
	"testing"

	"go.mau.fi/whatsmeow/types"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestTheChatWithYourself(t *testing.T) {
	m, acc, _ := linkedPhone(t)
	if err := acc.store.AddChat(domain.ChatSummary{ID: "15550000001@s.whatsapp.net", Title: "Notes to yourself", IsSelfChat: true}, true); err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]string{"Karim": "Karim (You)", "Karim Adel": "Karim Adel (You)"} {
		m.CallbacksFor(acc.summary.ID).OnMe(name)
		c, err := acc.store.GetChat("15550000001@s.whatsapp.net")
		if err != nil || c.Title != want || c.AvatarURL != acc.snapshot().AvatarURL {
			t.Errorf("%q %q %v, want %q", c.Title, c.AvatarURL, err, want)
		}
	}
	if _, err := acc.store.NameSelf(" ", ""); err != nil {
		t.Fatal(err)
	}
	if c, _ := acc.store.GetChat("15550000001@s.whatsapp.net"); c.Title != "You" {
		t.Error(c.Title)
	}
}

// Only the address makes it official, whatever somebody calls themselves.
func TestWhatsAppsOwnChat(t *testing.T) {
	_, acc, a := linkedPhone(t)
	somebody := "15550000007@s.whatsapp.net"
	for want, c := range map[string]domain.ChatSummary{"WhatsApp": a.Chat(context.Background(), domain.OfficialID, ""), "~WhatsApp": a.Chat(context.Background(), somebody, "WhatsApp")} {
		if c.Title != want {
			t.Error(c.Title)
		}
		if err := acc.store.AddChat(c, true); err != nil {
			t.Fatal(err)
		}
	}
	for id, want := range map[string]bool{domain.OfficialID: true, somebody: false} {
		if c, err := acc.store.GetChat(id); err != nil || c.IsOfficial != want {
			t.Error(id, c.IsOfficial, err)
		}
	}
	if phoneOf(types.PSAJID) != "" || phoneOf(types.MetaAIJID) != "" || phoneOf(types.NewJID("15550000007", types.DefaultUserServer)) != "+15550000007" {
		t.Error("numbers")
	}
	if n := a.Chat(context.Background(), types.MetaAIJID.String(), "").Title; n != "Meta AI" {
		t.Error(n)
	}
}
