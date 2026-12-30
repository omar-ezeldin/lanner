package domain

import (
	"encoding/json"
	"fmt"
	"time"
)

// TimestampLayout matches JavaScript Date.prototype.toISOString() fixed-width UTC format
// so SQLite lexicographic comparisons always sort chronologically even within the same second.
const TimestampLayout = "2006-01-02T15:04:05.000Z"

// FormatTimestamp formats t in fixed-width UTC ISO-8601 millisecond precision.
func FormatTimestamp(t time.Time) string {
	return t.UTC().Format(TimestampLayout)
}

// NowISO returns the current UTC timestamp in fixed-width ISO-8601 millisecond precision.
func NowISO() string {
	return FormatTimestamp(time.Now())
}

// Identifier aliases matching docs/contracts.md and frontend/src/transport/types.ts.
type AccountId = string
type ChatId = string
type MessageId = string

// TextDirection represents per-message bidi reading direction.
type TextDirection string

const (
	TextDirectionLTR TextDirection = "ltr"
	TextDirectionRTL TextDirection = "rtl"
)

// ChatFilter filters chat list queries.
type ChatFilter string

const (
	ChatFilterAll       ChatFilter = "all"
	ChatFilterUnread    ChatFilter = "unread"
	ChatFilterGroups    ChatFilter = "groups"
	ChatFilterPinned    ChatFilter = "pinned"
	ChatFilterArchived  ChatFilter = "archived"
	ChatFilterFavorites ChatFilter = "favorites"
	// ChatFilterLabel is followed by the label.
	ChatFilterLabel = "label:"
)

// MessageStatus represents delivery state for a message.
type MessageStatus string

const (
	MessageStatusSending   MessageStatus = "sending"
	MessageStatusSent      MessageStatus = "sent"
	MessageStatusDelivered MessageStatus = "delivered"
	MessageStatusRead      MessageStatus = "read"
	MessageStatusFailed    MessageStatus = "failed"
)

// OutboundPresenceState represents local user typing/recording state.
type OutboundPresenceState string

const (
	OutboundPresenceComposing OutboundPresenceState = "composing"
	OutboundPresenceRecording OutboundPresenceState = "recording"
	OutboundPresencePaused    OutboundPresenceState = "paused"
)

// ConnectionState represents WhatsApp account connection status.
type ConnectionState string

const (
	ConnectionStateConnected    ConnectionState = "connected"
	ConnectionStateConnecting   ConnectionState = "connecting"
	ConnectionStateReconnecting ConnectionState = "reconnecting"
	ConnectionStateQRRequired   ConnectionState = "qr_required"
	ConnectionStateDisconnected ConnectionState = "disconnected"
)

// PresenceState represents a chat partner's live presence state.
type PresenceState string

const (
	PresenceStateOnline    PresenceState = "online"
	PresenceStateTyping    PresenceState = "typing"
	PresenceStateRecording PresenceState = "recording"
	PresenceStateOffline   PresenceState = "offline"
)

// UpdateChannel identifies release channel.
type UpdateChannel string

const (
	UpdateChannelStable UpdateChannel = "stable"
	UpdateChannelCanary UpdateChannel = "canary"
)

// MessageKind classifies a message record.
type MessageKind string

const (
	MessageKindText     MessageKind = "text"
	MessageKindImage    MessageKind = "image"
	MessageKindVideo    MessageKind = "video"
	MessageKindAudio    MessageKind = "audio"
	MessageKindVoice    MessageKind = "voice"
	MessageKindDocument MessageKind = "document"
	MessageKindSticker  MessageKind = "sticker"
	MessageKindPoll     MessageKind = "poll"
	MessageKindLocation MessageKind = "location"
	MessageKindSystem   MessageKind = "system"
)

// TransportErrorCode enumerates structured transport error codes.
type TransportErrorCode string

const (
	ErrCodeNotFound     TransportErrorCode = "NOT_FOUND"
	ErrCodeUnauthorized TransportErrorCode = "UNAUTHORIZED"
	ErrCodeDisconnected TransportErrorCode = "DISCONNECTED"
	ErrCodeRateLimited  TransportErrorCode = "RATE_LIMITED"
	ErrCodeValidation   TransportErrorCode = "VALIDATION"
	ErrCodeStorage      TransportErrorCode = "STORAGE"
	ErrCodeCrypto       TransportErrorCode = "CRYPTO"
	ErrCodeConflict     TransportErrorCode = "CONFLICT"
	ErrCodeTimeout      TransportErrorCode = "TIMEOUT"
	ErrCodeInternal     TransportErrorCode = "INTERNAL"
)

