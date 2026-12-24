//go:build race

package store

// The race detector makes everything about ten times slower.
const slower = 10
