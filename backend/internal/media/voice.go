package media

import (
	"bytes"
	"encoding/binary"
	"errors"
)

// OggFromWebm puts the sound of a recording into the wrapping that WhatsApp's voice
// messages have. The window records Opus in WebM, phones only play Opus in Ogg; the
// sound itself is the same and isn't touched.
func OggFromWebm(webm []byte) ([]byte, error) {
	r := webmReader{}
	if err := r.read(webm); err != nil {
		return nil, err
	}
	if len(r.packets) == 0 {
		return nil, errors.New("media: no sound in the recording")
	}
	head := r.head
	if len(head) < 19 || string(head[:8]) != "OpusHead" {
		head = []byte{'O', 'p', 'u', 's', 'H', 'e', 'a', 'd', 1, 1, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0}
	}
	// As WhatsApp's own: one channel, or iPhones don't play it. A player makes one out of two by itself, the sound
	// needn't be touched. Opus begins with 312 samples that aren't sound yet, and Chrome doesn't say so
	head = bytes.Clone(head)
	head[9] = 1
	if binary.LittleEndian.Uint16(head[10:12]) == 0 {
		binary.LittleEndian.PutUint16(head[10:12], 312)
	}
	w := oggWriter{serial: 0x4c616e6e}
	w.page([][]byte{head}, 0, 2)
	tags := append([]byte("OpusTags"), 6, 0, 0, 0)
	tags = append(tags, "Lanner"...)
	w.page([][]byte{append(tags, 0, 0, 0, 0)}, 0, 0)

	at := int64(binary.LittleEndian.Uint16(head[10:12]))
	var page [][]byte
	segments, length := 0, 0
	for i, p := range r.packets {
		n := opusSamples(p)
		// A page is at most a second long and has room for 255 pieces
		if len(page) > 0 && (segments+len(p)/255+1 > 255 || length >= 48000) {
			w.page(page, at, 0)
			page, segments, length = nil, 0, 0
		}
		page = append(page, p)
		segments += len(p)/255 + 1
		length += n
		at += int64(n)
		if i == len(r.packets)-1 {
			w.page(page, at, 4)
		}
	}
	return w.out, nil
}

// opusSamples is how long a packet is, at 48 kHz (RFC 6716, 3.1).
func opusSamples(p []byte) int {
	if len(p) == 0 {
		return 0
	}
	config := p[0] >> 3
	var frame int
	switch {
	case config < 12:
		frame = []int{480, 960, 1920, 2880}[config&3]
	case config < 16:
		frame = []int{480, 960}[config&1]
	default:
		frame = []int{120, 240, 480, 960}[config&3]
	}
	switch p[0] & 3 {
	case 0:
		return frame
	case 1, 2:
		return 2 * frame
	}
	if len(p) < 2 {
		return 0
	}
	return int(p[1]&63) * frame
}

type webmReader struct {
	head    []byte
	packets [][]byte
}

var errWebm = errors.New("media: not a recording")

func (r *webmReader) read(b []byte) error {
	if len(b) < 4 || binary.BigEndian.Uint32(b) != 0x1a45dfa3 {
		return errWebm
	}
	return r.walk(b, 0)
}

func (r *webmReader) walk(b []byte, depth int) error {
	for len(b) > 0 {
		id, n := ebmlID(b)
		if n == 0 {
			return errWebm
		}
		b = b[n:]
		size, m, unknown := ebmlSize(b)
		if m == 0 {
			return errWebm
		}
		b = b[m:]
		// Written while it was recorded: the length isn't known, or the end is missing
		if unknown || size > uint64(len(b)) {
			size = uint64(len(b))
		}
		body := b[:size]
		switch id {
		case 0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0: // Segment, Cluster, Tracks, TrackEntry, BlockGroup
			if depth > 6 {
				return errWebm
			}
			if err := r.walk(body, depth+1); err != nil {
				return err
			}
		case 0x63a2: // CodecPrivate
			r.head = body
		case 0xa3, 0xa1: // SimpleBlock, Block
			_, t, _ := ebmlSize(body)
			if t == 0 || len(body) < t+3 {
				return errWebm
			}
			if body[t+2]&0x06 != 0 {
				return errors.New("media: laced recording")
			}
			if len(body) > t+3 {
				r.packets = append(r.packets, body[t+3:])
			}
		}
		b = b[size:]
	}
	return nil
}

func ebmlID(b []byte) (uint32, int) {
	if len(b) == 0 || b[0] == 0 {
		return 0, 0
	}
	n := 1
	for mask := byte(0x80); b[0]&mask == 0; mask >>= 1 {
		n++
	}
	if n > 4 || len(b) < n {
		return 0, 0
	}
	var id uint32
	for _, c := range b[:n] {
		id = id<<8 | uint32(c)
	}
	return id, n
}

func ebmlSize(b []byte) (size uint64, n int, unknown bool) {
	if len(b) == 0 || b[0] == 0 {
		return 0, 0, false
	}
	n = 1
	mask := byte(0x80)
	for ; b[0]&mask == 0; mask >>= 1 {
		n++
	}
	if len(b) < n {
		return 0, 0, false
	}
	size = uint64(b[0] &^ mask)
	ones := b[0]|^(mask-1) == 0xff
	for _, c := range b[1:n] {
		size = size<<8 | uint64(c)
		ones = ones && c == 0xff
	}
	return size, n, ones
}

type oggWriter struct {
	out    []byte
	serial uint32
	number uint32
}

func (w *oggWriter) page(packets [][]byte, at int64, flags byte) {
	start := len(w.out)
	h := make([]byte, 27)
	copy(h, "OggS")
	h[5] = flags
	binary.LittleEndian.PutUint64(h[6:], uint64(at))
	binary.LittleEndian.PutUint32(h[14:], w.serial)
	binary.LittleEndian.PutUint32(h[18:], w.number)
	w.number++
	var lace []byte
	for _, p := range packets {
		n := len(p)
		for ; n >= 255; n -= 255 {
			lace = append(lace, 255)
		}
		lace = append(lace, byte(n))
	}
	h[26] = byte(len(lace))
	w.out = append(append(w.out, h...), lace...)
	for _, p := range packets {
		w.out = append(w.out, p...)
	}
	var crc uint32
	for _, c := range w.out[start:] {
		crc = crc<<8 ^ oggTable[byte(crc>>24)^c]
	}
	binary.LittleEndian.PutUint32(w.out[start+22:], crc)
}

var oggTable = func() (t [256]uint32) {
	for i := range t {
		r := uint32(i) << 24
		for range 8 {
			if r&0x80000000 != 0 {
				r = r<<1 ^ 0x04c11db7
			} else {
				r <<= 1
			}
		}
		t[i] = r
	}
	return t
}()