// TransportError is the structured error returned across the Transport boundary.
type TransportError struct {
	Code      TransportErrorCode `json:"code"`
	Message   string             `json:"message"`
	Retryable bool               `json:"retryable"`
	Details   map[string]any     `json:"details,omitempty"`
}

func (e *TransportError) Error() string {
	if e == nil {
		return ""
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// NewTransportError constructs a structured TransportError.
func NewTransportError(code TransportErrorCode, message string, retryable bool) *TransportError {
	return &TransportError{
		Code:      code,
		Message:   message,
		Retryable: retryable,
	}
}

// AccountSummary describes a linked WhatsApp account workspace.
type AccountSummary struct {
	ID              AccountId       `json:"id"`
	Label           string          `json:"label"`
	DisplayName     string          `json:"displayName"`
	PhoneNumber     string          `json:"phoneNumber"`
	AccentColor     string          `json:"accentColor"`
	AvatarColor     string          `json:"avatarColor"`
	AvatarURL       string          `json:"avatarUrl,omitempty"`
	ConnectionState ConnectionState `json:"connectionState"`
	UnreadTotal     int             `json:"unreadTotal"`
	LastSyncedAt    string          `json:"lastSyncedAt,omitempty"`
	// SyncProgress is there while the phone still hands over old chats, 0 to 100.
	SyncProgress *int `json:"syncProgress,omitempty"`
	// Problem says why there is no connection, when waiting doesn't help.
	Problem string `json:"problem,omitempty"`
	// HeldBack says that new messages couldn't be stored and stay with WhatsApp until there is room.
	HeldBack bool `json:"heldBack,omitempty"`
}

// OfficialID is the address WhatsApp itself writes from. It has no number.
const OfficialID = "0@s.whatsapp.net"

// ChatSummary describes a conversation row in the sidebar.
type ChatSummary struct {
	ID         ChatId    `json:"id"`
	AccountID  AccountId `json:"accountId"`
	Title      string    `json:"title"`
	Subtitle   string    `json:"subtitle,omitempty"`
	IsGroup    bool      `json:"isGroup"`
	IsSelfChat bool      `json:"isSelfChat,omitempty"`
	// IsOfficial: WhatsApp's own news. Nobody can answer them. By the address alone: a name can be chosen.
	IsOfficial bool `json:"isOfficial,omitempty"`
	// IsNew: nothing was ever written, so it isn't in the list.
	IsNew       bool           `json:"isNew,omitempty"`
	AvatarColor string         `json:"avatarColor"`
	AvatarURL   string         `json:"avatarUrl,omitempty"`
	UnreadCount int            `json:"unreadCount"`
	IsPinned    bool           `json:"isPinned"`
	IsArchived  bool           `json:"isArchived"`
	IsMuted     bool           `json:"isMuted"`
	MutedUntil  *string        `json:"mutedUntil,omitempty"`
	LastMessage *MessageRecord `json:"lastMessage,omitempty"`
	// LastReaction is newer than LastMessage, and to something you wrote or your own.
	LastReaction   *LastReaction `json:"lastReaction,omitempty"`
	LastActivityAt string        `json:"lastActivityAt"`
	DraftText      string        `json:"draftText,omitempty"`
	Presence       PresenceState `json:"presence,omitempty"`
	LastSeenAt     string        `json:"lastSeenAt,omitempty"`
	ChatExtra
}

// ChatExtra is what is kept as one JSON value beside a chat's own columns.
type ChatExtra struct {
	MarkedUnread bool           `json:"markedUnread,omitempty"`
	IsFavorite   bool           `json:"isFavorite,omitempty"`
	IsBlocked    bool           `json:"isBlocked,omitempty"`
	HasLeft      bool           `json:"hasLeft,omitempty"`
	Community    *ChatCommunity `json:"community,omitempty"`
	AdminsOnly   bool           `json:"adminsOnly,omitempty"`
	Rules        *GroupRules    `json:"rules,omitempty"`
	Labels       []string       `json:"labels,omitempty"`
	VoiceSpeed   float64        `json:"voiceSpeed,omitempty"`
	// DisappearAfter: messages here vanish after so many seconds. What is sent has to say so too.
	DisappearAfter uint32 `json:"disappearAfter,omitempty"`
}

// LastReaction is a reaction as the chat list tells about it.
type LastReaction struct {
	Emoji      string        `json:"emoji"`
	SenderName string        `json:"senderName"`
	FromMe     bool          `json:"fromMe"`
	Message    MessageRecord `json:"message"`
}

// ChatCommunity is the community a group belongs to.
type ChatCommunity struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	AvatarURL string `json:"avatarUrl,omitempty"`
}

// Channel is something to follow and read.
type Channel struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	AvatarURL   string `json:"avatarUrl,omitempty"`
	Link        string `json:"link,omitempty"`
	Followers   int    `json:"followers"`
	Verified    bool   `json:"verified,omitempty"`
	Following   bool   `json:"following,omitempty"`
	Unread      int    `json:"unread,omitempty"`
	// Last is the newest post, once one is here.
	Last *ChannelPost `json:"last,omitempty"`
}

