package wa

import (
	"os"
	"testing"
	"time"
)

// What a connection starts for the whole database is waited for when the account closes, and nothing writes after that.
func TestNothingWritesAfterClosing(t *testing.T) {
	m, acc, _ := linkedPhone(t)
	if !acc.begin() {
		t.Fatal("an open account takes work")
	}
	closed := make(chan error, 1)
	go func() { closed <- m.Close() }()
	select {
	case <-closed:
		t.Fatal("closed in the middle of the work")
	case <-time.After(150 * time.Millisecond):
	}
	acc.work.Done()
	if err := <-closed; err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(acc.dir); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(acc.dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if m.settle(acc) {
		t.Fatal("names are written into a closed account")
	}
	m.askOnce(acc)
	if left, _ := os.ReadDir(acc.dir); len(left) != 0 {
		t.Fatalf("written after closing: %v", left)
	}
}
