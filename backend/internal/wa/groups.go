package wa

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"strings"
	"time"
	"unicode/utf8"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// Making, changing and joining groups, and the own profile. Others see all of it, so a build that
// only writes to yourself refuses every one of these.

const (
	maxGroupName   = 100
	maxDescription = 2048
	maxOwnName     = 25
	maxAbout       = 139
	maxPicture     = 1 << 20
)

func refuse(message string) error {
	return domain.NewTransportError(domain.ErrCodeValidation, message, false)
}

// shows says whether something others can see may be changed.
func (a *WhatsmeowAdapter) shows() error {
	if !a.IsConnected() {
		return errOffline
	}
	if a.options.SelfOnly {
		return errSelfOnly
	}
	return nil
}

// told turns WhatsApp's answer into a sentence for the person.
func told(err error) error {
	var known *domain.TransportError
	switch {
	case err == nil || errors.As(err, &known):
		return err
	case errors.Is(err, whatsmeow.ErrInviteLinkRevoked):
		return refuse("This link was reset. Ask for a new one.")
	case errors.Is(err, whatsmeow.ErrInviteLinkInvalid):
		return refuse("This isn’t a link to a group.")
	case errors.Is(err, whatsmeow.ErrInvalidImageFormat):
		return refuse("WhatsApp didn’t take this picture. Try another one.")
	case errors.Is(err, whatsmeow.ErrNotInGroup), errors.Is(err, whatsmeow.ErrIQForbidden), errors.Is(err, whatsmeow.ErrIQNotAuthorized):
		return refuse("Only an admin can do this.")
	case errors.Is(err, whatsmeow.ErrIQNotAcceptable):
		return refuse("WhatsApp didn’t accept this. Try something shorter.")
	case errors.Is(err, whatsmeow.ErrIQRateOverLimit):
		return refuse("That was too often. Try again in a while.")
	}
	return domain.NewTransportError(domain.ErrCodeInternal, "WhatsApp didn’t answer. Try again.", true)
}

// jpegOf reads the picture the window hands over: a small JPEG as a data address. Empty takes it away.
func jpegOf(address string) ([]byte, error) {
	if address == "" {
		return nil, nil
	}
	const start = "data:image/jpeg;base64,"
	raw, ok := strings.CutPrefix(address, start)
	if !ok || len(raw) > maxPicture*4/3 {
		return nil, refuse("This picture can’t be used.")
	}
	data, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, refuse("This picture can’t be used.")
	}
	if _, kind, err := image.DecodeConfig(bytes.NewReader(data)); err != nil || kind != "jpeg" {
		return nil, refuse("This picture can’t be used.")
	}
	return data, nil
}

// fits checks a text before it goes out; what is too long is never cut without a word.
func fits(what, text string, most int) error {
	if utf8.RuneCountInString(text) > most {
		return refuse(what + " is too long.")
	}
	return nil
}

func people(ids []string) ([]types.JID, error) {
	out := make([]types.JID, 0, len(ids))
	for _, id := range ids {
		jid, err := parseNonADJID(id)
		if err != nil || (jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer) {
			return nil, refuse("Somebody chosen can’t be added.")
		}
		out = append(out, jid)
	}
	return out, nil
}

// notIn names those WhatsApp didn't add: their privacy only lets some people do that.
func (a *WhatsmeowAdapter) notIn(ctx context.Context, answer []types.GroupParticipant) (names []string) {
	for _, p := range answer {
		if p.Error != 0 && p.Error != 409 { // 409: they are in already
			names = append(names, a.name(ctx, a.known(ctx, p.JID, p.PhoneNumber), ""))
		}
	}
	return names
}

