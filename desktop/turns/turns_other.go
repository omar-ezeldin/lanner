//go:build !windows

package turns

import "sync"

// Only within this program: there is no Lanner for other systems yet.
var signs sync.Map

func put(name string) func() {
	signs.Store(name, true)
	return func() { signs.Delete(name) }
}

func there(name string) bool {
	_, ok := signs.Load(name)
	return ok
}