// ChannelPost is a message in a channel. Who reacted isn't known, only how many.
type ChannelPost struct {
	MessageRecord
	ServerID   int            `json:"serverId"`
	Views      int            `json:"views,omitempty"`
	Counts     map[string]int `json:"counts,omitempty"`
	MyReaction string         `json:"myReaction,omitempty"`
}

// GroupRules says what only admins may do in a group.
type GroupRules struct {
	AdminsWrite bool `json:"adminsWrite,omitempty"`
	AdminsEdit  bool `json:"adminsEdit,omitempty"`
	AdminsAdd   bool `json:"adminsAdd,omitempty"`
}

// GroupChange is what can be changed about a group; nil leaves it as it is.
type GroupChange struct {
	Title       *string `json:"title"`
	Description *string `json:"description"`
	// Picture is a JPEG as a data address; an empty text takes it away.
	Picture     *string  `json:"picture"`
	AdminsWrite *bool    `json:"adminsWrite"`
	AdminsEdit  *bool    `json:"adminsEdit"`
	AdminsAdd   *bool    `json:"adminsAdd"`
	AddMembers  []string `json:"addMembers"`
}

// GroupResult is a group after it was made, changed or joined.
type GroupResult struct {
	Chat *ChatDetails `json:"chat,omitempty"`
	// NotAdded are the names of those who only let some people add them.
	NotAdded []string `json:"notAdded,omitempty"`
	// Unfinished: the group is there, its picture or description isn't.
	Unfinished bool `json:"unfinished,omitempty"`
}

// GroupInvite is the group behind a link.
type GroupInvite struct {
	ID            string `json:"id"`
	Title         string `json:"title"`
	Description   string `json:"description,omitempty"`
	MemberCount   int    `json:"memberCount"`
	AvatarURL     string `json:"avatarUrl,omitempty"`
	IsCommunity   bool   `json:"isCommunity,omitempty"`
	NeedsApproval bool   `json:"needsApproval,omitempty"`
	IsIn          bool   `json:"isIn,omitempty"`
}

// ProfileChange is what can be changed about yourself; nil leaves it as it is.
type ProfileChange struct {
	Name    *string `json:"name"`
	About   *string `json:"about"`
	Picture *string `json:"picture"`
}

// ChatChange is what can be set on a chat by hand; nil leaves it as it is.
type ChatChange struct {
	MarkedUnread *bool           `json:"markedUnread"`
	IsFavorite   *bool           `json:"isFavorite"`
	IsBlocked    *bool           `json:"isBlocked"`
	Labels       *[]string       `json:"labels"`
	VoiceSpeed   json.RawMessage `json:"voiceSpeed"`
}

// Contact is somebody this account can write to.
type Contact struct {
	ID          string `json:"id"`
	DisplayName string `json:"displayName"`
	PhoneNumber string `json:"phoneNumber"`
	About       string `json:"about,omitempty"`
	AvatarColor string `json:"avatarColor"`
	AvatarURL   string `json:"avatarUrl,omitempty"`
}