// NewGroup makes a group and says who couldn't be added.
func (a *WhatsmeowAdapter) NewGroup(ctx context.Context, title string, members []string) (domain.ChatDetails, []string, error) {
	if err := a.shows(); err != nil {
		return domain.ChatDetails{}, nil, err
	}
	who, err := people(members)
	if err != nil {
		return domain.ChatDetails{}, nil, err
	}
	info, err := a.cli.CreateGroup(ctx, whatsmeow.ReqCreateGroup{Name: title, Participants: who})
	if err != nil {
		return domain.ChatDetails{}, nil, told(err)
	}
	missed := a.notIn(ctx, info.Participants)
	in := info.Participants[:0]
	for _, p := range info.Participants {
		if p.Error == 0 {
			in = append(in, p)
		}
	}
	info.Participants = in
	return a.group(ctx, info), missed, nil
}

// ChangeGroup changes one thing after the other and stops at the first that is refused.
func (a *WhatsmeowAdapter) ChangeGroup(ctx context.Context, id string, c domain.GroupChange) ([]string, error) {
	jid, err := parseNonADJID(id)
	if err != nil || jid.Server != types.GroupServer {
		return nil, refuse("This isn’t a group.")
	}
	if err := a.shows(); err != nil {
		return nil, err
	}
	if c.Title != nil {
		if err := a.cli.SetGroupName(ctx, jid, *c.Title); err != nil {
			return nil, told(err)
		}
	}
	if c.Description != nil {
		if err := a.cli.SetGroupTopic(ctx, jid, "", "", *c.Description); err != nil {
			return nil, told(err)
		}
	}
	if c.Picture != nil {
		data, err := jpegOf(*c.Picture)
		if err != nil {
			return nil, err
		}
		if _, err := a.cli.SetGroupPhoto(ctx, jid, data); err != nil {
			return nil, told(err)
		}
	}
	if c.AdminsWrite != nil {
		if err := a.cli.SetGroupAnnounce(ctx, jid, *c.AdminsWrite); err != nil {
			return nil, told(err)
		}
	}
	if c.AdminsEdit != nil {
		if err := a.cli.SetGroupLocked(ctx, jid, *c.AdminsEdit); err != nil {
			return nil, told(err)
		}
	}
	if c.AdminsAdd != nil {
		mode := types.GroupMemberAddModeAllMember
		if *c.AdminsAdd {
			mode = types.GroupMemberAddModeAdmin
		}
		if err := a.cli.SetGroupMemberAddMode(ctx, jid, mode); err != nil {
			return nil, told(err)
		}
	}
	if len(c.AddMembers) == 0 {
		return nil, nil
	}
	who, err := people(c.AddMembers)
	if err != nil {
		return nil, err
	}
	answer, err := a.cli.UpdateGroupParticipants(ctx, jid, who, whatsmeow.ParticipantChangeAdd)
	if err != nil {
		return nil, told(err)
	}
	return a.notIn(ctx, answer), nil
}

// GroupLink gives the link that lets anybody join; reset makes the old one worthless.
func (a *WhatsmeowAdapter) GroupLink(ctx context.Context, id string, reset bool) (string, error) {
	jid, err := parseNonADJID(id)
	if err != nil || jid.Server != types.GroupServer {
		return "", refuse("This isn’t a group.")
	}
	if !a.IsConnected() {
		return "", errOffline
	}
	if reset {
		if err := a.shows(); err != nil {
			return "", err
		}
	}
	link, err := a.cli.GetGroupInviteLink(ctx, jid, reset)
	return link, told(err)
}

// inviteCode takes the code out of a link, however it was pasted.
func inviteCode(link string) (string, error) {
	link = strings.TrimSpace(link)
	for _, start := range []string{"https://", "http://", "www."} {
		link = strings.TrimPrefix(link, start)
	}
	code, ok := strings.CutPrefix(link, "chat.whatsapp.com/")
	code = strings.TrimPrefix(code, "invite/")
	if at := strings.IndexAny(code, "/?#"); at >= 0 {
		code = code[:at]
	}
	if !ok || len(code) < 10 || len(code) > 64 || strings.Trim(code, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_") != "" {
		return "", refuse("This isn’t a link to a group.")
	}
	return code, nil
}

