package main

import (
	"sync"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/w32"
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

var (
	emblems  sync.Mutex
	emblemOn [2]w32.HICON
)

// emblem gives a window its icon: the large one is in the taskbar, which has the colour of Windows; the small one in the
// title bar and in the list of windows, which have the colour of apps.
func emblem(window unsafe.Pointer, light, dark []byte) {
	emblems.Lock()
	defer emblems.Unlock()
	pick := func(isDark bool) []byte {
		if isDark {
			return dark
		}
		return light
	}
	big, err := w32.CreateLargeHIconFromImage(pick(w32.IsSystemCurrentlyDarkMode()))
	if err != nil {
		return
	}
	small, err := w32.CreateSmallHIconFromImage(pick(w32.IsCurrentlyDarkMode()))
	if err != nil {
		w32.DestroyIcon(big)
		return
	}
	hwnd := uintptr(window)
	w32.SendMessage(hwnd, w32.WM_SETICON, w32.ICON_BIG, uintptr(big))
	w32.SendMessage(hwnd, w32.WM_SETICON, w32.ICON_SMALL, uintptr(small))
	for _, old := range emblemOn {
		if old != 0 {
			w32.DestroyIcon(old)
		}
	}
	emblemOn = [2]w32.HICON{big, small}
}
