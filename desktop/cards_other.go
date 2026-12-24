//go:build !windows

package main

import "github.com/wailsapp/wails/v3/pkg/application"

const cardStyle = 0

func welcome() bool { return true }

func reveal(window *application.WebviewWindow) { window.Show() }

func front(window *application.WebviewWindow) { window.Focus() }
