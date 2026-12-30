// Package sqlite opens the per-account databases. The driver is plain Go, so the
// Windows app builds on any computer without a C compiler. FTS5 is in it.
package sqlite

import (
	"database/sql"
	"net/url"
	"path/filepath"

	_ "modernc.org/sqlite"
)

// Open sets the pragmas on every connection of the pool, not only on the first one.
func Open(path string) (*sql.DB, error) { return open(path, "NORMAL") }

// OpenSafe is for what can't be asked for again: a commit is on the disk when it returns, also if the power goes.
func OpenSafe(path string) (*sql.DB, error) { return open(path, "FULL") }

func open(path, sync string) (*sql.DB, error) {
	params := url.Values{"_pragma": {
		"busy_timeout(5000)", "journal_mode(WAL)", "synchronous(" + sync + ")", "foreign_keys(1)",
		"temp_store(MEMORY)", "cache_size(-16000)",
	}}
	// A transaction that reads first and writes later would fail at once when another one writes
	params.Set("_txlock", "immediate")
	return sql.Open("sqlite", "file:"+(&url.URL{Path: filepath.ToSlash(path)}).EscapedPath()+"?"+params.Encode())
}
