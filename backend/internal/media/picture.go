package media

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"strings"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

// A picture that opens to more than this is a trap, not a photo.
const maxPixels = 100_000_000

func decodePicture(data []byte) (image.Image, error) {
	size, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	if size.Width*size.Height > maxPixels {
		return nil, errors.New("media: picture too large")
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	return img, err
}

// Jpeg makes a JPEG no larger than side in either direction; 0 keeps the size.
func Jpeg(data []byte, side, quality int) (out []byte, width, height int, err error) {
	img, err := decodePicture(data)
	if err != nil {
		return nil, 0, 0, err
	}
	b := img.Bounds()
	width, height = b.Dx(), b.Dy()
	if width == 0 || height == 0 {
		return nil, 0, 0, errors.New("media: empty picture")
	}
	if side > 0 && max(width, height) > side {
		scale := float64(side) / float64(max(width, height))
		width, height = max(1, int(float64(width)*scale)), max(1, int(float64(height)*scale))
	}
	flat := image.NewRGBA(image.Rect(0, 0, width, height))
	draw.Draw(flat, flat.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.ApproxBiLinear.Scale(flat, flat.Bounds(), img, b, draw.Over, nil)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, flat, &jpeg.Options{Quality: quality}); err != nil {
		return nil, 0, 0, err
	}
	return buf.Bytes(), width, height, nil
}

// PictureSize is the size of a picture without opening all of it.
func PictureSize(data []byte) (width, height int) {
	size, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return 0, 0
	}
	return size.Width, size.Height
}

// DataURL puts a small picture into an address.
func DataURL(mime string, data []byte) string {
	if len(data) == 0 {
		return ""
	}
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)
}

// FromDataURL is the other way round; nil when it isn't one.
func FromDataURL(url string) []byte {
	_, data, ok := strings.Cut(url, ";base64,")
	if !ok || !strings.HasPrefix(url, "data:") {
		return nil
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return nil
	}
	return raw
}
