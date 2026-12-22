// Command release writes and signs the list of a release.
//
//	release keygen <file>             a new key: the secret goes to the file, the public one is printed
//	release manifest <version> <dir>  manifest.json, manifest.json.sig and SHA256SUMS.txt for the installers in dir
//
// The secret comes from LANNER_UPDATER_ED25519_KEY, the notes from RELEASE_NOTES.
package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/omar-ezeldin/lanner/desktop/updater"
)

func main() {
	var err error
	switch {
	case len(os.Args) == 3 && os.Args[1] == "keygen":
		err = keygen(os.Args[2])
	case len(os.Args) == 4 && os.Args[1] == "manifest":
		err = manifest(os.Args[2], os.Args[3])
	default:
		err = errors.New("release keygen <file> | release manifest <version> <dir>")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func keygen(path string) error {
	public, private, err := ed25519.GenerateKey(nil)
	if err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer file.Close()
	if _, err := fmt.Fprintln(file, base64.StdEncoding.EncodeToString(private.Seed())); err != nil {
		return err
	}
	fmt.Println(base64.StdEncoding.EncodeToString(public))
	return nil
}

func manifest(version, dir string) error {
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(os.Getenv("LANNER_UPDATER_ED25519_KEY")))
	if err != nil || len(seed) != ed25519.SeedSize {
		return errors.New("LANNER_UPDATER_ED25519_KEY is missing or not a key")
	}
	private := ed25519.NewKeyFromSeed(seed)
	pub, err := os.ReadFile("updater.pub")
	if err != nil {
		return err
	}
	public, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(pub)))
	if err != nil {
		return err
	}
	// Signed with another key, every installed Lanner would refuse it
	if !private.Public().(ed25519.PublicKey).Equal(ed25519.PublicKey(public)) {
		return errors.New("the secret key doesn't belong to updater.pub")
	}
	channel, app := "stable", "com.lanner.stable"
	if strings.Contains(version, "-canary.") {
		channel, app = "canary", "com.lanner.canary"
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*-setup.exe"))
	if len(files) == 0 {
		return errors.New("no installer in " + dir)
	}
	m := updater.Manifest{SchemaVersion: 1, AppID: app, Channel: channel, Version: version, Tag: "v" + version,
		PublishedAt: time.Now().UTC().Truncate(time.Second), NotesMarkdown: strings.TrimSpace(os.Getenv("RELEASE_NOTES"))}
	sums := ""
	for _, path := range files {
		body, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(body)
		name := filepath.Base(path)
		m.Assets = append(m.Assets, updater.Asset{File: name, OS: "windows", Arch: "amd64", Kind: "nsis", Size: int64(len(body)), SHA256: hex.EncodeToString(sum[:])})
		sums += hex.EncodeToString(sum[:]) + "  " + name + "\n"
	}
	raw, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	signature := ed25519.Sign(private, raw)
	if _, err := updater.ReadManifest(raw, signature, public); err != nil {
		return err
	}
	for name, body := range map[string][]byte{"manifest.json": raw, "manifest.json.sig": signature, "SHA256SUMS.txt": []byte(sums)} {
		if err := os.WriteFile(filepath.Join(dir, name), body, 0o644); err != nil {
			return err
		}
	}
	return nil
}
