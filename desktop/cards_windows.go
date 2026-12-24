package main

import (
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/sys/windows"
)

// Above the others, not in the taskbar or Alt+Tab, not made active by a click, and nothing behind the page.
const cardStyle = 0x00000008 | 0x00000080 | 0x08000000 | 0x00200000

var (
	userState    = windows.NewLazySystemDLL("shell32.dll").NewProc("SHQueryUserNotificationState")
	wnfState     = windows.NewLazySystemDLL("ntdll.dll").NewProc("NtQueryWnfStateData")
	setWindowPos = windows.NewLazySystemDLL("user32.dll").NewProc("SetWindowPos")
	sendInput    = windows.NewLazySystemDLL("user32.dll").NewProc("SendInput")
)

// welcome says whether a notification may come up now: no full screen game or film, no presentation, no Do not disturb.
func welcome() bool {
	var state uint32
	const accepts, app = 5, 7
	if r, _, _ := userState.Call(uintptr(unsafe.Pointer(&state))); r == 0 && state != accepts && state != app {
		return false
	}
	// Do not disturb has no public question. Where this one isn't answered it counts as off
	name := uint64(0x0D83063EA3BF1C75)
	var stamp, mode uint32
	size := uint32(4)
	if wnfState.Find() == nil {
		r, _, _ := wnfState.Call(uintptr(unsafe.Pointer(&name)), 0, 0, uintptr(unsafe.Pointer(&stamp)),
			uintptr(unsafe.Pointer(&mode)), uintptr(unsafe.Pointer(&size)))
		return r != 0 || size != 4 || mode == 0
	}
	return true
}

// reveal shows the window and leaves the keyboard where it is.
func reveal(window *application.WebviewWindow) {
	application.InvokeSync(func() {
		const noSize, noMove, noActivate, showWindow = 0x1, 0x2, 0x10, 0x40
		topmost := ^uintptr(0)
		_, _, _ = setWindowPos.Call(uintptr(window.NativeWindow()), topmost, 0, 0, 0, 0, noSize|noMove|noActivate|showWindow)
	})
	window.Show()
}

// front brings the window before all others, with the keyboard. Windows allows that only to the program that got the
// last input, and a press on a notification goes to the browser part, a program of its own: Lanner would stay behind.
// So Lanner first makes an input itself, a mouse that doesn't move.
func front(window *application.WebviewWindow) {
	application.InvokeSync(func() {
		var still [40]byte // INPUT of the kind mouse, all of it nothing
		_, _, _ = sendInput.Call(1, uintptr(unsafe.Pointer(&still)), unsafe.Sizeof(still))
	})
	window.Focus()
}
