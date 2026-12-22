//go:build !windows

package main

import "errors"

func install(string, bool) error {
	return errors.New("updates by themselves work on Windows only so far")
}
