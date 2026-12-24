package notify

import (
	"testing"
	"time"
)

func TestSeveralInARowAreHeardOnce(t *testing.T) {
	var turns Turns
	now := time.Now()
	step := func(after time.Duration, chat string, want bool) {
		t.Helper()
		now = now.Add(after)
		if got := turns.Begins("a", chat, now); got != want {
			t.Fatalf("%s after %s: %v", chat, after, got)
		}
	}
	step(0, "x", true)
	step(time.Minute, "x", false)
	step(4*time.Minute, "x", false) // counted from the last one
	step(0, "y", true)
	step(6*time.Minute, "x", true)
	turns.End("a", "x")
	step(time.Second, "x", true)
	step(time.Second, "x", false)
	turns.EndAll()
	step(time.Second, "x", true)
}