// Invite tells about the group behind a link. Nobody there notices.
func (a *WhatsmeowAdapter) Invite(ctx context.Context, link string) (domain.GroupInvite, error) {
	code, err := inviteCode(link)
	if err != nil {
		return domain.GroupInvite{}, err
	}
	if !a.IsConnected() {
		return domain.GroupInvite{}, errOffline
	}
	g, err := a.cli.GetGroupInfoFromLink(ctx, code)
	if err != nil {
		return domain.GroupInvite{}, told(err)
	}
	in := domain.GroupInvite{ID: g.JID.String(), Title: g.Name, Description: g.Topic,
		MemberCount: max(g.ParticipantCount, len(g.Participants)), IsCommunity: g.IsParent, NeedsApproval: g.IsJoinApprovalRequired}
	info, err := a.cli.GetProfilePictureInfo(ctx, g.JID, &whatsmeow.GetProfilePictureParams{Preview: true, IsCommunity: g.IsParent, InviteCode: code})
	if err == nil && info != nil {
		if data, err := loadPicture(ctx, info.URL); err == nil {
			in.AvatarURL = "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(data)
		}
	}
	return in, nil
}

// Join goes into the group behind a link. The answer is its id; in is false while an admin has to agree.
func (a *WhatsmeowAdapter) Join(ctx context.Context, link string) (chat domain.ChatDetails, in bool, err error) {
	code, err := inviteCode(link)
	if err != nil {
		return chat, false, err
	}
	if err := a.shows(); err != nil {
		return chat, false, err
	}
	jid, err := a.cli.JoinGroupWithLink(ctx, code)
	if err != nil {
		return chat, false, told(err)
	}
	chat, err = a.Group(ctx, jid.String())
	if errors.Is(err, whatsmeow.ErrNotInGroup) {
		return domain.ChatDetails{}, false, nil
	}
	if err != nil {
		// In, only its details are still missing: the news about joining brings them
		return domain.ChatDetails{ChatSummary: a.chatWith(ctx, jid, "")}, true, nil
	}
	return chat, true, nil
}

// notSaved says which part of a profile didn't go through, and why as far as WhatsApp says it: name, About and
// picture are three questions, and the ones before it are saved.
func notSaved(part, before string, err error) error {
	out := told(err)
	var known *domain.TransportError
	if !errors.As(out, &known) || known.Code != domain.ErrCodeInternal {
		return out
	}
	why := ""
	var graph types.GraphQLErrors
	var iq *whatsmeow.IQError
	switch {
	case errors.As(err, &graph) && len(graph) > 0:
		why = fmt.Sprintf(" (WhatsApp said no: %d)", graph[0].Extensions.ErrorCode)
	case errors.As(err, &iq):
		why = fmt.Sprintf(" (WhatsApp said no: %d)", iq.Code)
	case errors.Is(err, whatsmeow.ErrIQTimedOut), errors.Is(err, context.DeadlineExceeded):
		why = " (no answer in time)"
	case errors.Is(err, whatsmeow.ErrAppStateUpdate):
		why = " (your phone has a newer version of it)"
	}
	return domain.NewTransportError(domain.ErrCodeInternal, before+"Your "+part+" wasn’t saved. Try again."+why, true)
}

