package main

import (
	_ "embed"
	"runtime"
	"strings"
	"syscall"
	"unsafe"

	"github.com/go-ole/go-ole"
	"golang.org/x/sys/windows"
)

var (
	deviceEnumerator  = ole.NewGUID("{BCDE0395-E52F-467C-8E3D-C4579291692E}")
	iDeviceEnumerator = ole.NewGUID("{A95664D2-9614-4F35-A746-DE8DB63617E6}")
)

//go:embed alert.wav
var alert []byte

var playSound = windows.NewLazySystemDLL("winmm.dll").NewProc("PlaySoundW")

// chime is heard with a notification. The windows of the notifications can't play it: nobody pressed anything in them yet.
func chime() {
	const async, noDefault, memory, system = 0x1, 0x2, 0x4, 0x200000
	_, _, _ = playSound.Call(uintptr(unsafe.Pointer(&alert[0])), 0, async|noDefault|memory|system)
}

type propertyKey struct {
	group windows.GUID
	id    uint32
}

var (
	kindOfDevice = windows.GUID{Data1: 0xa45c254e, Data2: 0xdf1c, Data3: 0x4efd, Data4: [8]byte{0x80, 0x20, 0x67, 0xd1, 0x46, 0xa8, 0x50, 0xe0}}
	audioDevice  = windows.GUID{Data1: 0xb3f8fa53, Data2: 0x0004, Data3: 0x438e, Data4: [8]byte{0x90, 0x03, 0x51, 0xa4, 0x6e, 0x13, 0x9b, 0xfc}}
	friendlyName = propertyKey{kindOfDevice, 14}
	// What it hangs on. Windows' own Bluetooth driver says so in the first two. AMD's stands in between and names
	// itself there; the headphones behind it are in the third.
	hangsOn = []propertyKey{{kindOfDevice, 24}, {audioDevice, 2}, {audioDevice, 39}}
)

type propVariant struct {
	kind uint16
	_    [3]uint16
	text *uint16
	_    uintptr
}

// call runs the n-th method of a COM object.
// What the addresses in args point at must not move while Windows writes there: uintptrescapes sees to that.
//
//go:uintptrescapes
func call(it *ole.IUnknown, n int, args ...uintptr) bool {
	methods := (*[20]uintptr)(unsafe.Pointer(it.RawVTable))
	hr, _, _ := syscall.SyscallN(methods[n], append([]uintptr{uintptr(unsafe.Pointer(it))}, args...)...)
	return int32(hr) >= 0
}

// speaker is where Windows plays sound now. Bluetooth is late, and Windows doesn't say by how much.
func speaker() (name string, bluetooth bool) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := ole.CoInitializeEx(0, ole.COINIT_MULTITHREADED); err == nil || err.(*ole.OleError).Code() == 1 {
		defer ole.CoUninitialize()
	}
	all, err := ole.CreateInstance(deviceEnumerator, iDeviceEnumerator)
	if err != nil {
		return "", false
	}
	defer all.Release()
	var device, about *ole.IUnknown
	// GetDefaultAudioEndpoint(eRender, eMultimedia)
	if !call(all, 4, 0, 1, uintptr(unsafe.Pointer(&device))) || device == nil {
		return "", false
	}
	defer device.Release()
	// OpenPropertyStore(STGM_READ)
	if !call(device, 4, 0, uintptr(unsafe.Pointer(&about))) || about == nil {
		return "", false
	}
	defer about.Release()
	read := func(key propertyKey) string {
		var v propVariant
		if !call(about, 5, uintptr(unsafe.Pointer(&key)), uintptr(unsafe.Pointer(&v))) || v.kind != 31 || v.text == nil {
			return ""
		}
		defer windows.CoTaskMemFree(unsafe.Pointer(v.text))
		return windows.UTF16PtrToString(v.text)
	}
	for _, key := range hangsOn {
		bluetooth = bluetooth || strings.HasPrefix(strings.ToUpper(strings.TrimPrefix(read(key), "{1}.")), "BTH")
	}
	return read(friendlyName), bluetooth
}
