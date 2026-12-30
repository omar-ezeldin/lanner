package media

import (
	"bytes"
	"path/filepath"
	"strings"
)

// AudioByName is the kind of sound a file is by the end of its name, "" when it isn't one.
func AudioByName(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".mp3":
		return "audio/mpeg"
	case ".m4a":
		return "audio/mp4"
	case ".aac":
		return "audio/aac"
	case ".ogg", ".oga", ".opus":
		return "audio/ogg"
	case ".wav":
		return "audio/wav"
	case ".flac":
		return "audio/flac"
	case ".weba":
		return "audio/webm"
	}
	return ""
}

// PhoneAudio is what to call a sound that phones play in the chat, "" for one that has to go as a file.
func PhoneAudio(data []byte, mime string) string {
	switch mime {
	case "audio/mpeg", "audio/mp3":
		return "audio/mpeg"
	case "audio/mp4", "audio/x-m4a", "audio/m4a":
		return "audio/mp4"
	case "audio/aac", "audio/amr":
		return mime
	case "audio/ogg", "audio/opus":
		if bytes.Contains(data[:min(len(data), 256)], []byte("OpusHead")) {
			return "audio/ogg; codecs=opus"
		}
	}
	return ""
}
