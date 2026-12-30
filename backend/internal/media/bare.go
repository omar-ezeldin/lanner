package media

import (
	"bytes"
	"encoding/binary"
)

// Bare is a JPEG or PNG with nothing in it but the picture. ok is false when it isn't built as it should be.
func Bare(data []byte) (out []byte, ok bool) {
	if bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) {
		out = append(out, data[:8]...)
		for i := 8; i+12 <= len(data); {
			n := int(binary.BigEndian.Uint32(data[i:]))
			if n < 0 || n > len(data)-i-12 {
				return nil, false
			}
			part, kind := data[i:i+12+n], string(data[i+4:i+8])
			switch kind {
			case "eXIf", "tEXt", "iTXt", "zTXt", "tIME":
			default:
				out = append(out, part...)
			}
			if kind == "IEND" {
				return out, true // what stands behind it is not the picture
			}
			i += 12 + n
		}
		return nil, false
	}
	if !bytes.HasPrefix(data, []byte{0xFF, 0xD8}) {
		return nil, false
	}
	out = append(out, 0xFF, 0xD8)
	for i := 2; i+4 <= len(data); {
		if data[i] != 0xFF {
			return nil, false
		}
		m := data[i+1]
		if m == 0xFF { // filling
			i++
			continue
		}
		n := int(binary.BigEndian.Uint16(data[i+2:]))
		if n < 2 || i+2+n > len(data) {
			return nil, false
		}
		part := data[i : i+2+n]
		body := part[4:]
		switch {
		case m == 0xE1 && bytes.HasPrefix(body, []byte("Exif\x00\x00")):
			if turn := orientation(body[6:]); turn > 1 {
				out = append(out, 0xFF, 0xE1, 0, 34)
				out = append(out, "Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00"...)
				out = append(out, byte(turn), 0, 0, 0, 0, 0, 0)
			}
		case m == 0xE0 && bytes.HasPrefix(body, []byte("JFIF")), m == 0xEE, // Adobe: how the colours are stored
			m == 0xE2 && bytes.HasPrefix(body, []byte("ICC_PROFILE")):
			out = append(out, part...)
		case m >= 0xE0 && m <= 0xEF, m == 0xFE:
		default:
			out = append(out, part...)
		}
		i += 2 + n
		if m != 0xDA {
			continue
		}
		// The picture's data, up to the next mark
		from := i
		for i+1 < len(data) && !(data[i] == 0xFF && data[i+1] != 0 && data[i+1] != 0xFF && (data[i+1] < 0xD0 || data[i+1] > 0xD7)) {
			i++
		}
		if i+1 >= len(data) { // cut off, and shown as far as it goes
			return append(append(out, data[from:]...), 0xFF, 0xD9), true
		}
		out = append(out, data[from:i]...)
		if data[i+1] == 0xD9 {
			return append(out, 0xFF, 0xD9), true
		}
	}
	return nil, false
}

// orientation is how a photo has to be turned, 0 when that isn't said.
func orientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 0
	}
	var order binary.ByteOrder = binary.BigEndian
	if string(tiff[:2]) == "II" {
		order = binary.LittleEndian
	}
	at := int64(order.Uint32(tiff[4:]))
	if at+2 > int64(len(tiff)) {
		return 0
	}
	n := int(order.Uint16(tiff[at:]))
	for i := range n {
		e := at + 2 + int64(i)*12
		if e+12 > int64(len(tiff)) {
			return 0
		}
		if order.Uint16(tiff[e:]) == 0x0112 {
			if turn := int(order.Uint16(tiff[e+8:])); turn <= 8 {
				return turn
			}
			return 0
		}
	}
	return 0
}

// BareVideo takes the notes out of an MP4: phones write the place into them. Nothing moves, so it plays as before.
func BareVideo(data []byte) []byte {
	out := bytes.Clone(data)
	var walk func(part []byte, inMovie bool)
	walk = func(part []byte, inMovie bool) {
		for len(part) >= 8 {
			size, head := uint64(binary.BigEndian.Uint32(part)), uint64(8)
			switch {
			case size == 0:
				size = uint64(len(part))
			case size == 1 && len(part) >= 16:
				size, head = binary.BigEndian.Uint64(part[8:]), 16
			}
			if size < head || size > uint64(len(part)) {
				return
			}
			switch kind := string(part[4:8]); {
			case kind == "moov" && !inMovie:
				walk(part[head:size], true)
			case inMovie && (kind == "udta" || kind == "meta"):
				copy(part[4:8], "free")
				clear(part[head:size])
			case kind == "trak" && inMovie:
				walk(part[head:size], true)
			case kind == "uuid" && size >= head+16 && string(part[head:head+16]) == "\xBE\x7A\xCF\xCB\x97\xA9\x42\xE8\x9C\x71\x99\x94\x91\xE3\xAF\xAC": // XMP
				copy(part[4:8], "free")
				clear(part[head:size])
			}
			part = part[size:]
		}
	}
	walk(out, false)
	return out
}
