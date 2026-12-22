package handover

import "os"

// mark is what a browser leaves too: Office opens such files protected, and SmartScreen looks at programs.
func mark(path string) {
	_ = os.WriteFile(path+":Zone.Identifier", []byte("[ZoneTransfer]\r\nZoneId=3\r\n"), 0o600)
}
