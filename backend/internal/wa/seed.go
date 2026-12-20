package wa

import (
	"fmt"
	"math"
	"time"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
	"github.com/omar-ezeldin/lanner/backend/internal/text"
)

func seedWaveform(seed float64, length int) []float64 {
	bars := make([]float64, length)
	for i := 0; i < length; i++ {
		fi := float64(i)
		wave := 0.45 + 0.32*math.Sin((fi+seed)*0.55) + 0.18*math.Cos((fi*1.7+seed*2.1)*0.65)
		env := math.Sin(((fi + 1) / float64(length+1)) * math.Pi)
		val := wave * (0.45 + 0.55*env)
		if val < 0.14 {
			val = 0.14
		}
		if val > 0.98 {
			val = 0.98
		}
		bars[i] = math.Round(val*100) / 100
	}
	return bars
}

func seedTime(base time.Time, minutesAgo int) string {
	return domain.FormatTimestamp(base.Add(-time.Duration(minutesAgo) * time.Minute))
}

func seedMsg(accountID, chatID, id, senderID, senderName, senderColor string, fromMe bool, body string, createdAt string) domain.MessageRecord {
	return domain.MessageRecord{
		ID:          id,
		ChatID:      chatID,
		AccountID:   accountID,
		SenderID:    senderID,
		SenderName:  senderName,
		SenderColor: senderColor,
		FromMe:      fromMe,
		Kind:        domain.MessageKindText,
		Body:        body,
		Dir:         domain.TextDirection(text.DetectDirection(body)),
		Status:      domain.MessageStatusRead,
		Reactions:   []domain.Reaction{},
		CreatedAt:   createdAt,
	}
}

// SeedDemo populates two realistic isolated accounts ("acc-personal" and "acc-work")
// with rich English + Arabic RTL threads, reactions, polls, voice notes, documents,
// links, pinned/archived/muted chats, and backup metadata so `lannerd --seed-demo`
// runs immediately without linking a phone. Safe and idempotent to call on startup.
func (m *Manager) SeedDemo() error {
	base := time.Date(2026, 12, 20, 15, 30, 0, 0, time.UTC)

	personalCfg := AccountConfig{
		ID:              "acc-personal",
		Label:           "Personal",
		DisplayName:     "Omar Ezzeldin",
		PhoneNumber:     "+20 100 000 0000",
		AccentColor:     "#10B981",
		AvatarColor:     "#162922",
		ConnectionState: domain.ConnectionStateConnected,
		LastSyncedAt:    seedTime(base, 1),
	}
	workCfg := AccountConfig{
		ID:              "acc-work",
		Label:           "Work",
		DisplayName:     "Omar — Engineering",
		PhoneNumber:     "+20 102 884 1920",
		AccentColor:     "#D4A359",
		AvatarColor:     "#2B2214",
		ConnectionState: domain.ConnectionStateConnected,
		LastSyncedAt:    seedTime(base, 2),
	}

	if _, err := m.CreateAccount(personalCfg); err != nil {
		return err
	}
	if _, err := m.CreateAccount(workCfg); err != nil {
		return err
	}

	if err := m.seedPersonal(base); err != nil {
		return err
	}
	if err := m.seedWork(base); err != nil {
		return err
	}
	return nil
}