// setAbout changes the words about you. WhatsApp has a new way to say it and an old one, and either may be taken without
// anything happening: so both are used, and then it is asked what others see now.
func (a *WhatsmeowAdapter) setAbout(ctx context.Context, text string) error {
	err := a.cli.SetStatusMessage(ctx, types.SetStatusInput{Text: &text})
	if err != nil && !a.IsConnected() {
		return err
	}
	_, old := a.cli.DangerousInternals().SendIQ(ctx, whatsmeow.DangerousInfoQuery{Namespace: "status", Type: whatsmeow.DangerousInfoQueryType("set"), To: types.ServerJID,
		Content: []waBinary.Node{{Tag: "status", Content: []byte(text)}}})
	if err != nil && old != nil {
		return err
	}
	if a.cli.Store.ID == nil {
		return nil
	}
	me := a.cli.Store.ID.ToNonAD()
	for try := range 3 {
		info, err := a.cli.GetUserInfo(ctx, []types.JID{me})
		if err != nil {
			return nil // it was taken; only the check isn't possible
		}
		// Nothing at all says nothing: WhatsApp may have left it out
		if now := strings.TrimSpace(info[me].Status); now == strings.TrimSpace(text) || now == "" {
			return nil
		}
		time.Sleep(time.Duration(try+1) * 700 * time.Millisecond)
	}
	return domain.NewTransportError(domain.ErrCodeInternal, "WhatsApp took your new About but still shows the old one. Look at it on your phone in a minute.", true)
}

// SetProfile changes what others see of you.
func (a *WhatsmeowAdapter) SetProfile(ctx context.Context, c domain.ProfileChange) error {
	if err := a.shows(); err != nil {
		return err
	}
	saved := ""
	if c.Name != nil {
		if err := a.cli.SendAppState(ctx, appstate.BuildSettingPushName(*c.Name)); err != nil {
			return notSaved("name", "", err)
		}
		a.cli.Store.PushName = *c.Name
		_ = a.cli.Store.Save(ctx)
		a.ShowOnline(ctx) // others get the name with it
		if a.callbacks.OnMe != nil {
			a.callbacks.OnMe(*c.Name)
		}
		saved = "Your name is saved. "
	}
	if c.About != nil {
		if err := a.setAbout(ctx, *c.About); err != nil {
			var known *domain.TransportError
			if errors.As(err, &known) {
				return err
			}
			return notSaved("About", saved, err)
		}
	}
	if c.Picture != nil {
		data, err := jpegOf(*c.Picture)
		if err != nil {
			return err
		}
		// Without an address it is the own one
		if _, err := a.cli.SetGroupPhoto(ctx, types.EmptyJID, data); err != nil {
			return notSaved("picture", saved, err)
		}
	}
	return nil
}

// --- The manager's side ---

func (m *Manager) putGroup(acc *managedAccount, d domain.ChatDetails) (*domain.ChatDetails, error) {
	if err := acc.store.PutGroups([]domain.ChatDetails{d}); err != nil {
		return nil, mapStoreErr(err)
	}
	acc.place(d.ID)
	m.emitChat(acc, d.ID)
	chat, err := m.GetChat(acc.snapshot().ID, d.ID)
	return &chat, err
}

// checkGroup makes the texts of a change tidy, and says what is wrong with them before anything is sent.
func checkGroup(c *domain.GroupChange) error {
	if c.Title != nil {
		*c.Title = strings.TrimSpace(*c.Title)
		if *c.Title == "" {
			return refuse("A group needs a name.")
		}
		if err := fits("This name", *c.Title, maxGroupName); err != nil {
			return err
		}
	}
	if c.Description != nil {
		*c.Description = strings.TrimSpace(*c.Description)
		if err := fits("This description", *c.Description, maxDescription); err != nil {
			return err
		}
	}
	if c.Picture != nil {
		if _, err := jpegOf(*c.Picture); err != nil {
			return err
		}
	}
	_, err := people(c.AddMembers)
	return err
}

