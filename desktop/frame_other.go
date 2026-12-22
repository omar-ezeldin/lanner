//go:build !windows

package main

import "unsafe"

func frame(unsafe.Pointer, uint32, uint32, bool) {}