func (m *Manager) seedPersonal(base time.Time) error {
	st, err := m.GetStore("acc-personal")
	if err != nil {
		return err
	}
	if chats, _, _ := st.ListChats(domain.ChatFilterAll, "", 1); len(chats) > 0 {
		return nil
	}

	const acc = "acc-personal"

	// 1. Akram Sherif (pinned, mixed EN + AR, voice note, reactions, starred, link)
	akramMsgs := []domain.MessageRecord{
		seedMsg(acc, "chat-akram", "p-akram-1", "user-akram", "Akram Sherif", "#34D399", false,
			"Omar, I just checked the early Lanner prototype — the warm obsidian background feels so calm compared to stock clients.", seedTime(base, 180)),
		seedMsg(acc, "chat-akram", "p-akram-2", "me", "Omar Ezzeldin", "#10B981", true,
			"Right? Replacing pure black with #111110 and 1px hairlines makes reading long threads way easier on the eyes.", seedTime(base, 175)),
		seedMsg(acc, "chat-akram", "p-akram-3", "user-akram", "Akram Sherif", "#34D399", false,
			"والله فكرة الـ Warm Alabaster كمان جميلة جداً الصبح في الإضاءة العالية.", seedTime(base, 170)),
		seedMsg(acc, "chat-akram", "p-akram-4", "me", "Omar Ezzeldin", "#10B981", true,
			"بالظبط! عايزين الثيمين يبقوا بنفس الجودة — مفيش ثيم يبان إنه متكروت.", seedTime(base, 165)),
		{
			ID: "p-akram-5", ChatID: "chat-akram", AccountID: acc, SenderID: "me", SenderName: "Omar Ezzeldin", SenderColor: "#10B981",
			FromMe: true, Kind: domain.MessageKindText,
			Body:      "Per-message Unicode strong-character detection. Every bubble sets its own dir and lang=\"ar\" automatically. Check https://lanner.dev/docs/bidi",
			Dir:       domain.TextDirectionLTR, Status: domain.MessageStatusRead, IsStarred: true,
			Reactions: []domain.Reaction{{Emoji: "🔥", SenderID: "user-akram", SenderName: "Akram Sherif", FromMe: false, UpdatedAt: seedTime(base, 120)}},
			CreatedAt: seedTime(base, 140),
		},
		{
			ID: "p-akram-6", ChatID: "chat-akram", AccountID: acc, SenderID: "user-akram", SenderName: "Akram Sherif", SenderColor: "#34D399",
			FromMe: false, Kind: domain.MessageKindVoice, Body: "", Dir: domain.TextDirectionLTR, Status: domain.MessageStatusDelivered,
			Reactions: []domain.Reaction{},
			VoiceNote: &domain.VoiceNote{
				MediaID: "vn-akram-1", URL: "", MimeType: "audio/ogg; codecs=opus", DurationMs: 28_400,
				Waveform: seedWaveform(2.4, 32), Listened: false,
			},
			CreatedAt: seedTime(base, 35),
		},
		{
			ID: "p-akram-7", ChatID: "chat-akram", AccountID: acc, SenderID: "user-akram", SenderName: "Akram Sherif", SenderColor: "#34D399",
			FromMe: false, Kind: domain.MessageKindText,
			Body:      "جاهز نجرب الـ Go daemon الجديد بالليل؟",
			Dir:       domain.TextDirectionRTL, Status: domain.MessageStatusDelivered,
			Reactions: []domain.Reaction{},
			CreatedAt: seedTime(base, 4),
		},
	}

	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID: "chat-akram", AccountID: acc, Title: "Akram Sherif", Subtitle: "Online",
			AvatarColor: "#162922", UnreadCount: 2, IsPinned: true,
			LastActivityAt: akramMsgs[len(akramMsgs)-1].CreatedAt, Presence: domain.PresenceStateOnline,
		},
		Description: "Co-building Lanner desktop & testing Arabic typography.",
		PhoneNumber: "+20 100 541 2901",
		Participants: []domain.ChatParticipant{
			{ID: "me", DisplayName: "Omar Ezzeldin", PhoneNumber: "+20 100 000 0000", AvatarColor: "#162922", Role: "member"},
			{ID: "user-akram", DisplayName: "Akram Sherif", PhoneNumber: "+20 100 541 2901", AvatarColor: "#1C352C", Role: "member"},
		},
		CreatedAt: seedTime(base, 2000),
	}); err != nil {
		return err
	}
	if err := st.UpsertMessagesBatch(akramMsgs); err != nil {
		return err
	}

	// 2. Family Group (Arabic RTL + Poll)
	familyMsgs := []domain.MessageRecord{
		seedMsg(acc, "chat-family", "p-fam-1", "user-mama", "ماما", "#D4A359", false,
			"السلام عليكم يا أولاد، فكّرتم هنتجمع فين يوم الجمعة؟", seedTime(base, 240)),
		seedMsg(acc, "chat-family", "p-fam-2", "user-salma", "سلمى", "#60A5FA", false,
			"أنا نفسي في الأكل البيتي بس كمان لو مطعم على النيل هيبقى لطيف جداً.", seedTime(base, 220)),
		{
			ID: "p-fam-3", ChatID: "chat-family", AccountID: acc, SenderID: "me", SenderName: "Omar Ezzeldin", SenderColor: "#10B981",
			FromMe: true, Kind: domain.MessageKindPoll, Body: "غداء يوم الجمعة هيكون فين؟",
			Dir: domain.TextDirectionRTL, Status: domain.MessageStatusRead, Reactions: []domain.Reaction{},
			Poll: &domain.PollData{
				Question: "غداء يوم الجمعة هيكون فين؟", MultiSelect: false, TotalVotes: 3,
				Options: []domain.PollOption{
					{ID: "opt-1", Label: "في البيت مع تيتة", VoterIDs: []string{"user-mama", "user-baba"}, VotedByMe: false},
					{ID: "opt-2", Label: "مطعم على النيل في المعادي", VoterIDs: []string{"user-salma"}, VotedByMe: false},
					{ID: "opt-3", Label: "سمك في الزمالك", VoterIDs: []string{}, VotedByMe: false},
				},
			},
			CreatedAt: seedTime(base, 190),
		},
		seedMsg(acc, "chat-family", "p-fam-4", "user-mama", "ماما", "#D4A359", false,
			"خلاص اتفقنا، هجهز المسقعة والملوخية بدري. إبعتولي التمر والقهوة معاكم.", seedTime(base, 18)),
	}
	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID: "chat-family", AccountID: acc, Title: "العائلة — Family", Subtitle: "ماما، بابا، سلمى، عمر",
			IsGroup: true, AvatarColor: "#2B2214", UnreadCount: 1, IsPinned: true,
			LastActivityAt: familyMsgs[len(familyMsgs)-1].CreatedAt, Presence: domain.PresenceStateOffline,
		},
		Description: "أخبار البيت وتجمعات الجمعة.",
		Participants: []domain.ChatParticipant{
			{ID: "user-mama", DisplayName: "ماما", AvatarColor: "#2B2214", Role: "admin"},
			{ID: "user-baba", DisplayName: "بابا", AvatarColor: "#26231F", Role: "admin"},
			{ID: "user-salma", DisplayName: "سلمى", AvatarColor: "#1E2633", Role: "member"},
			{ID: "me", DisplayName: "Omar Ezzeldin", AvatarColor: "#162922", Role: "member"},
		},
		CreatedAt: seedTime(base, 5000),
	}); err != nil {
		return err
	}
	if err := st.UpsertMessagesBatch(familyMsgs); err != nil {
		return err
	}

	// 3. Lanner Core Team (document + poll + English technical discussion)
	coreMsgs := []domain.MessageRecord{
		{
			ID: "p-core-1", ChatID: "chat-lanner-core", AccountID: acc, SenderID: "user-sara", SenderName: "Sara Mahmoud", SenderColor: "#F472B6",
			FromMe: false, Kind: domain.MessageKindDocument, Body: "Updated Phase 2 backend architecture spec with WAL checkpoint notes.",
			Dir: domain.TextDirectionLTR, Status: domain.MessageStatusDelivered, Reactions: []domain.Reaction{},
			Media: &domain.MediaAttachment{
				MediaID: "doc-arch-v2", Kind: "document", MimeType: "application/pdf",
				FileName: "lanner-phase2-architecture.pdf", Caption: "Updated Phase 2 backend architecture spec with WAL checkpoint notes.",
				SizeBytes: 842_120,
			},
			CreatedAt: seedTime(base, 95),
		},
		{
			ID: "p-core-2", ChatID: "chat-lanner-core", AccountID: acc, SenderID: "user-youssef", SenderName: "Youssef Tariq", SenderColor: "#FBBF24",
			FromMe: false, Kind: domain.MessageKindPoll, Body: "Which Phase 2 feature should we benchmark first?",
			Dir: domain.TextDirectionLTR, Status: domain.MessageStatusDelivered, Reactions: []domain.Reaction{},
			Poll: &domain.PollData{
				Question: "Which Phase 2 feature should we benchmark first?", MultiSelect: true, TotalVotes: 3,
				Options: []domain.PollOption{
					{ID: "opt-1", Label: "FTS5 Arabic + English search indexing", VoterIDs: []string{"me", "user-akram"}, VotedByMe: true},
					{ID: "opt-2", Label: "Encrypted local backups (VACUUM INTO + AES-256-GCM)", VoterIDs: []string{"user-sara"}, VotedByMe: false},
					{ID: "opt-3", Label: "Voice note Opus waveform extraction", VoterIDs: []string{}, VotedByMe: false},
				},
			},
			CreatedAt: seedTime(base, 50),
		},
	}
	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID: "chat-lanner-core", AccountID: acc, Title: "Lanner Core Team", Subtitle: "Omar, Akram, Sara, Youssef",
			IsGroup: true, AvatarColor: "#1F242D", UnreadCount: 0,
			LastActivityAt: coreMsgs[len(coreMsgs)-1].CreatedAt, Presence: domain.PresenceStateOffline,
		},
		Description: "Engineering coordination for Lanner desktop.",
		Participants: []domain.ChatParticipant{
			{ID: "me", DisplayName: "Omar Ezzeldin", AvatarColor: "#162922", Role: "admin"},
			{ID: "user-akram", DisplayName: "Akram Sherif", AvatarColor: "#1C352C", Role: "member"},
			{ID: "user-sara", DisplayName: "Sara Mahmoud", AvatarColor: "#33202A", Role: "member"},
			{ID: "user-youssef", DisplayName: "Youssef Tariq", AvatarColor: "#332B18", Role: "member"},
		},
		CreatedAt: seedTime(base, 4000),
	}); err != nil {
		return err
	}
	if err := st.UpsertMessagesBatch(coreMsgs); err != nil {
		return err
	}

	// 4. Saved Notes (self chat)
	savedMsgs := []domain.MessageRecord{
		seedMsg(acc, "chat-saved", "p-save-1", "me", "Omar Ezzeldin", "#10B981", true,
			"Checklist: run `go test -tags fts5 -race ./...` before every Phase 2 merge.", seedTime(base, 320)),
		seedMsg(acc, "chat-saved", "p-save-2", "me", "Omar Ezzeldin", "#10B981", true,
			"ملخص سريع: مراجعة معمل الـ embedded systems يوم التلات الساعة 10.", seedTime(base, 110)),
	}
	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID: "chat-saved", AccountID: acc, Title: "Saved Notes", Subtitle: "Message yourself",
			IsSelfChat: true, AvatarColor: "#1F2925", UnreadCount: 0,
			LastActivityAt: savedMsgs[len(savedMsgs)-1].CreatedAt,
		},
		Description: "Private scratchpad.",
		Participants: []domain.ChatParticipant{
			{ID: "me", DisplayName: "Omar Ezzeldin", AvatarColor: "#162922", Role: "admin"},
		},
		CreatedAt: seedTime(base, 6000),
	}); err != nil {
		return err
	}
	if err := st.UpsertMessagesBatch(savedMsgs); err != nil {
		return err
	}

	// 5. Archived chat
	archivedUntil := seedTime(base, -1440)
	archMsgs := []domain.MessageRecord{
		seedMsg(acc, "chat-delivery", "p-del-1", "user-delivery", "Old Delivery", "#9C9B92", false,
			"تم توصيل الطلب بنجاح، شكراً لتعاملك معنا.", seedTime(base, 2880)),
	}
	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID: "chat-delivery", AccountID: acc, Title: "Old Delivery", Subtitle: "Archived conversation",
			AvatarColor: "#262522", UnreadCount: 0, IsArchived: true, IsMuted: true, MutedUntil: &archivedUntil,
			LastActivityAt: archMsgs[len(archMsgs)-1].CreatedAt,
		},
		Participants: []domain.ChatParticipant{
			{ID: "user-delivery", DisplayName: "Old Delivery", AvatarColor: "#262522", Role: "member"},
		},
		CreatedAt: seedTime(base, 8000),
	}); err != nil {
		return err
	}
	if err := st.UpsertMessagesBatch(archMsgs); err != nil {
		return err
	}

	return st.UpsertBackup(domain.BackupInfo{
		ID: "bkp-personal-001", AccountID: acc, AccountName: "Personal",
		FilePath: "~/Lanner/backups/personal-2026-12-19.lanner-backup",
		SizeBytes: 2_480_192, MessageCount: 16, MediaCount: 2, ChatCount: 5,
		Encrypted: true, IncludesMedia: true,
		SHA256:    "9e12a4b6c8d0e2f4a6b8c0d2e4f6a8b0c2d4e6f8a0b2c4d6e8f0a2b4c6d8e0f2",
		CreatedAt: seedTime(base, 1440),
	})
}

