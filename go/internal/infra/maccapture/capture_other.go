//go:build !darwin

package maccapture

import (
	"context"
	"io"

	"github.com/mps233/la-pluma/go/internal/infra/scrcpy"
)

// Session is a stub on non-macOS platforms.
type Session struct{}

// HasScreenRecordingPermission always returns false on non-macOS platforms.
func HasScreenRecordingPermission() bool { return false }

// RequestScreenRecordingPermission always returns false on non-macOS platforms.
func RequestScreenRecordingPermission() bool { return false }

// Start always returns ErrUnsupported on non-macOS platforms.
func Start(_ context.Context, _ Options) (*Session, error) {
	return nil, ErrUnsupported
}

func (s *Session) ReadVideoPacket() (scrcpy.PacketHeader, []byte, error) {
	return scrcpy.PacketHeader{}, nil, io.EOF
}

func (s *Session) FrameSize() (int, int)  { return 0, 0 }
func (s *Session) WindowSize() (int, int) { return 0, 0 }
func (s *Session) ResetVideo() error      { return ErrUnsupported }
func (s *Session) Close() error           { return nil }
