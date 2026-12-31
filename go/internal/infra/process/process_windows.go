//go:build windows

package process

import (
	"os"
	"os/exec"
	"syscall"
)

const (
	createNewProcessGroup = 0x00000200
	createNoWindow        = 0x08000000
)

// HideWindow prevents Windows GUI builds (-H=windowsgui) from flashing a black
// console window whenever spawning console executables such as adb.exe or git.exe.
func HideWindow(cmd *exec.Cmd) {
	if cmd == nil {
		return
	}
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	cmd.SysProcAttr.CreationFlags |= createNoWindow
}

func configure(cmd *exec.Cmd, detached bool) {
	HideWindow(cmd)
	if detached {
		cmd.SysProcAttr.CreationFlags |= createNewProcessGroup
	}
}

func signalProcess(cmd *exec.Cmd, detached bool, signal os.Signal) error {
	if cmd == nil || cmd.Process == nil {
		return os.ErrProcessDone
	}
	// Windows has no SIGTERM. The console control path is handled by the
	// caller; a terminate here is a hard stop.
	return cmd.Process.Kill()
}

func killProcess(cmd *exec.Cmd, detached bool) error {
	if cmd == nil || cmd.Process == nil {
		return os.ErrProcessDone
	}
	return cmd.Process.Kill()
}
func terminationSignal() os.Signal { return os.Interrupt }
