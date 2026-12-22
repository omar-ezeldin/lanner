package main

import "golang.org/x/sys/windows"

// openFile starts the program Windows has for the file. The path is Lanner's own, its kind was checked.
func openFile(path string) error {
	file, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	verb, _ := windows.UTF16PtrFromString("open")
	return windows.ShellExecute(0, verb, file, nil, nil, windows.SW_SHOWNORMAL)
}