// Person is somebody looked at: from a mention, or from a name in a group.
type Person struct {
	Contact
	Username string        `json:"username,omitempty"`
	IsMe     bool          `json:"isMe,omitempty"`
	Groups   []PersonGroup `json:"groups"`
}

// PersonGroup is a group that both are in.
type PersonGroup struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	AvatarURL string `json:"avatarUrl,omitempty"`
}

// ClipChoice is a sticker that can be sent.
type ClipChoice struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	URL       string `json:"url"`
	MimeType  string `json:"mimeType"`
	SizeBytes int64  `json:"sizeBytes"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	Favorite  bool   `json:"favorite,omitempty"`
	UsedAt    string `json:"usedAt,omitempty"`
	// SoundURL is there when the sticker has a sound.
	SoundURL string `json:"soundUrl,omitempty"`
}

// StickerInfo is what a sticker's file says about it.
type StickerInfo struct {
	Name     string `json:"name,omitempty"`
	Owner    string `json:"owner,omitempty"`
	Favorite bool   `json:"favorite"`
}

// MessageInfo says who has got a message, and when.
type MessageInfo struct {
	SentAt      string              `json:"sentAt"`
	DeliveredAt string              `json:"deliveredAt,omitempty"`
	ReadAt      string              `json:"readAt,omitempty"`
	PlayedAt    string              `json:"playedAt,omitempty"`
	People      []MessageInfoPerson `json:"people,omitempty"`
}

// MessageInfoPerson is one line of a group message's info.
type MessageInfoPerson struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	DeliveredAt string `json:"deliveredAt,omitempty"`
	ReadAt      string `json:"readAt,omitempty"`
}

// LinkPhase is how far linking a phone is.
type LinkPhase string

const (
	LinkIdle     LinkPhase = "idle"
	LinkStarting LinkPhase = "starting"
	LinkWaiting  LinkPhase = "waiting" // a code is there to be scanned or typed
	LinkDone     LinkPhase = "done"
	LinkExpired  LinkPhase = "expired"
	LinkFailed   LinkPhase = "failed"
)

// LinkState is the one linking that can go on at a time.
type LinkState struct {
	Phase LinkPhase `json:"phase"`
	// QR is what the square code says; PhoneCode is typed on the phone instead.
	QR        string    `json:"qr,omitempty"`
	PhoneCode string    `json:"phoneCode,omitempty"`
	AccountID AccountId `json:"accountId,omitempty"`
	Error     string    `json:"error,omitempty"`
}

// ChatParticipant describes a member of a chat or group.
type ChatParticipant struct {
	ID          string `json:"id"`
	DisplayName string `json:"displayName"`
	PhoneNumber string `json:"phoneNumber,omitempty"`
	AvatarColor string `json:"avatarColor"`
	AvatarURL   string `json:"avatarUrl,omitempty"`
	Role        string `json:"role,omitempty"` // "admin" | "member"
}

// ChatDetails extends ChatSummary with drawer/detail fields.
type ChatDetails struct {
	ChatSummary
	Description  string            `json:"description,omitempty"`
	PhoneNumber  string            `json:"phoneNumber,omitempty"`
	Participants []ChatParticipant `json:"participants"`
	StarredCount int               `json:"starredCount"`
	MediaCount   int               `json:"mediaCount"`
	CreatedAt    string            `json:"createdAt,omitempty"`
}

// Reaction represents an emoji reaction on a message.
type Reaction struct {
	Emoji      string `json:"emoji"`
	SenderID   string `json:"senderId"`
	SenderName string `json:"senderName,omitempty"`
	FromMe     bool   `json:"fromMe"`
	UpdatedAt  string `json:"updatedAt"`
}

// PollOption represents a selectable option in a poll message.
type PollOption struct {
	ID        string   `json:"id"`
	Label     string   `json:"label"`
	VoterIDs  []string `json:"voterIds"`
	VotedByMe bool     `json:"votedByMe"`
}

// PollData stores poll question, options, and vote totals.
type PollData struct {
	Question    string       `json:"question"`
	MultiSelect bool         `json:"multiSelect"`
	Options     []PollOption `json:"options"`
	TotalVotes  int          `json:"totalVotes"`
}

// VoiceNote stores voice note metadata and normalized amplitude samples.
type VoiceNote struct {
	MediaID    string    `json:"mediaId"`
	URL        string    `json:"url"`
	MimeType   string    `json:"mimeType"`
	DurationMs int       `json:"durationMs"`
	Waveform   []float64 `json:"waveform"`
	Listened   bool      `json:"listened,omitempty"`
}

// MediaAttachment stores attachment metadata for a message.
type MediaAttachment struct {
	MediaID    string `json:"mediaId"`
	Kind       string `json:"kind"` // "image" | "video" | "audio" | "document" | "sticker"
	MimeType   string `json:"mimeType"`
	FileName   string `json:"fileName,omitempty"`
	Caption    string `json:"caption,omitempty"`
	SizeBytes  int64  `json:"sizeBytes"`
	Width      int    `json:"width,omitempty"`
	Height     int    `json:"height,omitempty"`
	DurationMs int    `json:"durationMs,omitempty"`
	ThumbURL   string `json:"thumbUrl,omitempty"`
	FullURL    string `json:"fullUrl,omitempty"`
	// PreviewURL is a tiny picture that is there before the file is.
	PreviewURL string `json:"previewUrl,omitempty"`
	PageCount  int    `json:"pageCount,omitempty"`
	Gif        bool   `json:"gif,omitempty"`
	Round      bool   `json:"round,omitempty"`    // a video note, shown in a circle
	SoundURL   string `json:"soundUrl,omitempty"` // a sticker's
}

// SmallFile is the way back to a small photo or video.
type SmallFile struct {
	Media MediaAttachment
	Raw   []byte
}

// MessageRecord represents a single persisted chat message.
type MessageRecord struct {
	ID               MessageId        `json:"id"`
	ChatID           ChatId           `json:"chatId"`
	AccountID        AccountId        `json:"accountId"`
	SenderID         string           `json:"senderId"`
	SenderName       string           `json:"senderName,omitempty"`
	SenderColor      string           `json:"senderColor,omitempty"`
	FromMe           bool             `json:"fromMe"`
	Kind             MessageKind      `json:"kind"`
	Body             string           `json:"body"`
	Dir              TextDirection    `json:"dir"`
	Status           MessageStatus    `json:"status"`
	ReplyToMessageID MessageId        `json:"replyToMessageId,omitempty"`
	Reactions        []Reaction       `json:"reactions"`
	Media            *MediaAttachment `json:"media,omitempty"`
	VoiceNote        *VoiceNote       `json:"voiceNote,omitempty"`
	Poll             *PollData        `json:"poll,omitempty"`
	IsStarred        bool             `json:"isStarred"`
	EditedAt         string           `json:"editedAt,omitempty"`
	Deleted          bool             `json:"deleted,omitempty"`
	DeletedScope     string           `json:"deletedScope,omitempty"` // "me" | "everyone"
	CreatedAt        string           `json:"createdAt"`
	MessageExtra

	// SenderJID is the address WhatsApp knows the sender by in this chat; answers and receipts need exactly that one.
	SenderJID string `json:"-"`
	// Raw is the message as WhatsApp sent it, kept for what has a file: to load, quote and forward it.
	Raw []byte `json:"-"`
	// CopyOf is the message this is only another copy of. Sharper: the better one of the two.
	CopyOf  string `json:"-"`
	Sharper bool   `json:"-"`
	// Small is where the small file was before a sharper one took its place.
	Small *SmallFile `json:"-"`
}

// MessageExtra is what is kept as one JSON value beside a message's own columns.
type MessageExtra struct {
	Mentions  []Mention      `json:"mentions,omitempty"`
	Forwarded bool           `json:"forwarded,omitempty"`
	IsPinned  bool           `json:"isPinned,omitempty"`
	Quoted    *MessageRecord `json:"quoted,omitempty"`
	Link      *LinkPreview   `json:"link,omitempty"`
	// ViewOnce says what can be opened only once: photo, video, voice, or message when WhatsApp doesn't tell.
	// It isn't here: WhatsApp gives it to phones only.
	ViewOnce string `json:"viewOnce,omitempty"`
}

// LinkPreview is what an address in a message is about. For a message that came in, its sender's app made it.
type LinkPreview struct {
	URL         string `json:"url"`
	Title       string `json:"title,omitempty"`
	Description string `json:"description,omitempty"`
	// ThumbURL is a JPEG as a data address, FullURL where a larger one can be had, from WhatsApp and not from the site.
	ThumbURL string `json:"thumbUrl,omitempty"`
	FullURL  string `json:"fullUrl,omitempty"`
	Width    int    `json:"width,omitempty"`
	Height   int    `json:"height,omitempty"`
	Video    bool   `json:"video,omitempty"`
}

// StatusPost is one status: a message with nothing around it, there for 24 hours.
type StatusPost struct {
	MessageRecord
	// Background is the colour behind a text, as #rrggbb.
	Background string         `json:"background,omitempty"`
	Seen       bool           `json:"seen,omitempty"`
	Viewers    []StatusViewer `json:"viewers,omitempty"`
}

// StatusViewer is somebody who watched an own status.
type StatusViewer struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatarUrl,omitempty"`
	At        string `json:"at"`
}

