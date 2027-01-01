package wa

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	libstore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// WhatsApp knows a person by two addresses: the phone number, and a hidden one ("LID").
// In Lanner everybody is the number, and the hidden address only while no number is known.

func (a *WhatsmeowAdapter) isMe(jid types.JID) bool {
	if a.cli.Store.ID == nil || jid.User == "" {
		return false
	}
	return jid.User == a.cli.Store.ID.User && jid.Server == types.DefaultUserServer ||
		jid.User == a.cli.Store.LID.User && jid.Server == types.HiddenUserServer
}

// known gives the address that Lanner uses for a chat or a person.
func (a *WhatsmeowAdapter) known(ctx context.Context, jid, other types.JID) types.JID {
	jid = jid.ToNonAD()
	if jid.Server != types.HiddenUserServer {
		return jid
	}
	if other.Server == types.DefaultUserServer && other.User != "" {
		return other.ToNonAD()
	}
	if a.isMe(jid) {
		return a.cli.Store.ID.ToNonAD()
	}
	if pn, err := a.cli.Store.LIDs.GetPNForLID(ctx, jid); err == nil && !pn.IsEmpty() {
		return pn.ToNonAD()
	}
	return jid
}

func (a *WhatsmeowAdapter) personID(ctx context.Context, jid, other types.JID) string {
	if a.isMe(jid) || a.isMe(other) {
		return "me"
	}
	return a.known(ctx, jid, other).String()
}

// fixedNames are WhatsApp's own addresses. They look like numbers and aren't.
var fixedNames = map[types.JID]string{
	types.PSAJID:       "WhatsApp",
	types.MetaAIJID:    "Meta AI",
	types.NewMetaAIJID: "Meta AI",
}

func phoneOf(jid types.JID) string {
	if fixedNames[jid] == "" && jid.Server == types.DefaultUserServer {
		return "+" + jid.User
	}
	return ""
}

// chosen marks a name that somebody gave themselves, as WhatsApp does: anybody can call themselves anything.
func chosen(name string) string {
	name = strings.TrimSpace(name)
	if name == "" || strings.HasPrefix(name, "~") || strings.HasPrefix(name, "+") {
		return name // nothing, marked already, or a number
	}
	return "~" + name
}

// name is what to call somebody: as saved on the phone, else as they call themselves (with a ~), else the number.
func (a *WhatsmeowAdapter) name(ctx context.Context, jid types.JID, push string) string {
	if n := fixedNames[jid]; n != "" {
		return n
	}
	look := []types.JID{jid}
	if jid.Server == types.DefaultUserServer {
		if lid, err := a.cli.Store.LIDs.GetLIDForPN(ctx, jid); err == nil && !lid.IsEmpty() {
			look = append(look, lid)
		}
	}
	own, hidden := "", ""
	for _, j := range look {
		c, err := a.cli.Store.Contacts.GetContact(ctx, j)
		if err != nil {
			continue
		}
		if c.FullName != "" {
			return c.FullName
		}
		if c.FirstName != "" {
			return c.FirstName
		}
		for _, n := range []string{c.BusinessName, c.PushName} {
			if own == "" {
				own = n
			}
		}
		hidden = c.RedactedPhone
	}
	if !a.isMe(jid) {
		own, push = chosen(own), chosen(push)
	}
	for _, n := range []string{own, push, a.usernames.of(look), phoneOf(jid), hidden} {
		if strings.TrimSpace(n) != "" {
			return n
		}
	}
	return nobody
}

// Name is the same for an address Lanner uses.
func (a *WhatsmeowAdapter) Name(ctx context.Context, id string) string {
	jid, err := parseNonADJID(id)
	if err != nil {
		return ""
	}
	return a.name(ctx, jid, "")
}

func (a *WhatsmeowAdapter) avatar(jid types.JID) string {
	return "/api/avatar?accountId=" + url.QueryEscape(a.accountID) + "&id=" + url.QueryEscape(jid.String())
}

