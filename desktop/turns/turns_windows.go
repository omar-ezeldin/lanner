package turns

import "golang.org/x/sys/windows"

func put(name string) func() {
	n, err := windows.UTF16PtrFromString(`Local\` + name)
	if err != nil {
		return nil
	}
	// It may exist already: then there is a handle and an error
	h, _ := windows.CreateMutex(nil, false, n)
	if h == 0 {
		return nil
	}
	return func() { _ = windows.CloseHandle(h) }
}

func there(name string) bool {
	n, err := windows.UTF16PtrFromString(`Local\` + name)
	if err != nil {
		return false
	}
	h, err := windows.OpenMutex(windows.SYNCHRONIZE, false, n)
	if err != nil {
		return false
	}
	_ = windows.CloseHandle(h)
	return true
}
