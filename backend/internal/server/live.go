package server

import (
	"github.com/omar-ezeldin/lanner/backend/internal/media"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

// maxUploadBytes is what WhatsApp takes for one file.
const maxUploadBytes = 2 << 30

func (s *Server) registerLiveRoutes() {
	s.mux.HandleFunc("GET /api/link", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, http.StatusOK, s.mgr.Link()) })
	s.mux.HandleFunc("POST /api/link", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID, PhoneNumber string }
		if decodeOptionalJSON(w, r, &in) {
			answer(w)(s.mgr.StartLink(in.AccountID, in.PhoneNumber))
		}
	})
	s.mux.HandleFunc("DELETE /api/link", func(w http.ResponseWriter, r *http.Request) {
		s.mgr.StopLink()
		w.WriteHeader(http.StatusNoContent)
	})
	s.mux.HandleFunc("POST /api/accounts/unlink", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID string }
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.Unlink(r.Context(), in.AccountID))
		}
	})
	s.mux.HandleFunc("POST /api/accounts/connect", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID string }
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.Reconnect(r.Context(), in.AccountID))
		}
	})
	s.mux.HandleFunc("GET /api/quiet", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"on": s.mgr.Quiet()})
	})
	s.mux.HandleFunc("POST /api/quiet", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ On bool }
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.SetQuiet(in.On))
		}
	})
	s.mux.HandleFunc("GET /api/hidden", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"on": s.mgr.Hidden()})
	})
	s.mux.HandleFunc("POST /api/hidden", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ On bool }
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.SetHidden(in.On))
		}
	})
	s.mux.HandleFunc("POST /api/looking", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ On bool }
		if decodeJSON(w, r, &in) {
			s.mgr.SetLooking(in.On)
			done(w, nil)
		}
	})

	s.mux.HandleFunc("GET /api/preview", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, s.mgr.LinkPreview(r.Context(), r.URL.Query().Get("url")))
	})
	s.mux.HandleFunc("GET /api/contacts", func(w http.ResponseWriter, r *http.Request) {
		answer(w)(s.mgr.Contacts(r.Context(), r.URL.Query().Get("accountId")))
	})
	s.mux.HandleFunc("GET /api/person", func(w http.ResponseWriter, r *http.Request) {
		answer(w)(s.mgr.Person(r.Context(), r.URL.Query().Get("accountId"), r.URL.Query().Get("id")))
	})
	s.mux.HandleFunc("GET /api/statuses", func(w http.ResponseWriter, r *http.Request) {
		answer(w)(s.mgr.Statuses(r.Context(), r.URL.Query().Get("accountId")))
	})
	s.mux.HandleFunc("POST /api/statuses", func(w http.ResponseWriter, r *http.Request) {
		var in domain.PostStatusInput
		if decodeJSON(w, r, &in) {
			// A big file takes longer than an answer may otherwise
			_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
			done(w, s.mgr.PostStatus(r.Context(), in))
		}
	})
	s.mux.HandleFunc("POST /api/statuses/seen", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID, ID string }
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.SeeStatus(in.AccountID, in.ID))
		}
	})
	s.mux.HandleFunc("POST /api/statuses/delete", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID, ID string }
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.DeleteStatus(r.Context(), in.AccountID, in.ID))
		}
	})
	s.mux.HandleFunc("GET /api/stickers", func(w http.ResponseWriter, r *http.Request) {
		answer(w)(s.mgr.Stickers(r.URL.Query().Get("accountId")))
	})
	s.mux.HandleFunc("GET /api/stickers/info", func(w http.ResponseWriter, r *http.Request) {
		answer(w)(s.mgr.StickerInfo(r.Context(), r.URL.Query().Get("accountId"), r.URL.Query().Get("id")))
	})
	s.mux.HandleFunc("POST /api/stickers/favorite", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ID string
			On            bool
		}
		if decodeJSON(w, r, &in) {
			onPhone, err := s.mgr.SetStickerFavorite(r.Context(), in.AccountID, in.ID, in.On)
			answer(w)(map[string]bool{"onPhone": onPhone}, err)
		}
	})
	s.mux.HandleFunc("GET /api/sticker", s.handleSticker)
	s.mux.HandleFunc("GET /api/sticker/sound", s.handleStickerSound)
	s.mux.HandleFunc("GET /api/messages/info", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		answer(w)(s.mgr.MessageInfo(q.Get("accountId"), q.Get("chatId"), q.Get("messageId")))
	})
	s.mux.HandleFunc("POST /api/messages/pin", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ChatID, MessageID string
			Pinned                       bool
		}
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.PinMessage(r.Context(), in.AccountID, in.ChatID, in.MessageID, in.Pinned))
		}
	})

	type chat struct{ AccountID, ChatID string }
	s.mux.HandleFunc("POST /api/chats/start", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID, ContactID, PhoneNumber string }
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.StartChat(r.Context(), in.AccountID, in.ContactID, in.PhoneNumber))
		}
	})
	s.mux.HandleFunc("POST /api/chats/update", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ChatID string
			Change            domain.ChatChange
		}
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.UpdateChat(r.Context(), in.AccountID, in.ChatID, in.Change))
		}
	})
	s.mux.HandleFunc("POST /api/chats/clear", func(w http.ResponseWriter, r *http.Request) {
		var in chat
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.ClearChat(in.AccountID, in.ChatID))
		}
	})
	s.mux.HandleFunc("POST /api/chats/delete", func(w http.ResponseWriter, r *http.Request) {
		var in chat
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.DeleteChat(in.AccountID, in.ChatID))
		}
	})
	s.mux.HandleFunc("POST /api/chats/leave", func(w http.ResponseWriter, r *http.Request) {
		var in chat
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.LeaveGroup(r.Context(), in.AccountID, in.ChatID))
		}
	})
	s.mux.HandleFunc("POST /api/chats/member", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ChatID, MemberID string
			Role                        *string
		}
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.SetMember(r.Context(), in.AccountID, in.ChatID, in.MemberID, in.Role))
		}
	})
	s.mux.HandleFunc("POST /api/groups", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID string
			Group     domain.GroupChange
		}
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.CreateGroup(r.Context(), in.AccountID, in.Group))
		}
	})
	s.mux.HandleFunc("POST /api/groups/change", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ChatID string
			Change            domain.GroupChange
		}
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.ChangeGroup(r.Context(), in.AccountID, in.ChatID, in.Change))
		}
	})
	s.mux.HandleFunc("POST /api/groups/link", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ChatID string
			Reset             bool
		}
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.GroupLink(r.Context(), in.AccountID, in.ChatID, in.Reset))
		}
	})
	s.mux.HandleFunc("POST /api/groups/invite", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID, Link string }
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.Invite(r.Context(), in.AccountID, in.Link))
		}
	})
	s.mux.HandleFunc("POST /api/groups/join", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID, Link string }
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.JoinGroup(r.Context(), in.AccountID, in.Link))
		}
	})
	s.mux.HandleFunc("POST /api/profile", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID string
			Change    domain.ProfileChange
		}
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.SetProfile(r.Context(), in.AccountID, in.Change))
		}
	})
	s.mux.HandleFunc("GET /api/channels", func(w http.ResponseWriter, r *http.Request) {
		answer(w)(s.mgr.Channels(r.Context(), r.URL.Query().Get("accountId")))
	})
	s.mux.HandleFunc("GET /api/channels/posts", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		before, _ := strconv.Atoi(q.Get("before"))
		answer(w)(s.mgr.ChannelPosts(r.Context(), q.Get("accountId"), q.Get("channelId"), max(0, before)))
	})
	s.mux.HandleFunc("POST /api/channels/look", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ AccountID, Link string }
		if decodeJSON(w, r, &in) {
			answer(w)(s.mgr.LookAtChannel(r.Context(), in.AccountID, in.Link))
		}
	})
	s.mux.HandleFunc("POST /api/channels/seen", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ChannelID string
			ServerIDs            []int
		}
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.SeeChannel(r.Context(), in.AccountID, in.ChannelID, in.ServerIDs))
		}
	})
	s.mux.HandleFunc("POST /api/channels/follow", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ChannelID string
			On                   bool
		}
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.FollowChannel(r.Context(), in.AccountID, in.ChannelID, in.On))
		}
	})
	s.mux.HandleFunc("POST /api/channels/react", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccountID, ChannelID, PostID, Emoji string
			ServerID                            int
		}
		if decodeJSON(w, r, &in) {
			done(w, s.mgr.ReactToPost(r.Context(), in.AccountID, in.ChannelID, in.PostID, in.ServerID, in.Emoji))
		}
	})
	s.mux.HandleFunc("/api/calls", noCalls)
	s.mux.HandleFunc("/api/calls/", noCalls)

	s.mux.HandleFunc("GET /api/file", s.handleFile)
	s.mux.HandleFunc("GET /api/thumb", s.handleThumb)
	s.mux.HandleFunc("GET /api/avatar", s.handleAvatar)
	s.mux.HandleFunc("POST /api/uploads", s.handleUpload)
}