func (m *Manager) seedWork(base time.Time) error {
	st, err := m.GetStore("acc-work")
	if err != nil {
		return err
	}
	if chats, _, _ := st.ListChats(domain.ChatFilterAll, "", 1); len(chats) > 0 {
		return nil
	}

	const acc = "acc-work"

	// 1. Design Systems Guild (pinned)
	designMsgs := []domain.MessageRecord{
		seedMsg(acc, "chat-design-guild", "w-des-1", "user-layla", "Layla Hassan", "#A78BFA", false,
			"Published the updated Warm Obsidian token sheet — hairlines at 7% white look crisp on OLED.", seedTime(base, 120)),
		seedMsg(acc, "chat-design-guild", "w-des-2", "user-tarek", "Tarek Adel", "#60A5FA", false,
			"تمت مراجعة مسافات السطر العربي مع خط IBM Plex Sans Arabic — مريحة جداً في القراءة.", seedTime(base, 42)),
	}
	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID: "chat-design-guild", AccountID: acc, Title: "Design Systems Guild", Subtitle: "Omar, Layla, Tarek",
			IsGroup: true, AvatarColor: "#261F33", UnreadCount: 1, IsPinned: true,
			LastActivityAt: designMsgs[len(designMsgs)-1].CreatedAt,
		},
		Description: "Tokens, typography, and motion craft.",
		Participants: []domain.ChatParticipant{
			{ID: "me", DisplayName: "Omar — Engineering", AvatarColor: "#2B2214", Role: "member"},
			{ID: "user-layla", DisplayName: "Layla Hassan", AvatarColor: "#261F33", Role: "admin"},
			{ID: "user-tarek", DisplayName: "Tarek Adel", AvatarColor: "#1D2633", Role: "member"},
		},
		CreatedAt: seedTime(base, 3600),
	}); err != nil {
		return err
	}
	if err := st.UpsertMessagesBatch(designMsgs); err != nil {
		return err
	}

	// 2. Dr. Khaled Mansour
	khaledMsgs := []domain.MessageRecord{
		seedMsg(acc, "chat-khaled", "w-kh-1", "user-khaled", "Dr. Khaled Mansour", "#D4A359", false,
			"Omar, could you send the thermal management lab summary before Thursday's seminar?", seedTime(base, 300)),
		seedMsg(acc, "chat-khaled", "w-kh-2", "me", "Omar — Engineering", "#D4A359", true,
			"Sure thing Dr. Khaled, I will share the PDF and benchmark plots tonight.", seedTime(base, 290)),
		seedMsg(acc, "chat-khaled", "w-kh-3", "user-khaled", "Dr. Khaled Mansour", "#D4A359", false,
			"ممتاز، بالتوفيق إن شاء الله.", seedTime(base, 28)),
	}
	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID: "chat-khaled", AccountID: acc, Title: "Dr. Khaled Mansour", Subtitle: "Last seen 30m ago",
			AvatarColor: "#2B2214", UnreadCount: 1,
			LastActivityAt: khaledMsgs[len(khaledMsgs)-1].CreatedAt, LastSeenAt: seedTime(base, 30),
		},
		PhoneNumber: "+20 122 390 1120",
		Participants: []domain.ChatParticipant{
			{ID: "me", DisplayName: "Omar — Engineering", AvatarColor: "#2B2214", Role: "member"},
			{ID: "user-khaled", DisplayName: "Dr. Khaled Mansour", AvatarColor: "#2B2214", Role: "member"},
		},
		CreatedAt: seedTime(base, 5000),
	}); err != nil {
		return err
	}
	if err := st.UpsertMessagesBatch(khaledMsgs); err != nil {
		return err
	}

	// 3. Release Ops — Canary
	opsMsgs := []domain.MessageRecord{
		{
			ID: "w-ops-1", ChatID: "chat-release-ops", AccountID: acc, SenderID: "user-hana", SenderName: "Hana Samir", SenderColor: "#34D399",
			FromMe: false, Kind: domain.MessageKindText,
			Body:      "Canary manifest signed with lanner-ed25519-2026: https://github.com/omar-ezeldin/lanner/releases/tag/v0.2.0-canary.4",
			Dir:       domain.TextDirectionLTR, Status: domain.MessageStatusDelivered, Reactions: []domain.Reaction{},
			CreatedAt: seedTime(base, 15),
		},
	}
	if err := st.UpsertChatDetails(domain.ChatDetails{
		ChatSummary: domain.ChatSummary{
			ID: "chat-release-ops", AccountID: acc, Title: "Release Ops — Canary", Subtitle: "NSIS, DMG, AppImage & Ed25519",
			IsGroup: true, AvatarColor: "#1B2923", UnreadCount: 0,
			LastActivityAt: opsMsgs[len(opsMsgs)-1].CreatedAt,
		},
		Description: "Signed release artifacts and CI health.",
		Participants: []domain.ChatParticipant{
			{ID: "me", DisplayName: "Omar — Engineering", AvatarColor: "#2B2214", Role: "admin"},
			{ID: "user-hana", DisplayName: "Hana Samir", AvatarColor: "#162922", Role: "admin"},
		},
		CreatedAt: seedTime(base, 4200),
	}); err != nil {
		return err
	}
	if err := st.UpsertMessagesBatch(opsMsgs); err != nil {
		return err
	}

	return st.UpsertBackup(domain.BackupInfo{
		ID: "bkp-work-001", AccountID: acc, AccountName: "Work",
		FilePath: fmt.Sprintf("~/Lanner/backups/work-%s.lanner-backup", base.Format("2006-01-02")),
		SizeBytes: 9_840_120, MessageCount: 6, MediaCount: 1, ChatCount: 3,
		Encrypted: true, IncludesMedia: true,
		SHA256:    "c7f19283a04be61d348f9a1c72e450b6d18a93f04c612e85ab9401d2e7365f09",
		CreatedAt: seedTime(base, 720),
	})
}