// chatWith describes a chat with one person, as an empty one.
func (a *WhatsmeowAdapter) chatWith(ctx context.Context, jid types.JID, push string) domain.ChatSummary {
	c := domain.ChatSummary{ID: jid.String(), AccountID: a.accountID, AvatarURL: a.avatar(jid)}
	switch {
	case jid.Server == types.GroupServer:
		c.IsGroup, c.Title = true, "Group"
	case a.isMe(jid):
		// Named after the account: nameSelf
		c.IsSelfChat, c.Title = true, "You"
	default:
		c.Title = a.name(ctx, jid, push)
	}
	return c
}

// Chat describes a chat that messages came for before anything else was known about it.
func (a *WhatsmeowAdapter) Chat(ctx context.Context, id, push string) domain.ChatSummary {
	jid, err := parseNonADJID(id)
	if err != nil {
		return domain.ChatSummary{ID: id, Title: id}
	}
	return a.chatWith(ctx, jid, push)
}

// Contacts lists the people saved on the phone.
func (a *WhatsmeowAdapter) Contacts(ctx context.Context) ([]domain.Contact, error) {
	all, err := a.cli.Store.Contacts.GetAllContacts(ctx)
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	out := make([]domain.Contact, 0, len(all))
	for jid, c := range all {
		if (c.FullName == "" && c.FirstName == "") || a.isMe(jid) {
			continue
		}
		if jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer {
			continue
		}
		who := a.known(ctx, jid, types.EmptyJID)
		if seen[who.String()] {
			continue
		}
		seen[who.String()] = true
		name := c.FullName
		if name == "" {
			name = c.FirstName
		}
		out = append(out, domain.Contact{ID: who.String(), DisplayName: name, PhoneNumber: phoneOf(who), AvatarURL: a.avatar(who)})
	}
	return out, nil
}

// Person tells what is known about somebody. What they wrote about themselves is asked, with little patience.
func (a *WhatsmeowAdapter) Person(ctx context.Context, id string) (domain.Person, error) {
	if id == "me" {
		phone, name := a.Me()
		p := domain.Person{IsMe: true, Contact: domain.Contact{ID: id, DisplayName: name, PhoneNumber: phone}}
		if a.cli.Store.ID != nil {
			me := a.cli.Store.ID.ToNonAD()
			p.AvatarURL = a.avatar(me)
			if a.IsConnected() {
				ctx, stop := context.WithTimeout(ctx, 3*time.Second)
				defer stop()
				if info, err := a.cli.GetUserInfo(ctx, []types.JID{me}); err == nil {
					p.About = info[me].Status
				}
			}
		}
		return p, nil
	}
	jid, err := parseNonADJID(id)
	if err != nil || (jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer) {
		return domain.Person{}, domain.NewTransportError(domain.ErrCodeNotFound, "nobody with this id", false)
	}
	look := []types.JID{jid}
	if lid, err := a.cli.Store.LIDs.GetLIDForPN(ctx, jid); jid.Server == types.DefaultUserServer && err == nil && !lid.IsEmpty() {
		look = append(look, lid)
	}
	p := domain.Person{Username: a.usernames.of(look), Contact: domain.Contact{
		ID: id, DisplayName: a.name(ctx, jid, ""), PhoneNumber: phoneOf(jid), AvatarURL: a.avatar(jid)}}
	if a.IsConnected() {
		ctx, stop := context.WithTimeout(ctx, 3*time.Second)
		defer stop()
		if info, err := a.cli.GetUserInfo(ctx, []types.JID{jid}); err == nil {
			p.About = info[jid].Status
		}
	}
	return p, nil
}

