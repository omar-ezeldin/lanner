//go:build !windows

package main

func speaker() (name string, bluetooth bool) { return "", false }

func chime() {}
