package media

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// The converted file has to hold the same sound: both are decoded and compared sample by sample.
func TestOggFromWebm(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg here")
	}
	dir := t.TempDir()
	webm, ogg := filepath.Join(dir, "a.webm"), filepath.Join(dir, "a.ogg")
	run := func(args ...string) []byte {
		t.Helper()
		var out, bad bytes.Buffer
		cmd := exec.Command(ffmpeg, append([]string{"-v", "error"}, args...)...)
		cmd.Stdout, cmd.Stderr = &out, &bad
		if err := cmd.Run(); err != nil || bad.Len() > 0 {
			t.Fatalf("ffmpeg %s: %v %s", strings.Join(args, " "), err, bad.String())
		}
		return out.Bytes()
	}
	for _, live := range []string{"0", "1"} { // 1: lengths are unknown, as when it is recorded
		run("-y", "-f", "lavfi", "-i", "sine=440:duration=7.3", "-c:a", "libopus", "-b:a", "32k", "-live", live, webm)
		in, err := os.ReadFile(webm)
		if err != nil {
			t.Fatal(err)
		}
		out, err := OggFromWebm(in)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(ogg, out, 0o600); err != nil {
			t.Fatal(err)
		}
		before := run("-i", webm, "-f", "s16le", "-")
		after := run("-i", ogg, "-f", "s16le", "-")
		n := min(len(before), len(after))
		if n < 7*48000*2 || !bytes.Equal(before[:n], after[:n]) || max(len(before), len(after))-n > 48000*2/10 {
			t.Fatalf("live=%s: the sound changed: %d and %d bytes", live, len(before), len(after))
		}
	}
	if _, err := OggFromWebm([]byte("not a recording")); err == nil {
		t.Fatal("took nonsense")
	}
	if _, err := OggFromWebm([]byte{0x1a, 0x45, 0xdf, 0xa3, 0xff, 0xa3, 0x00}); err == nil {
		t.Fatal("took a broken file")
	}
}

// iPhones play a voice message only when it has one channel, as WhatsApp's own have.
func TestVoiceHasOneChannel(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg here")
	}
	dir := t.TempDir()
	webm, ogg := filepath.Join(dir, "a.webm"), filepath.Join(dir, "a.ogg")
	if out, err := exec.Command(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "sine=440:duration=3", "-ac", "2", "-c:a", "libopus", "-b:a", "128k", webm).CombinedOutput(); err != nil {
		t.Fatal(err, string(out))
	}
	in, err := os.ReadFile(webm)
	if err != nil {
		t.Fatal(err)
	}
	out, err := OggFromWebm(in)
	if err != nil {
		t.Fatal(err)
	}
	if i := bytes.Index(out, []byte("OpusHead")); out[i+9] != 1 {
		t.Fatalf("%d channels", out[i+9])
	}
	if err := os.WriteFile(ogg, out, 0o600); err != nil {
		t.Fatal(err)
	}
	pcm, err := exec.Command(ffmpeg, "-v", "error", "-i", ogg, "-f", "s16le", "-").CombinedOutput()
	if seconds := float64(len(pcm)) / 2 / 48000; err != nil || seconds < 2.9 || seconds > 3.1 {
		t.Fatalf("%v, %.2f seconds", err, seconds)
	}
}
