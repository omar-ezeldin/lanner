package turns

import (
	"strings"
	"testing"
)

func TestTurns(t *testing.T) {
	var s Signs
	const a, b = "+20 100 000 0001", "201000000002"
	if Taken(a) {
		t.Fatal("taken before anybody came")
	}
	s.Set([]string{a, "", "x"})
	if !Taken("201000000001") || Taken(b) || Taken("") {
		t.Fatal("only the first one is taken, however it is written")
	}
	s.Set([]string{a, b})
	s.Set([]string{b})
	if Taken(a) || !Taken(b) {
		t.Fatal("the first one left")
	}
	s.Set(nil)
	if Taken(b) {
		t.Fatal("nobody is left")
	}
	if strings.Contains(name(a), "1000000001") {
		t.Fatal("the number can be read")
	}
}