// Find looks for a phone number on WhatsApp.
func (a *WhatsmeowAdapter) Find(ctx context.Context, phone string) (string, error) {
	if !a.IsConnected() {
		return "", errOffline
	}
	found, err := a.cli.IsOnWhatsApp(ctx, []string{"+" + onlyDigits(phone)})
	if err != nil {
		return "", domain.NewTransportError(domain.ErrCodeInternal, "the number couldn't be looked up", true)
	}
	for _, f := range found {
		if f.IsIn {
			return a.known(ctx, f.JID, f.PhoneNumber).String(), nil
		}
	}
	return "", domain.NewTransportError(domain.ErrCodeNotFound, "this number is not on WhatsApp", false)
}

// Avatar loads somebody's picture, the small one or the whole; nil when there is none to be seen.
func (a *WhatsmeowAdapter) Avatar(ctx context.Context, id string, whole bool) ([]byte, error) {
	if !a.IsConnected() {
		return nil, errOffline
	}
	id, community := strings.CutPrefix(id, communityPrefix)
	jid, err := parseNonADJID(id)
	if err != nil {
		return nil, err
	}
	if jid.Server == types.NewsletterServer {
		return a.channelPicture(ctx, jid, whole)
	}
	// Asked for as a group's, a community's picture is refused
	info, err := a.cli.GetProfilePictureInfo(ctx, jid, &whatsmeow.GetProfilePictureParams{Preview: !whole, IsCommunity: community})
	if errors.Is(err, whatsmeow.ErrProfilePictureNotSet) || errors.Is(err, whatsmeow.ErrProfilePictureUnauthorized) || (err == nil && info == nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return loadPicture(ctx, info.URL)
}

func loadPicture(ctx context.Context, address string) ([]byte, error) {
	ask, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	answer, err := http.DefaultClient.Do(ask)
	if err != nil {
		return nil, err
	}
	defer answer.Body.Close()
	if answer.StatusCode != http.StatusOK {
		return nil, errors.New("no picture")
	}
	return io.ReadAll(io.LimitReader(answer.Body, 2<<20))
}

// Watch asks to be told when somebody is online or types. WhatsApp only tells who is seen themselves.
func (a *WhatsmeowAdapter) Watch(ctx context.Context, id string) {
	a.watched.Store(id)
	if a.options.Hidden() || !a.options.Looking() || a.options.SelfOnly || !a.IsConnected() {
		return
	}
	if jid, err := parseNonADJID(id); err == nil && jid.Server != types.GroupServer {
		_ = a.cli.SubscribePresence(ctx, jid)
	}
}

// Place is what the phone says about a chat's place in the list.
func (a *WhatsmeowAdapter) Place(ctx context.Context, id string) (pinned, archived, muted bool, until *string, found bool) {
	jid, err := parseNonADJID(id)
	if err != nil {
		return
	}
	for _, j := range a.addresses(ctx, jid) {
		s, err := a.cli.Store.ChatSettings.GetChatSettings(ctx, j)
		if err != nil || !s.Found {
			continue
		}
		found = true
		pinned, archived = pinned || s.Pinned, archived || s.Archived
		if s.MutedUntil.After(time.Now()) {
			muted = true
			if s.MutedUntil.Year() < 9000 {
				t := domain.FormatTimestamp(s.MutedUntil)
				until = &t
			}
		}
	}
	return
}

// --- Groups ---

func (a *WhatsmeowAdapter) loadGroups(ctx context.Context) {
	groups, err := a.cli.GetJoinedGroups(ctx)
	if err != nil || a.callbacks.OnGroups == nil {
		return
	}
	parents := map[types.JID]*domain.ChatCommunity{}
	for _, g := range groups {
		if g.IsParent {
			parents[g.JID] = a.community(g)
		}
	}
	out := make([]domain.ChatDetails, 0, len(groups))
	for _, g := range groups {
		if !g.IsParent {
			d := a.group(ctx, g)
			d.Community = parents[g.LinkedParentJID]
			out = append(out, d)
		}
	}
	a.callbacks.OnGroups(out, true)
}

// Group asks about one group.
func (a *WhatsmeowAdapter) Group(ctx context.Context, id string) (domain.ChatDetails, error) {
	jid, err := parseNonADJID(id)
	if err != nil {
		return domain.ChatDetails{}, err
	}
	info, err := a.cli.GetGroupInfo(ctx, jid)
	if err != nil {
		return domain.ChatDetails{}, err
	}
	d := a.group(ctx, info)
	if !info.LinkedParentJID.IsEmpty() {
		if parent, err := a.cli.GetGroupInfo(ctx, info.LinkedParentJID); err == nil {
			d.Community = a.community(parent)
		}
	}
	return d, nil
}

// communityPrefix marks the picture of a community, which is asked for in another way than a group's.
const communityPrefix = "community:"

func (a *WhatsmeowAdapter) community(g *types.GroupInfo) *domain.ChatCommunity {
	return &domain.ChatCommunity{ID: g.JID.String(), Title: g.Name,
		AvatarURL: "/api/avatar?accountId=" + url.QueryEscape(a.accountID) + "&id=" + url.QueryEscape(communityPrefix+g.JID.String())}
}

func (a *WhatsmeowAdapter) group(ctx context.Context, g *types.GroupInfo) domain.ChatDetails {
	if g.AddressingMode == types.AddressingModeLID {
		a.hidden.Store(g.JID, true)
	}
	d := domain.ChatDetails{ChatSummary: a.chatWith(ctx, g.JID, ""), Description: g.Topic}
	if g.Name != "" {
		d.Title = g.Name
	}
	if !g.GroupCreated.IsZero() {
		d.CreatedAt = domain.FormatTimestamp(g.GroupCreated)
	}
	if g.IsEphemeral {
		d.DisappearAfter = g.DisappearingTimer
	}
	admin := false
	for _, p := range g.Participants {
		who := a.known(ctx, p.JID, p.PhoneNumber)
		one := domain.ChatParticipant{ID: a.personID(ctx, p.JID, p.PhoneNumber), PhoneNumber: phoneOf(who), Role: "member", AvatarURL: a.avatar(who)}
		if p.IsAdmin || p.IsSuperAdmin {
			one.Role = "admin"
		}
		if one.ID == "me" {
			admin = one.Role == "admin"
			one.DisplayName = "You"
		} else {
			one.DisplayName = a.name(ctx, who, p.DisplayName)
		}
		d.Participants = append(d.Participants, one)
	}
	d.AdminsOnly = g.IsAnnounce && !admin
	if r := (domain.GroupRules{AdminsWrite: g.IsAnnounce, AdminsEdit: g.IsLocked, AdminsAdd: g.MemberAddMode == types.GroupMemberAddModeAdmin}); r != (domain.GroupRules{}) {
		d.Rules = &r
	}
	return d
}

// learn keeps what the phone calls somebody. The library leaves out those who are saved under
// their hidden address only, and everything the history says.
func (a *WhatsmeowAdapter) learn(ctx context.Context, jid types.JID, first, full, username string) {
	if jid.User == "" || a.isMe(jid) {
		return
	}
	if first != "" || full != "" {
		_ = a.cli.Store.Contacts.PutContactName(ctx, jid.ToNonAD(), first, full)
	}
	if username != "" {
		a.usernames.put(jid, username)
	}
}

// namesInHistory reads the names that come with the history: the saved ones, the usernames, and
// what people called themselves in their messages.
func (a *WhatsmeowAdapter) namesInHistory(ctx context.Context, data *waHistorySync.HistorySync) {
	for _, c := range data.GetInlineContacts() {
		for _, id := range []string{c.GetPnJID(), c.GetLidJID()} {
			if jid, err := types.ParseJID(id); err == nil && id != "" {
				a.learn(ctx, jid, c.GetFirstName(), c.GetFullName(), c.GetUsername())
			}
		}
	}
	for _, one := range data.GetAccounts() {
		if jid, err := types.ParseJID(one.GetLid()); err == nil && one.GetLid() != "" && !one.GetIsUsernameDeleted() {
			a.learn(ctx, jid, "", "", one.GetUsername())
		}
	}
	met := map[types.JID]bool{}
	for _, conv := range data.GetConversations() {
		for _, m := range conv.GetMessages() {
			web := m.GetMessage()
			name, from := web.GetPushName(), web.GetParticipant()
			if from == "" {
				from = cmp.Or(web.GetKey().GetParticipant(), web.GetKey().GetRemoteJID())
			}
			jid, err := types.ParseJID(from)
			jid = jid.ToNonAD()
			if err != nil || name == "" || name == "-" || web.GetKey().GetFromMe() || met[jid] || a.isMe(jid) ||
				(jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer) {
				continue
			}
			met[jid] = true // the newest message is the first
			if c, err := a.cli.Store.Contacts.GetContact(ctx, jid); err == nil && c.PushName == "" {
				_, _, _ = a.cli.Store.Contacts.PutPushName(ctx, jid, name)
			}
		}
	}
}

// AskPeople has WhatsApp send the list of contacts again, for who was left out the first time.
func (a *WhatsmeowAdapter) AskPeople(ctx context.Context) error {
	return a.again(ctx, appstate.WAPatchCriticalUnblockLow)
}

// AskMutes has WhatsApp send the part of the phone's settings with the mutes in it again.
func (a *WhatsmeowAdapter) AskMutes(ctx context.Context) error {
	return a.again(ctx, appstate.WAPatchRegularHigh)
}

// mend gets a broken part of the phone's settings again: from WhatsApp, and when that copy is broken too,
// from the phone. Each once per start, never in a loop.
func (a *WhatsmeowAdapter) mend(broken *events.AppStateSyncError) {
	if _, before := a.mended.LoadOrStore(fmt.Sprint(broken.Name, broken.FullSync), true); before || !a.IsConnected() {
		return
	}
	ctx, stop := context.WithTimeout(context.Background(), 2*time.Minute)
	defer stop()
	if !broken.FullSync {
		_ = a.again(ctx, broken.Name)
		return
	}
	_, _ = a.cli.SendPeerMessage(ctx, whatsmeow.BuildAppStateRecoveryRequest(broken.Name))
}

// muted keeps the two addresses of a private chat the same. The phone writes a mute under one of them and may
// have an old one under the other: the newer counts.
func (a *WhatsmeowAdapter) muted(ctx context.Context, evt *events.Mute) {
	if evt.JID.Server != types.HiddenUserServer && evt.JID.Server != types.DefaultUserServer {
		return
	}
	id := a.known(ctx, evt.JID, types.EmptyJID)
	if old, ok := a.mutes.Load(id.String()); ok && old.(*events.Mute).Timestamp.After(evt.Timestamp) {
		evt = old.(*events.Mute)
	}
	a.mutes.Store(id.String(), evt)
	until := time.Time{}
	if evt.Action.GetMuted() {
		until = libstore.MutedForever
		if end := evt.Action.GetMuteEndTimestamp(); end >= 0 {
			until = time.UnixMilli(end)
		}
	}
	for _, jid := range a.addresses(ctx, id) {
		if s, err := a.cli.Store.ChatSettings.GetChatSettings(ctx, jid); err == nil && s.Found {
			_ = a.cli.Store.ChatSettings.PutMutedUntil(ctx, jid, until)
		}
	}
}

// placed does the same for a pin and the archive.
func (a *WhatsmeowAdapter) placed(ctx context.Context, jid types.JID, what string, on bool, at time.Time, put func(context.Context, types.JID, bool) error) {
	if jid.Server != types.HiddenUserServer && jid.Server != types.DefaultUserServer {
		return
	}
	id := a.known(ctx, jid, types.EmptyJID)
	key, word := what+" "+id.String(), placeWord{on, at}
	if old, ok := a.places.Load(key); ok && old.(placeWord).at.After(at) {
		word = old.(placeWord)
	}
	a.places.Store(key, word)
	for _, j := range a.addresses(ctx, id) {
		if s, err := a.cli.Store.ChatSettings.GetChatSettings(ctx, j); err == nil && s.Found {
			_ = put(ctx, j, word.on)
		}
	}
}

type placeWord struct {
	on bool
	at time.Time
}

// addresses are the ones a chat may be kept under: a person has a hidden one too.
func (a *WhatsmeowAdapter) addresses(ctx context.Context, jid types.JID) []types.JID {
	all := []types.JID{jid}
	if jid.Server == types.DefaultUserServer {
		if lid, err := a.cli.Store.LIDs.GetLIDForPN(ctx, jid); err == nil && !lid.IsEmpty() {
			all = append(all, lid)
		}
	}
	return all
}

// again fetches a whole part of the phone's settings, and tells about each thing in it.
func (a *WhatsmeowAdapter) again(ctx context.Context, part appstate.WAPatchName) error {
	if !a.IsConnected() {
		return errOffline
	}
	// Otherwise the library reads a full set without telling
	a.cli.EmitAppStateEventsOnFullSync = true
	defer func() { a.cli.EmitAppStateEventsOnFullSync = false }()
	return a.cli.FetchAppState(ctx, part, true, false)
}

// forget takes the saved name from a person's other address too. The library empties only the one
// the phone names, and whoever still has a saved name gets every status.
func (a *WhatsmeowAdapter) forget(ctx context.Context, jid types.JID) {
	other, err := a.cli.Store.LIDs.GetLIDForPN(ctx, jid)
	if jid.Server == types.HiddenUserServer {
		other, err = a.cli.Store.LIDs.GetPNForLID(ctx, jid)
	}
	if err == nil && !other.IsEmpty() {
		_ = a.cli.Store.Contacts.PutContactName(ctx, other.ToNonAD(), "", "")
	}
}

func (a *WhatsmeowAdapter) handlePeople(ctx context.Context, raw any) {
	named := func(jid types.JID) {
		if a.callbacks.OnNames != nil {
			who := a.known(ctx, jid, types.EmptyJID)
			a.callbacks.OnNames(map[string]string{who.String(): a.name(ctx, who, "")})
		}
	}
	switch evt := raw.(type) {
	case *events.Contact:
		if evt.Action.GetUsername() != "" {
			a.usernames.put(evt.JID, evt.Action.GetUsername())
		}
		if evt.Action == nil {
			a.forget(ctx, evt.JID)
		}
		if !evt.FromFullSync {
			named(evt.JID)
		}
	case *events.PushName:
		if !a.isMe(evt.JID) {
			named(evt.JID)
		}
	case *events.BusinessName:
		named(evt.JID)
	case *events.PushNameSetting:
		if a.callbacks.OnMe != nil {
			a.callbacks.OnMe(evt.Action.GetName())
		}
		a.ShowOnline(ctx)
	case *events.Picture:
		if a.callbacks.OnPicture != nil {
			a.callbacks.OnPicture(a.known(ctx, evt.JID, types.EmptyJID).String())
		}
	case *events.JoinedGroup:
		if !evt.IsParent && a.callbacks.OnGroups != nil {
			a.callbacks.OnGroups([]domain.ChatDetails{a.group(ctx, &evt.GroupInfo)}, false)
		}
	case *events.GroupInfo:
		for _, gone := range evt.Leave {
			if a.isMe(gone) {
				if a.callbacks.OnLeft != nil {
					a.callbacks.OnLeft(evt.JID.String())
				}
				return
			}
		}
		// Asked on its own path: this one hands out the messages, which must not wait
		go func() {
			if d, err := a.Group(context.Background(), evt.JID.String()); err == nil && a.callbacks.OnGroups != nil {
				a.callbacks.OnGroups([]domain.ChatDetails{d}, false)
			}
		}()
	}
}