// StatusPerson is somebody with all posts of theirs, the oldest first.
type StatusPerson struct {
	ID        string       `json:"id"` // "me" for the own ones
	Name      string       `json:"name"`
	AvatarURL string       `json:"avatarUrl,omitempty"`
	Posts     []StatusPost `json:"posts"`
}

// PostStatusInput is a new status: words on a colour, or a file with words under it.
type PostStatusInput struct {
	AccountID  AccountId        `json:"accountId"`
	Body       string           `json:"body"`
	Background string           `json:"background,omitempty"`
	Media      *MediaAttachment `json:"media,omitempty"`
}

// Mention is somebody named in a text; the ID "all" is everybody in the group.
type Mention struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// SendMessagePollInput represents poll creation parameters when sending a message.
type SendMessagePollInput struct {
	Question    string   `json:"question"`
	Options     []string `json:"options"`
	MultiSelect bool     `json:"multiSelect"`
}

// SendMessageInput represents parameters to send a new message.
type SendMessageInput struct {
	AccountID        AccountId             `json:"accountId"`
	ChatID           ChatId                `json:"chatId"`
	ClientTempID     string                `json:"clientTempId,omitempty"`
	Kind             MessageKind           `json:"kind,omitempty"`
	Body             string                `json:"body"`
	ReplyToMessageID MessageId             `json:"replyToMessageId,omitempty"`
	Media            *MediaAttachment      `json:"media,omitempty"`
	VoiceNote        *VoiceNote            `json:"voiceNote,omitempty"`
	Poll             *SendMessagePollInput `json:"poll,omitempty"`
	ReplyToChatID    ChatId                `json:"replyToChatId,omitempty"`
	Mentions         []Mention             `json:"mentions,omitempty"`
	Forwarded        bool                  `json:"forwarded,omitempty"`
	KeepDraft        bool                  `json:"keepDraft,omitempty"`
	// ViewOnce sends a photo, a video or a voice message that can be opened only once.
	ViewOnce bool `json:"viewOnce,omitempty"`
	// LinkURL is the address in the text that gets a preview.
	LinkURL string `json:"linkUrl,omitempty"`
	// Link is a preview that is there already: of a forwarded message, whose site isn't asked again.
	Link *LinkPreview `json:"link,omitempty"`

	// Filled in by the manager for the client.
	ResendID       string         `json:"-"` // a message that failed before
	Quoted         *MessageRecord `json:"-"`
	File           []byte         `json:"-"`
	Thumb          []byte         `json:"-"`
	Sound          []byte         `json:"-"` // a sticker's
	SoundMime      string         `json:"-"`
	Raw            []byte         `json:"-"` // forwarded: the file is on WhatsApp's servers already
	DisappearAfter uint32         `json:"-"`
	// Progress hears how much of the file has gone out.
	Progress func(sent, total int64) `json:"-"`
	// Leaving is asked right before the message itself goes out. False: it was deleted meanwhile.
	Leaving func() bool `json:"-"`
}

