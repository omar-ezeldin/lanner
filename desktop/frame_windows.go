package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var setAttribute = windows.NewLazySystemDLL("dwmapi.dll").NewProc("DwmSetWindowAttribute")

// frame gives the title bar the colours of the app. Windows 10 knows only light and dark.
func frame(window unsafe.Pointer, bar, text uint32, dark bool) {
	set := func(what uintptr, value uint32) {
		_, _, _ = setAttribute.Call(uintptr(window), what, uintptr(unsafe.Pointer(&value)), 4)
	}
	const immersiveDark, border, caption, captionText = 20, 34, 35, 36
	var on uint32
	if dark {
		on = 1
	}
	set(immersiveDark, on)
	set(caption, bar)
	set(border, bar)
	set(captionText, text)
}