func noCalls(w http.ResponseWriter, _ *http.Request) {
	writeTransportError(w, domain.NewTransportError(domain.ErrCodeNotFound, "Lanner can’t call yet. Use your phone for this one.", false))
}

// answer writes a result or its error.
func answer(w http.ResponseWriter) func(any, error) {
	return func(result any, err error) {
		if err != nil {
			writeTransportError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func done(w http.ResponseWriter, err error) {
	if err != nil {
		writeTransportError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// shown are the kinds of files a page may show by itself. Anything else is only ever a
// download: a web page or a drawing that somebody sent must not run inside Lanner.
var shown = map[string]bool{
	"image/jpeg": true, "image/png": true, "image/webp": true, "image/gif": true,
	"video/mp4": true, "video/webm": true, "video/3gpp": true, "video/quicktime": true,
	"audio/ogg": true, "audio/mpeg": true, "audio/mp4": true, "audio/aac": true, "audio/webm": true, "audio/wav": true, "audio/flac": true, "audio/opus": true, "audio/amr": true,
}

func (s *Server) handleFile(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	path, mime, name, err := s.mgr.File(r.Context(), q.Get("accountId"), q.Get("messageId"))
	if err != nil {
		writeTransportError(w, err)
		return
	}
	kind, _, _ := strings.Cut(strings.ToLower(mime), ";")
	// Many programs send a song without saying what it is, or in their own words
	if as := media.AudioByName(name); as != "" && !shown[strings.TrimSpace(kind)] && (kind == "" || kind == "application/octet-stream" || strings.HasPrefix(kind, "audio/")) {
		mime, kind = as, as
	}
	h := w.Header()
	if shown[strings.TrimSpace(kind)] {
		h.Set("Content-Type", mime)
	} else {
		h.Set("Content-Type", "application/octet-stream")
		h.Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
	}
	h.Set("Content-Security-Policy", "sandbox; default-src 'none'")
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	serve(w, r, path)
}

func (s *Server) handleThumb(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	path, small, err := s.mgr.Thumb(q.Get("accountId"), q.Get("messageId"))
	if err != nil {
		writeTransportError(w, err)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox")
	if path == "" {
		// Later the photo itself may be here
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(small)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=86400")
	serve(w, r, path)
}

func (s *Server) handleSticker(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	path, err := s.mgr.StickerSoon(r.Context(), q.Get("accountId"), q.Get("id"))
	if err != nil {
		writeTransportError(w, err)
		return
	}
	w.Header().Set("Content-Type", "image/webp")
	w.Header().Set("Content-Security-Policy", "sandbox")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	serve(w, r, path)
}

func (s *Server) handleStickerSound(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	path, mime, err := s.mgr.StickerSound(r.Context(), q.Get("accountId"), q.Get("id"))
	if err != nil {
		writeTransportError(w, err)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Content-Security-Policy", "sandbox")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	serve(w, r, path)
}

func (s *Server) handleAvatar(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	path, err := s.mgr.Avatar(r.Context(), q.Get("accountId"), q.Get("id"), q.Has("whole"))
	if err != nil {
		writeTransportError(w, err)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	serve(w, r, path)
}

func serve(w http.ResponseWriter, r *http.Request, path string) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	f, err := os.Open(path)
	if err != nil {
		writeTransportError(w, domain.NewTransportError(domain.ErrCodeNotFound, "the file is not here", false))
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		writeTransportError(w, err)
		return
	}
	http.ServeContent(w, r, "", st.ModTime(), seeThrough(f))
}

func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	blob, err := s.mgr.Upload(q.Get("accountId"), http.MaxBytesReader(w, r.Body, maxUploadBytes), r.Header.Get("Content-Type"), q.Get("name"))
	if err != nil {
		writeTransportError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": blob.SHA256, "sizeBytes": blob.SizeBytes})
}

// Inside answers the app's own window, in the same program: no port and no key.
func (s *Server) Inside() http.Handler { return s.mux }

// Stream answers what the window can't ask inside the program: the events, and handing
// over a file. It is for a port on this computer, and wants the key.
func (s *Server) Stream() http.Handler {
	return s.withCORSAndAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/ws" && r.URL.Path != "/api/uploads" {
			http.NotFound(w, r)
			return
		}
		s.mux.ServeHTTP(w, r)
	}))
}

// drop ends a connection that doesn't keep up. It comes back by itself and then reads
// everything again, which is better than quietly missing something.
func (s *Server) drop(c *wsClient) {
	go func() { _ = c.conn.Close(websocket.StatusPolicyViolation, "too slow") }()
}
