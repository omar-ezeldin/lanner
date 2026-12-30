package media

import "testing"

func TestOnlyWhatPhonesPlayGoesAsAudio(t *testing.T) {
	for _, c := range []struct{ data, mime, want string }{
		{"ID3", "audio/mpeg", "audio/mpeg"}, {"", "audio/x-m4a", "audio/mp4"}, {"OggS....OpusHead", "audio/ogg", "audio/ogg; codecs=opus"},
		{"OggS....vorbis", "audio/ogg", ""}, {"RIFF", "audio/wav", ""}, {"fLaC", "audio/flac", ""}, {"", "application/pdf", ""},
	} {
		if got := PhoneAudio([]byte(c.data), c.mime); got != c.want {
			t.Errorf("%s: %q", c.mime, got)
		}
	}
	if AudioByName("a.MP3") != "audio/mpeg" || AudioByName("a.html") != "" || AudioByName("") != "" {
		t.Error("by name")
	}
}
