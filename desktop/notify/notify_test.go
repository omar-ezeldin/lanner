package notify

import (
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestOneAtOnceThenACount(t *testing.T) {
	var mu sync.Mutex
	var got []string
	quiet := false
	g := Group{Every: 40 * time.Millisecond, Quiet: func() bool { mu.Lock(); defer mu.Unlock(); return quiet },
		Send: func(n Note) { mu.Lock(); got = append(got, n.Chat+" "+n.Text); mu.Unlock() }}
	for i := range 30 {
		g.Add(Note{Chat: "a", Text: fmt.Sprint(i)})
	}
	g.Add(Note{Chat: "b", Text: "x"})
	all := func() string { mu.Lock(); defer mu.Unlock(); return strings.Join(got, "|") }
	if all() != "a 0|b x" {
		t.Fatal(all())
	}
	time.Sleep(60 * time.Millisecond)
	if all() != "a 0|b x|a 29 new messages\n29" {
		t.Fatal(all())
	}
	// Somebody came back to the window before the count was shown
	g.Add(Note{Chat: "a", Text: "late"})
	mu.Lock()
	quiet = true
	mu.Unlock()
	time.Sleep(100 * time.Millisecond)
	if strings.Contains(all(), "late") {
		t.Fatal(all())
	}
}
