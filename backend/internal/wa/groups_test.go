package wa

import (
	"context"
	"encoding/base64"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestInviteCodes(t *testing.T) {
	const code = "AbCdEfGhIjKlMnOpQrStUv"
	for _, link := range []string{"https://chat.whatsapp.com/" + code, " chat.whatsapp.com/" + code + "?mode=ac_t ", "http://www.chat.whatsapp.com/invite/" + code + "/"} {
		if got, err := inviteCode(link); err != nil || got != code {
			t.Errorf("%q: %q %v", link, got, err)
		}
	}
	for _, link := range []string{"", code, "https://chat.whatsapp.com/", "https://chat.whatsapp.com.evil.example/" + code, "https://example.com/chat.whatsapp.com/" + code, "https://chat.whatsapp.com/a b c d e f g h i"} {
		if got, err := inviteCode(link); err == nil {
			t.Errorf("%q was taken as %q", link, got)
		}
	}
}

func TestPicturesAreJPEG(t *testing.T) {
	for _, bad := range []string{"data:image/png;base64,AAAA", "data:image/jpeg;base64,!!", "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString([]byte("<svg/>")), "https://example.com/a.jpg"} {
		if _, err := jpegOf(bad); err == nil {
			t.Errorf("%q was taken", bad)
		}
	}
	if data, err := jpegOf(""); data != nil || err != nil {
		t.Errorf("empty takes it away: %v %v", data, err)
	}
}

func TestGroupTextsAreCheckedFirst(t *testing.T) {
	m, _, _ := linkedPhone(t)
	ctx := context.Background()
	text := func(s string) *string { return &s }
	for name, c := range map[string]domain.GroupChange{
		"no name":   {Title: text("  "), AddMembers: []string{annaJID.String()}},
		"too long":  {Title: text(strings.Repeat("ع", maxGroupName+1)), AddMembers: []string{annaJID.String()}},
		"nobody":    {Title: text("Club")},
		"not a man": {Title: text("Club"), AddMembers: []string{club.String()}},
	} {
		if _, err := m.CreateGroup(ctx, "acc", c); err == nil || !strings.Contains(err.Error(), string(domain.ErrCodeValidation)) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if err := m.SetProfile(ctx, "acc", domain.ProfileChange{Name: text(" ")}); err == nil {
		t.Error("an empty name was taken")
	}
	// All right, but there is no connection
	if _, err := m.CreateGroup(ctx, "acc", domain.GroupChange{Title: text("Club"), AddMembers: []string{annaJID.String()}}); err == nil {
		t.Error("made without a connection")
	}
}

func TestGroupRulesAndWhoWasNotAdded(t *testing.T) {
	m, _, a := linkedPhone(t)
	g := &types.GroupInfo{JID: club, GroupName: types.GroupName{Name: "Club"}, GroupLocked: types.GroupLocked{IsLocked: true},
		MemberAddMode: types.GroupMemberAddModeAdmin, Participants: []types.GroupParticipant{{JID: meJID, PhoneNumber: meJID}}}
	a.callbacks.OnGroups([]domain.ChatDetails{a.group(context.Background(), g)}, false)
	d, err := m.GetChat("acc", club.String())
	if err != nil || d.Rules == nil || *d.Rules != (domain.GroupRules{AdminsEdit: true, AdminsAdd: true}) || d.AdminsOnly {
		t.Fatalf("rules: %+v %v", d.Rules, err)
	}
	missed := a.notIn(context.Background(), []types.GroupParticipant{{JID: annaJID, Error: 403}, {JID: benJID, Error: 409}, {JID: meJID}})
	if len(missed) != 1 {
		t.Fatalf("not added: %v", missed)
	}
	if err := told(whatsmeow.ErrInviteLinkRevoked); !strings.Contains(err.Error(), "reset") {
		t.Fatal(err)
	}
}
