package main

import (
	"encoding/binary"
	"os"
	"testing"
	"time"
	"unsafe"

	"github.com/omar-ezeldin/lanner/desktop/hush"
)

// Touches only its own sound, which is silence.
func TestTheVolumeOfASession(t *testing.T) {
	wav := make([]byte, 44+48000*2*3)
	copy(wav, "RIFF")
	copy(wav[8:], "WAVEfmt ")
	copy(wav[36:], "data")
	for at, v := range map[int]uint32{4: uint32(len(wav) - 8), 16: 16, 20: 1 | 1<<16, 24: 48000, 28: 96000, 32: 2 | 16<<16, 40: uint32(len(wav) - 44)} {
		binary.LittleEndian.PutUint32(wav[at:], v)
	}
	if ok, _, _ := playSound.Call(uintptr(unsafe.Pointer(&wav[0])), 0, 0x1|0x2|0x4); ok == 0 {
		t.Skip("no sound here")
	}
	defer playSound.Call(0, 0, 0)
	time.Sleep(700 * time.Millisecond)
	mine := func(pid uint32) bool { return pid == uint32(os.Getpid()) }
	found := 0
	soundsOf(mine, func(all []hush.Session) {
		for _, s := range all {
			found++
			before := s.Volume()
			s.Set(before * 0.2)
			low := s.Volume()
			s.Set(before)
			if s.Program == "" || !s.Playing || low < before*0.19 || low > before*0.21 || s.Volume() != before {
				t.Errorf("playing %v, from %v to %v and back to %v", s.Playing, before, low, s.Volume())
			}
		}
	})
	if found == 0 {
		t.Fatal("its own sound wasn't found")
	}
	otherSounds(func(all []hush.Session) {
		for _, s := range all {
			t.Logf("another program: playing %v, %.2f", s.Playing, s.Volume())
		}
	})
	if !family(uint32(os.Getppid()))[uint32(os.Getpid())] {
		t.Error("not in its parent's family")
	}
}
