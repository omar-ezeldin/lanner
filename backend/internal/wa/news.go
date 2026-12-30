package wa

import (
	"context"
	"regexp"
	"strings"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// News is a message worth a notification.
type News struct {
	AccountID, ChatID string
	// Title is the chat; Text the message in one line, in a group with who wrote it.
	Title, Text string
	// Avatar is the address of the chat's picture in the app.
	Avatar  string
	IsGroup bool
	// NoReply: only WhatsApp itself, or only admins, can write there.
	NoReply bool
}

// What is older arrived while this computer slept or was offline: the unread counts tell about it.
const newsAge = 2 * time.Minute

// OnNews tells about every new message somebody should hear of, and about the unread total whenever it may have
// changed. Both are called while a message is being handled, so they have to be quick.
func (m *Manager) OnNews(tell func(News), unread func(total int)) func() {
	return m.Subscribe(func(e domain.TransportEvent) {
		switch e.Type {
		case "message.created":
			if n, ok := m.news(e.AccountID, e.Message); ok {
				tell(n)
			}
		case "account.updated", "account.removed", "chats.changed":
			total := 0
			for _, a := range m.ListAccounts() {
				total += a.UnreadTotal
			}
			unread(total)
		}
	})
}

func (m *Manager) news(accountID string, msg *domain.MessageRecord) (News, bool) {
	if msg == nil || msg.FromMe || msg.Deleted || msg.Kind == domain.MessageKindSystem {
		return News{}, false
	}
	at, err := time.Parse(time.RFC3339, msg.CreatedAt)
	if err != nil || time.Since(at) > newsAge {
		return News{}, false
	}
	acc, err := m.getAccount(accountID)
	if err != nil {
		return News{}, false
	}
	chat, err := acc.store.GetChat(msg.ChatID)
	if err != nil || chat.IsBlocked || chat.IsSelfChat {
		return News{}, false
	}
	// A muted or archived chat is silent, unless it is about you
	if (chat.IsMuted || chat.IsArchived) && !toMe(msg) {
		return News{}, false
	}
	text := oneLine(msg)
	if chat.IsGroup && msg.SenderName != "" {
		text = msg.SenderName + ": " + text
	}
	return News{AccountID: accountID, ChatID: msg.ChatID, Title: chat.Title, Text: text, Avatar: chat.AvatarURL, IsGroup: chat.IsGroup, NoReply: chat.IsOfficial || chat.AdminsOnly || chat.HasLeft}, true
}

func toMe(msg *domain.MessageRecord) bool {
	for _, who := range msg.Mentions {
		if who.ID == "me" {
			return true
		}
	}
	return msg.Quoted != nil && msg.Quoted.FromMe
}

var marks = regexp.MustCompile("(^|[\\s(])(\\*|_|~|```|`)(\\S|\\S[^\\n]*?\\S)(\\*|_|~|```|`)([\\s).,!?:;]|$)")

// oneLine is a message as the chat list shows it (frontend/src/lib/preview.ts).
func oneLine(msg *domain.MessageRecord) string {
	text := strings.TrimSpace(msg.Body)
	if text == "" && msg.Media != nil {
		text = strings.TrimSpace(msg.Media.Caption)
	}
	// Before anything reads it: a message can have 65,000 characters
	if r := []rune(text); len(r) > 300 {
		text = strings.TrimSpace(string(r[:300])) + "…"
	}
	if msg.Poll != nil && msg.Poll.Question != "" {
		return "Poll: " + msg.Poll.Question
	}
	if text != "" {
		for range 3 { // one in another
			text = marks.ReplaceAllStringFunc(text, func(s string) string {
				p := marks.FindStringSubmatch(s)
				if p[2] != p[4] {
					return s
				}
				return p[1] + p[3] + p[5]
			})
		}
		text = strings.Join(strings.Fields(text), " ")
		if r := []rune(text); len(r) > 200 {
			text = string(r[:200]) + "…"
		}
		return text
	}
	switch msg.Kind {
	case domain.MessageKindImage:
		return "Photo"
	case domain.MessageKindVideo:
		return "Video"
	case domain.MessageKindVoice, domain.MessageKindAudio:
		if msg.Media != nil && msg.Media.FileName != "" {
			return msg.Media.FileName
		}
		return "Voice message"
	case domain.MessageKindSticker:
		return "Sticker"
	case domain.MessageKindLocation:
		return "Location"
	}
	if msg.Media != nil && msg.Media.FileName != "" {
		return msg.Media.FileName
	}
	return "New message"
}

// ShowChat asks the window to open a chat.
func (m *Manager) ShowChat(accountID, chatID string) {
	m.Emit(domain.TransportEvent{Type: "chat.open", AccountID: accountID, ChatID: chatID})
}

// Picture is the file of a chat's picture, or empty.
func (m *Manager) Picture(ctx context.Context, accountID, chatID string) string {
	path, _ := m.Avatar(ctx, accountID, chatID, false)
	return path
}