// SearchHit represents an FTS5 search result item.
type SearchHit struct {
	MessageID  MessageId     `json:"messageId"`
	ChatID     ChatId        `json:"chatId"`
	ChatTitle  string        `json:"chatTitle"`
	SenderName string        `json:"senderName,omitempty"`
	FromMe     bool          `json:"fromMe,omitempty"`
	Kind       MessageKind   `json:"kind"`
	Snippet    string        `json:"snippet"`
	Dir        TextDirection `json:"dir"`
	CreatedAt  string        `json:"createdAt"`
}

// MediaItem represents an entry in a chat's media/documents/links drawer.
type MediaItem struct {
	MediaID    string `json:"mediaId"`
	MessageID  string `json:"messageId"`
	ChatID     ChatId `json:"chatId"`
	Category   string `json:"category"` // "media" | "documents" | "links"
	Kind       string `json:"kind"`     // "image" | "video" | "document" | "audio" | "link"
	MimeType   string `json:"mimeType,omitempty"`
	FileName   string `json:"fileName,omitempty"`
	URL        string `json:"url,omitempty"`
	ThumbURL   string `json:"thumbUrl,omitempty"`
	Caption    string `json:"caption,omitempty"`
	SizeBytes  int64  `json:"sizeBytes,omitempty"`
	Width      int    `json:"width,omitempty"`
	Height     int    `json:"height,omitempty"`
	DurationMs int    `json:"durationMs,omitempty"`
	Gif        bool   `json:"gif,omitempty"`
	Round      bool   `json:"round,omitempty"` // a video note, shown in a circle
	SenderName string `json:"senderName,omitempty"`
	CreatedAt  string `json:"createdAt"`
}