// CreateGroup makes a group. When only its picture or description fails, the group is there and says so.
func (m *Manager) CreateGroup(ctx context.Context, accountID string, c domain.GroupChange) (domain.GroupResult, error) {
	if c.Title == nil {
		c.Title = new(string)
	}
	if err := checkGroup(&c); err != nil {
		return domain.GroupResult{}, err
	}
	if len(c.AddMembers) == 0 {
		return domain.GroupResult{}, refuse("Choose somebody for the group.")
	}
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.GroupResult{}, err
	}
	d, missed, err := phone.NewGroup(ctx, *c.Title, c.AddMembers)
	if err != nil {
		return domain.GroupResult{}, err
	}
	out := domain.GroupResult{NotAdded: missed}
	c.Title, c.AddMembers = nil, nil
	if c.Description != nil && *c.Description != "" || c.Picture != nil && *c.Picture != "" {
		if _, err := phone.ChangeGroup(ctx, d.ID, c); err != nil {
			out.Unfinished = true
		} else if c.Description != nil {
			d.Description = *c.Description
		}
	}
	out.Chat, err = m.putGroup(acc, d)
	return out, err
}

// ChangeGroup changes a group's name, picture, rules or members.
func (m *Manager) ChangeGroup(ctx context.Context, accountID, chatID string, c domain.GroupChange) (domain.GroupResult, error) {
	if err := checkGroup(&c); err != nil {
		return domain.GroupResult{}, err
	}
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.GroupResult{}, err
	}
	missed, err := phone.ChangeGroup(ctx, chatID, c)
	// Something may have changed before something else was refused
	if d, err := phone.Group(ctx, chatID); err == nil {
		_ = acc.store.PutGroups([]domain.ChatDetails{d})
	}
	if c.Picture != nil && err == nil {
		m.CallbacksFor(accountID).OnPicture(chatID)
	}
	m.emitChat(acc, chatID)
	if err != nil {
		return domain.GroupResult{}, err
	}
	chat, err := m.GetChat(accountID, chatID)
	return domain.GroupResult{Chat: &chat, NotAdded: missed}, err
}

// GroupLink gives a group's invite link.
func (m *Manager) GroupLink(ctx context.Context, accountID, chatID string, reset bool) (string, error) {
	_, phone, err := m.withPhone(accountID)
	if err != nil {
		return "", err
	}
	return phone.GroupLink(ctx, chatID, reset)
}

// Invite tells about the group behind a link, and whether you are in it.
func (m *Manager) Invite(ctx context.Context, accountID, link string) (domain.GroupInvite, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.GroupInvite{}, err
	}
	in, err := phone.Invite(ctx, link)
	if err != nil {
		return in, err
	}
	if d, err := acc.store.GetChat(in.ID); err == nil && !d.HasLeft && len(d.Participants) > 0 {
		in.IsIn = true
	}
	return in, nil
}

// JoinGroup goes into the group behind a link. No chat in the answer: an admin has to agree first.
func (m *Manager) JoinGroup(ctx context.Context, accountID, link string) (domain.GroupResult, error) {
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return domain.GroupResult{}, err
	}
	d, in, err := phone.Join(ctx, link)
	if err != nil || !in {
		return domain.GroupResult{}, err
	}
	chat, err := m.putGroup(acc, d)
	return domain.GroupResult{Chat: chat}, err
}

// SetProfile changes the own name, the words about you, or the picture.
func (m *Manager) SetProfile(ctx context.Context, accountID string, c domain.ProfileChange) error {
	if c.Name != nil {
		*c.Name = strings.TrimSpace(*c.Name)
		if *c.Name == "" {
			return refuse("Write a name.")
		}
		if err := fits("This name", *c.Name, maxOwnName); err != nil {
			return err
		}
	}
	if c.About != nil {
		*c.About = strings.TrimSpace(*c.About)
		if err := fits("This", *c.About, maxAbout); err != nil {
			return err
		}
	}
	if c.Picture != nil {
		if _, err := jpegOf(*c.Picture); err != nil {
			return err
		}
	}
	acc, phone, err := m.withPhone(accountID)
	if err != nil {
		return err
	}
	if err := phone.SetProfile(ctx, c); err != nil {
		return err
	}
	if c.Picture != nil {
		m.CallbacksFor(accountID).OnPicture(acc.ownID())
	}
	return nil
}
