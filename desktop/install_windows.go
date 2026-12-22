package main

import (
	"os/exec"
	"syscall"
)

// install starts the quiet installer on its own feet: it waits for this program to
// end, replaces it, and starts it again if that was asked for.
func install(path string, restart bool) error {
	args := []string{"/S"}
	if restart {
		args = append(args, "/RESTART")
	}
	cmd := exec.Command(path, args...)
	const detachedProcess, newProcessGroup = 0x00000008, 0x00000200
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: detachedProcess | newProcessGroup}
	return cmd.Start()
}
