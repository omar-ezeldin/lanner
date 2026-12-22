// Package turns settles who notifies when Lanner and Lanner Canary run side by side with the same WhatsApp account.
//
// Lanner puts up a sign for each account it notifies for; Canary looks for it and stays silent. A sign goes with
// the program, also when that crashes, so a message is never missed because of an old one.
package turns

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"sync"
)

// name of an account's sign. Every program of this user can see it, so the number isn't in it.
func name(number string) string {
	digits := strings.Map(func(r rune) rune {
		if r < '0' || r > '9' {
			return -1
		}
		return r
	}, number)
	if digits == "" {
		return ""
	}
	sum := sha256.Sum256([]byte("lanner notifies " + digits))
	return "com.lanner.stable.notifies." + hex.EncodeToString(sum[:12])
}

// Signs are the ones this program has up.
type Signs struct {
	mu sync.Mutex
	up map[string]func()
}

// Set puts up a sign for each of these numbers and takes the others down.
func (s *Signs) Set(numbers []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	want := map[string]bool{}
	for _, number := range numbers {
		n := name(number)
		if n == "" {
			continue
		}
		want[n] = true
		if s.up[n] != nil {
			continue
		}
		if down := put(n); down != nil {
			if s.up == nil {
				s.up = map[string]func(){}
			}
			s.up[n] = down
		}
	}
	for n, down := range s.up {
		if !want[n] {
			down()
			delete(s.up, n)
		}
	}
}

// Taken says whether Lanner notifies for this number now.
func Taken(number string) bool {
	n := name(number)
	return n != "" && there(n)
}
