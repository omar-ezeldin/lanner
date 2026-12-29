package main

import (
	"math"
	"os"
	"runtime"
	"unsafe"

	"github.com/go-ole/go-ole"
	"github.com/omar-ezeldin/lanner/desktop/hush"
	"golang.org/x/sys/windows"
)

var (
	iSessionManager = ole.NewGUID("{77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F}")
	iSessionControl = ole.NewGUID("{BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D}")
	iSimpleVolume   = ole.NewGUID("{87CE5498-68D6-44E5-9215-6DA47EF883D8}")
)

// otherSounds gives the sound of each program on the speaker in use, but not Lanner's own: its window plays the voice
// message in a program of its own, started by this one.
func otherSounds(use func([]hush.Session)) {
	mine := family(uint32(os.Getpid()))
	soundsOf(func(pid uint32) bool { return pid != 0 && !mine[pid] }, use)
}

func soundsOf(wanted func(pid uint32) bool, use func([]hush.Session)) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := ole.CoInitializeEx(0, ole.COINIT_MULTITHREADED); err == nil || err.(*ole.OleError).Code() == 1 {
		defer ole.CoUninitialize()
	}
	devices, err := ole.CreateInstance(deviceEnumerator, iDeviceEnumerator)
	if err != nil {
		return
	}
	defer devices.Release()
	var device, manager, list *ole.IUnknown
	// GetDefaultAudioEndpoint(eRender, eMultimedia)
	if !call(devices, 4, 0, 1, uintptr(unsafe.Pointer(&device))) || device == nil {
		return
	}
	defer device.Release()
	// Activate(IAudioSessionManager2, CLSCTX_ALL)
	if !call(device, 3, uintptr(unsafe.Pointer(iSessionManager)), 23, 0, uintptr(unsafe.Pointer(&manager))) || manager == nil {
		return
	}
	defer manager.Release()
	// GetSessionEnumerator
	if !call(manager, 5, uintptr(unsafe.Pointer(&list))) || list == nil {
		return
	}
	defer list.Release()
	var count int32
	if !call(list, 3, uintptr(unsafe.Pointer(&count))) {
		return
	}
	var out []hush.Session
	for i := range count {
		var plain, control, volume *ole.IUnknown
		if !call(list, 4, uintptr(i), uintptr(unsafe.Pointer(&plain))) || plain == nil {
			continue
		}
		defer plain.Release()
		if !call(plain, 0, uintptr(unsafe.Pointer(iSessionControl)), uintptr(unsafe.Pointer(&control))) || control == nil {
			continue
		}
		defer control.Release()
		if !call(plain, 0, uintptr(unsafe.Pointer(iSimpleVolume)), uintptr(unsafe.Pointer(&volume))) || volume == nil {
			continue
		}
		defer volume.Release()
		var pid uint32
		if !call(control, 14, uintptr(unsafe.Pointer(&pid))) || !wanted(pid) {
			continue
		}
		var state int32
		call(control, 3, uintptr(unsafe.Pointer(&state)))
		name := func(method int) string {
			var text *uint16
			if !call(control, method, uintptr(unsafe.Pointer(&text))) || text == nil {
				return ""
			}
			defer windows.CoTaskMemFree(unsafe.Pointer(text))
			return windows.UTF16PtrToString(text)
		}
		s := hush.Session{ID: name(13), Program: name(12), Playing: state == 1,
			Volume: func() float32 {
				var v float32
				call(volume, 4, uintptr(unsafe.Pointer(&v)))
				return v
			},
			// Go puts the first arguments also where Windows looks for numbers with a point
			Set: func(v float32) { call(volume, 3, uintptr(math.Float32bits(v)), 0) },
		}
		if s.ID != "" {
			out = append(out, s)
		}
	}
	use(out)
}

// family is a program and all that it started, and what those started.
func family(root uint32) map[uint32]bool {
	out := map[uint32]bool{root: true}
	all, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return out
	}
	defer windows.CloseHandle(all)
	parent := map[uint32]uint32{}
	p := windows.ProcessEntry32{Size: uint32(unsafe.Sizeof(windows.ProcessEntry32{}))}
	for err = windows.Process32First(all, &p); err == nil; err = windows.Process32Next(all, &p) {
		parent[p.ProcessID] = p.ParentProcessID
	}
	for grew := true; grew; {
		grew = false
		for pid, from := range parent {
			if out[from] && !out[pid] {
				out[pid], grew = true, true
			}
		}
	}
	return out
}
