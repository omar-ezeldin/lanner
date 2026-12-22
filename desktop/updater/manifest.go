// Package updater finds, checks, downloads and installs new versions of Lanner.
//
// The list of a release (manifest.json) is signed with a key that only the
// release job has. Nothing in it is believed before the signature fits the public
// key inside this program, and no file runs before its size and SHA-256 fit the
// list. See docs/release-and-updates.md.
package updater

import (
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"time"

	"golang.org/x/mod/semver"
)

// Asset is one file of a release.
type Asset struct {
	File   string `json:"file"`
	OS     string `json:"os"`
	Arch   string `json:"arch"`
	Kind   string `json:"kind"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// Manifest describes one release.
type Manifest struct {
	SchemaVersion int       `json:"schemaVersion"`
	AppID         string    `json:"appId"`
	Channel       string    `json:"channel"`
	Version       string    `json:"version"`
	Tag           string    `json:"tag"`
	PublishedAt   time.Time `json:"publishedAt"`
	NotesMarkdown string    `json:"notesMarkdown"`
	Assets        []Asset   `json:"assets"`
}

var (
	safeName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$`)
	hexSum   = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// ErrSignature means the list doesn't come from Lanner's release job.
var ErrSignature = errors.New("the update is not signed by Lanner")

// ReadManifest checks the signature over the raw bytes, and only then reads them.
func ReadManifest(raw, signature []byte, key ed25519.PublicKey) (*Manifest, error) {
	if len(key) != ed25519.PublicKeySize || len(signature) != ed25519.SignatureSize || !ed25519.Verify(key, raw, signature) {
		return nil, ErrSignature
	}
	var m Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("the list of the update can't be read: %w", err)
	}
	if m.SchemaVersion != 1 {
		return nil, fmt.Errorf("the update needs a newer installer (schema %d)", m.SchemaVersion)
	}
	return &m, nil
}

// Newer is strict: the same version, an older one, or nonsense is never installed.
func Newer(candidate, current string) bool {
	a, b := "v"+candidate, "v"+current
	return semver.IsValid(a) && semver.IsValid(b) && semver.Compare(a, b) > 0
}

// AssetFor gives the installer for a system, if the list has a sane one.
func (m *Manifest) AssetFor(system, arch, kind string) (*Asset, error) {
	for i := range m.Assets {
		a := &m.Assets[i]
		if a.OS != system || a.Arch != arch || a.Kind != kind {
			continue
		}
		if !safeName.MatchString(a.File) || !hexSum.MatchString(a.SHA256) || a.Size <= 0 || a.Size > 500<<20 {
			return nil, fmt.Errorf("the update lists a file that makes no sense: %q", a.File)
		}
		return a, nil
	}
	return nil, errors.New("this version has no installer for this computer")
}
