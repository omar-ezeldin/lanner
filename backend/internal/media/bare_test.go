package media

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/jpeg"
	"image/png"
	"testing"
)

func TestAPhotoGoesOutWithNothingButThePicture(t *testing.T) {
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, 40, 30)), nil); err != nil {
		t.Fatal(err)
	}
	// Little endian TIFF, one entry: orientation 6. Behind it what stands for the place
	exif := "Exif\x00\x00II\x2a\x00\x08\x00\x00\x00\x01\x00\x12\x01\x03\x00\x01\x00\x00\x00\x06\x00\x00\x00\x00\x00\x00\x00PLACE"
	photo := append([]byte{0xFF, 0xD8, 0xFF, 0xE1, 0, byte(len(exif) + 2)}, exif...)
	photo = append(append(photo, b.Bytes()[2:]...), "FILM"...)
	out, ok := Bare(photo)
	if w, h := PictureSize(out); !ok || w != 40 || h != 30 {
		t.Fatal("not a picture any more", ok, w, h)
	}
	if bytes.Contains(out, []byte("PLACE")) || bytes.HasSuffix(out, []byte("FILM")) {
		t.Fatal("more than the picture is in it")
	}
	if cut, ok := Bare(photo[:len(photo)-30]); !ok || bytes.Contains(cut, []byte("PLACE")) || !bytes.HasSuffix(cut, []byte{0xFF, 0xD9}) {
		t.Fatal("one that is cut off keeps its place", ok)
	}
	if !bytes.Contains(out, []byte("\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06")) {
		t.Fatal("it would lie on its side")
	}
}

func TestAPNGGoesOutWithNothingButThePicture(t *testing.T) {
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 40, 30))); err != nil {
		t.Fatal(err)
	}
	head := 8 + 12 + 13
	note := binary.BigEndian.AppendUint32(nil, 5)
	note = append(note, "tEXtPLACE\x00\x00\x00\x00"...)
	whole := append(append(bytes.Clone(b.Bytes()[:head]), note...), b.Bytes()[head:]...)
	out, ok := Bare(append(whole, "FILM"...))
	if !ok || !bytes.Equal(out, b.Bytes()) {
		t.Fatal("not only the picture", ok)
	}
}

func TestAVideoGoesOutWithoutItsPlace(t *testing.T) {
	box := func(kind, inside string) string {
		return string(binary.BigEndian.AppendUint32(nil, uint32(8+len(inside)))) + kind + inside
	}
	film := []byte(box("ftyp", "isom") + box("moov", box("mvhd", "time")+box("trak", box("udta", "PLACE"))+box("udta", "PLACE")+box("meta", "PLACE")) + box("uuid", "\xBE\x7A\xCF\xCB\x97\xA9\x42\xE8\x9C\x71\x99\x94\x91\xE3\xAF\xACPLACE") + box("mdat", "udta PLACE film"))
	out := BareVideo(film)
	if len(out) != len(film) || bytes.Count(out, []byte("PLACE")) != 1 || !bytes.Contains(out, []byte("mvhdtime")) {
		t.Fatalf("%q", out)
	}
	for _, broken := range []string{"", "moov", "\xff\xff\xff\xffmoov", "\x00\x00\x00\x01moov\xff\xff\xff\xff\xff\xff\xff\xff"} {
		if got := BareVideo([]byte(broken)); string(got) != broken {
			t.Fatalf("%q", got)
		}
	}
}