// BackupInfo describes a created local backup archive.
type BackupInfo struct {
	ID            string    `json:"id"`
	AccountID     AccountId `json:"accountId"`
	AccountName   string    `json:"accountName"`
	FilePath      string    `json:"filePath"`
	SizeBytes     int64     `json:"sizeBytes"`
	MessageCount  int       `json:"messageCount"`
	MediaCount    int       `json:"mediaCount"`
	ChatCount     int       `json:"chatCount"`
	Encrypted     bool      `json:"encrypted"`
	IncludesMedia bool      `json:"includesMedia"`
	SHA256        string    `json:"sha256"`
	CreatedAt     string    `json:"createdAt"`
}

// BackupPhase identifies the current stage of a backup job.
type BackupPhase string

const (
	BackupPhaseIdle         BackupPhase = "idle"
	BackupPhaseSnapshotting BackupPhase = "snapshotting"
	BackupPhaseEncrypting   BackupPhase = "encrypting"
	BackupPhaseVerifying    BackupPhase = "verifying"
	BackupPhaseDone         BackupPhase = "done"
	BackupPhaseError        BackupPhase = "error"
)

// BackupProgressState tracks live progress for a backup job.
type BackupProgressState struct {
	AccountID AccountId   `json:"accountId"`
	JobID     string      `json:"jobId"`
	Phase     BackupPhase `json:"phase"`
	Progress  int         `json:"progress"`
	Error     string      `json:"error,omitempty"`
}

// ExportResult describes a generated portable JSON or HTML chat export.
type ExportResult struct {
	OutputPath    string `json:"outputPath"`
	FileName      string `json:"fileName"`
	Format        string `json:"format"` // "json" | "html"
	MessageCount  int    `json:"messageCount"`
	SizeBytes     int64  `json:"sizeBytes"`
	ExportContent string `json:"exportContent"`
	CreatedAt     string `json:"createdAt"`
}

// UpdatePlatformAsset describes a platform-specific release artifact.
type UpdatePlatformAsset struct {
	File      string `json:"file"`
	OS        string `json:"os"`   // "windows" | "macos" | "linux"
	Arch      string `json:"arch"` // "amd64" | "arm64"
	Kind      string `json:"kind"` // "nsis" | "dmg" | "tar.gz" | "appimage" | "deb"
	SizeBytes int64  `json:"sizeBytes"`
	SHA256    string `json:"sha256"`
}

// UpdateInfo describes an available signed release update.
type UpdateInfo struct {
	Version            string                `json:"version"`
	Channel            UpdateChannel         `json:"channel"`
	Tag                string                `json:"tag"`
	PublishedAt        string                `json:"publishedAt"`
	MinUpdaterVersion  string                `json:"minUpdaterVersion"`
	NotesMarkdown      string                `json:"notesMarkdown"`
	AssetFile          string                `json:"assetFile"`
	AssetSizeBytes     int64                 `json:"assetSizeBytes"`
	AssetSHA256        string                `json:"assetSha256"`
	SignatureKeyID     string                `json:"signatureKeyId"`
	SignatureAlgorithm string                `json:"signatureAlgorithm"` // "Ed25519"
	SignatureVerified  bool                  `json:"signatureVerified"`
	Assets             []UpdatePlatformAsset `json:"assets"`
}

