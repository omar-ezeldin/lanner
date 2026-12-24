package server

import (
	"io"
	"os"
)

// Where an animated WebP says what is in it (VP8X), and the two flags that matter here.
const (
	webpFlags    = 20
	webpAnimated = 0x02
	webpAlpha    = 0x10
)

// seeThrough mends the head of moving stickers on their way out; the file stays as it was sent. Some say that nothing
// in them is see-through while their frames only hold what changed. Chrome believes the head and smears the frames
// over each other. Said without need, it changes nothing.
func seeThrough(f *os.File) io.ReadSeeker {
	var head [webpFlags + 1]byte
	if _, err := f.ReadAt(head[:], 0); err != nil || string(head[:4]) != "RIFF" || string(head[8:16]) != "WEBPVP8X" {
		return f
	}
	if head[webpFlags]&webpAnimated == 0 || head[webpFlags]&webpAlpha != 0 {
		return f
	}
	return &mended{f: f}
}

type mended struct {
	f  *os.File
	at int64
}

func (m *mended) Read(p []byte) (int, error) {
	n, err := m.f.Read(p)
	if i := webpFlags - m.at; i >= 0 && i < int64(n) {
		p[i] |= webpAlpha
	}
	m.at += int64(n)
	return n, err
}

func (m *mended) Seek(offset int64, whence int) (int64, error) {
	at, err := m.f.Seek(offset, whence)
	if err == nil {
		m.at = at
	}
	return at, err
}
