package main

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/w32"
)

func TestEveryIconIsThere(t *testing.T) {
	for _, canary := range []bool{false, true} {
		for _, dark := range []bool{false, true} {
			for _, name := range []string{"tray", "tray-new", "window"} {
				raw := (&background{canary: canary}).icon(name, dark)
				small, err := w32.CreateSmallHIconFromImage(raw)
				if err != nil || small == 0 {
					t.Fatalf("%s, canary %v, dark %v: %v", name, canary, dark, err)
				}
				large, err := w32.CreateLargeHIconFromImage(raw)
				if err != nil || large == 0 {
					t.Fatalf("%s, canary %v, dark %v: %v", name, canary, dark, err)
				}
				w32.DestroyIcon(small)
				w32.DestroyIcon(large)
			}
		}
	}
}