// UpdatePhase identifies the current state of the updater state machine.
type UpdatePhase string

const (
	UpdatePhaseIdle        UpdatePhase = "idle"
	UpdatePhaseChecking    UpdatePhase = "checking"
	UpdatePhaseAvailable   UpdatePhase = "available"
	UpdatePhaseDownloading UpdatePhase = "downloading"
	UpdatePhaseVerifying   UpdatePhase = "verifying"
	UpdatePhaseReady       UpdatePhase = "ready"
	UpdatePhaseRestarting  UpdatePhase = "restarting"
	UpdatePhaseUpToDate    UpdatePhase = "up-to-date"
	UpdatePhaseError       UpdatePhase = "error"
)

// UpdateState summarizes current app version and update status.
type UpdateState struct {
	CurrentVersion  string        `json:"currentVersion"`
	Channel         UpdateChannel `json:"channel"`
	Phase           UpdatePhase   `json:"phase"`
	AvailableUpdate *UpdateInfo   `json:"availableUpdate"`
	Progress        int           `json:"progress"`
	BytesDownloaded int64         `json:"bytesDownloaded"`
	TotalBytes      int64         `json:"totalBytes"`
	LastCheckedAt   string        `json:"lastCheckedAt,omitempty"`
	Error           string        `json:"error,omitempty"`
}

// BootstrapSnapshot is returned when a frontend connects to the Transport.
type BootstrapSnapshot struct {
	Accounts        []AccountSummary `json:"accounts"`
	ActiveAccountID *AccountId       `json:"activeAccountId"`
	AppVersion      string           `json:"appVersion"`
	Channel         UpdateChannel    `json:"channel"`
	LastSeq         int64            `json:"lastSeq"`
}

// TransportEvent represents any real-time event pushed over the Transport stream.
// Numeric fields that may legitimately be zero use pointers so omitempty preserves 0.
type TransportEvent struct {
	Seq       int64  `json:"seq"`
	EmittedAt string `json:"emittedAt"`
	Type      string `json:"type"`

	AccountID       AccountId       `json:"accountId,omitempty"`
	State           string          `json:"state,omitempty"`
	Reason          string          `json:"reason,omitempty"`
	Account         *AccountSummary `json:"account,omitempty"`
	ChatID          ChatId          `json:"chatId,omitempty"`
	Chat            *ChatSummary    `json:"chat,omitempty"`
	ParticipantID   string          `json:"participantId,omitempty"`
	ParticipantName string          `json:"participantName,omitempty"`
	LastSeenAt      string          `json:"lastSeenAt,omitempty"`
	ClientTempID    string          `json:"clientTempId,omitempty"`
	MessageID       MessageId       `json:"messageId,omitempty"`
	Message         *MessageRecord  `json:"message,omitempty"`
	Scope           string          `json:"scope,omitempty"`
	Status          MessageStatus   `json:"status,omitempty"`
	JobID           string          `json:"jobId,omitempty"`
	Phase           string          `json:"phase,omitempty"`
	Progress        *int            `json:"progress,omitempty"`
	// Incoming: the file comes from WhatsApp. Without it, it goes there.
	Incoming        bool         `json:"incoming,omitempty"`
	Error           string       `json:"error,omitempty"`
	Backup          *BackupInfo  `json:"backup,omitempty"`
	Update          *UpdateInfo  `json:"update,omitempty"`
	Version         string       `json:"version,omitempty"`
	BytesDownloaded *int64       `json:"bytesDownloaded,omitempty"`
	TotalBytes      *int64       `json:"totalBytes,omitempty"`
	Info            *MessageInfo `json:"info,omitempty"`
	Link            *LinkState   `json:"link,omitempty"`
}

// Sender is the address by which a message's sender is known to WhatsApp in its chat.
func (m MessageRecord) Sender() string {
	if m.SenderJID != "" {
		return m.SenderJID
	}
	return m.SenderID
}
