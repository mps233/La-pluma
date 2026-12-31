package maacore

import (
	"fmt"
	"runtime"
	"sync"
	"sync/atomic"
	"unsafe"

	"github.com/ebitengine/purego"
)

type libraryHandle interface {
	sym(name string) (uintptr, error)
	close() error
}

// CallbackFunc receives decoded MaaCore callback messages.
type CallbackFunc func(msg MessageID, detailsJSON string)

// API abstracts MaaCore's C ABI so Session and Core can be tested deterministically
// without loading a real native shared library.
type API interface {
	SetUserDir(path string) bool
	LoadResource(path string) bool
	SetStaticOption(key StaticOptionKey, value string) bool
	CreateEx(cb CallbackFunc) (uintptr, func(), error)
	Destroy(handle uintptr)
	SetInstanceOption(handle uintptr, key InstanceOptionKey, value string) bool
	AppendTask(handle uintptr, taskType, paramsJSON string) TaskID
	SetTaskParams(handle uintptr, id TaskID, paramsJSON string) bool
	Start(handle uintptr) bool
	Stop(handle uintptr) bool
	Running(handle uintptr) bool
	Connected(handle uintptr) bool
	BackToHome(handle uintptr) bool
	AsyncConnect(handle uintptr, adbPath, address, config string, block bool) AsyncID
	GetVersion() string
	Close() error
}

// ImageAPI is an optional extension implemented by nativeAPI for reading MaaCore's
// cached in-memory PNG screenshot without invoking an external adb screencap process.
type ImageAPI interface {
	GetImage(handle uintptr) ([]byte, bool)
}

// ConnectionExtrasAPI is an optional extension implemented by nativeAPI for passing
// process-level connection extras JSON (MuMuEmulator12, WSA, ARPS, MaaFw, etc.).
type ConnectionExtrasAPI interface {
	SetConnectionExtras(name, extrasJSON string) bool
}

// ScreencapReleaseAPI is an optional extension implemented by nativeAPI for releasing
// macOS ScreenCaptureKit streams after a task batch completes (MaaCore v6.23.4+).
type ScreencapReleaseAPI interface {
	ReleaseScreencap(handle uintptr) bool
}

// EvalOCRAPI is an optional extension implemented by nativeAPI for offline OCR
// compatibility evaluation (MaaCore v6.24.0+).
type EvalOCRAPI interface {
	EvalOCR(requestJSON string, cb CallbackFunc) (bool, error)
}

// Global callback registry so purego.NewCallback is only allocated once per process.
var (
	callbackOnce sync.Once
	callbackPtr  uintptr
	callbackMu   sync.RWMutex
	callbackMap  = map[uintptr]CallbackFunc{}
	callbackSeq  atomic.Uintptr
)

func globalCallbackPtr() uintptr {
	callbackOnce.Do(func() {
		callbackPtr = purego.NewCallback(func(msg int32, details *byte, customArg uintptr) uintptr {
			callbackMu.RLock()
			fn := callbackMap[customArg]
			callbackMu.RUnlock()
			if fn != nil {
				fn(MessageID(msg), cStringToGo(details))
			}
			return 0
		})
	})
	return callbackPtr
}

func registerCallback(fn CallbackFunc) (uintptr, func()) {
	token := callbackSeq.Add(1)
	callbackMu.Lock()
	callbackMap[token] = fn
	callbackMu.Unlock()
	var once sync.Once
	unregister := func() {
		once.Do(func() {
			callbackMu.Lock()
			delete(callbackMap, token)
			callbackMu.Unlock()
		})
	}
	return token, unregister
}

func cStr(s string) (*byte, []byte) {
	buf := make([]byte, len(s)+1)
	copy(buf, s)
	return &buf[0], buf
}

func cStringToGo(p *byte) string {
	if p == nil {
		return ""
	}
	const maxLen = 16 * 1024 * 1024
	var buf []byte
	ptr := unsafe.Pointer(p)
	for i := 0; i < maxLen; i++ {
		b := *(*byte)(unsafe.Add(ptr, i))
		if b == 0 {
			break
		}
		buf = append(buf, b)
	}
	return string(buf)
}

type nativeAPI struct {
	lib libraryHandle

	setUserDir          func(path *byte) uint8
	loadResource        func(path *byte) uint8
	setStaticOption     func(key int32, value *byte) uint8
	createEx            func(cb uintptr, customArg uintptr) uintptr
	destroy             func(handle uintptr)
	setInstanceOption   func(handle uintptr, key int32, value *byte) uint8
	appendTask          func(handle uintptr, taskType *byte, params *byte) int32
	setTaskParams       func(handle uintptr, id int32, params *byte) uint8
	start               func(handle uintptr) uint8
	stop                func(handle uintptr) uint8
	running             func(handle uintptr) uint8
	connected           func(handle uintptr) uint8
	backToHome          func(handle uintptr) uint8
	asyncConnect        func(handle uintptr, adbPath *byte, address *byte, config *byte, block uint8) int32
	setConnectionExtras func(name *byte, extras *byte)
	releaseScreencap    func(handle uintptr) uint8
	evalOcr             func(requestJSON *byte, cb uintptr, customArg uintptr) uint8
	getVersion          func() *byte
	getImage            func(handle uintptr, buff *byte, buffSize uint64) uint64
}

func loadNativeAPI(path string) (*nativeAPI, error) {
	lib, err := openNativeLibrary(path)
	if err != nil {
		return nil, err
	}
	api := &nativeAPI{lib: lib}
	bind := func(name string, fptr any) error {
		ptr, symErr := lib.sym(name)
		if symErr != nil {
			return symErr
		}
		purego.RegisterFunc(fptr, ptr)
		return nil
	}
	bindings := []struct {
		name string
		fptr any
	}{
		{"AsstSetUserDir", &api.setUserDir},
		{"AsstLoadResource", &api.loadResource},
		{"AsstSetStaticOption", &api.setStaticOption},
		{"AsstCreateEx", &api.createEx},
		{"AsstDestroy", &api.destroy},
		{"AsstSetInstanceOption", &api.setInstanceOption},
		{"AsstAppendTask", &api.appendTask},
		{"AsstSetTaskParams", &api.setTaskParams},
		{"AsstStart", &api.start},
		{"AsstStop", &api.stop},
		{"AsstRunning", &api.running},
		{"AsstConnected", &api.connected},
		{"AsstBackToHome", &api.backToHome},
		{"AsstAsyncConnect", &api.asyncConnect},
		{"AsstGetVersion", &api.getVersion},
	}
	for _, b := range bindings {
		if err := bind(b.name, b.fptr); err != nil {
			_ = lib.close()
			return nil, fmt.Errorf("maacore: bind %s: %w", b.name, err)
		}
	}
	// Optional symbols (present in newer MaaCore releases).
	_ = bind("AsstGetImage", &api.getImage)
	_ = bind("AsstSetConnectionExtras", &api.setConnectionExtras)
	_ = bind("AsstReleaseScreencap", &api.releaseScreencap)
	_ = bind("AsstEvalOcr", &api.evalOcr)
	return api, nil
}

func (a *nativeAPI) SetUserDir(path string) bool {
	p, buf := cStr(path)
	ret := a.setUserDir(p) != 0
	runtime.KeepAlive(buf)
	return ret
}

func (a *nativeAPI) LoadResource(path string) bool {
	p, buf := cStr(path)
	ret := a.loadResource(p) != 0
	runtime.KeepAlive(buf)
	return ret
}

func (a *nativeAPI) SetStaticOption(key StaticOptionKey, value string) bool {
	p, buf := cStr(value)
	ret := a.setStaticOption(int32(key), p) != 0
	runtime.KeepAlive(buf)
	return ret
}

func (a *nativeAPI) CreateEx(cb CallbackFunc) (uintptr, func(), error) {
	token, unregister := registerCallback(cb)
	handle := a.createEx(globalCallbackPtr(), token)
	if handle == 0 {
		unregister()
		return 0, nil, fmt.Errorf("maacore: AsstCreateEx returned null: %w", ErrRejected)
	}
	return handle, unregister, nil
}

func (a *nativeAPI) Destroy(handle uintptr) {
	if handle != 0 {
		a.destroy(handle)
	}
}

func (a *nativeAPI) SetInstanceOption(handle uintptr, key InstanceOptionKey, value string) bool {
	p, buf := cStr(value)
	ret := a.setInstanceOption(handle, int32(key), p) != 0
	runtime.KeepAlive(buf)
	return ret
}

func (a *nativeAPI) AppendTask(handle uintptr, taskType, paramsJSON string) TaskID {
	t, tBuf := cStr(taskType)
	p, pBuf := cStr(paramsJSON)
	id := TaskID(a.appendTask(handle, t, p))
	runtime.KeepAlive(tBuf)
	runtime.KeepAlive(pBuf)
	return id
}

func (a *nativeAPI) SetTaskParams(handle uintptr, id TaskID, paramsJSON string) bool {
	p, pBuf := cStr(paramsJSON)
	ret := a.setTaskParams(handle, int32(id), p) != 0
	runtime.KeepAlive(pBuf)
	return ret
}

func (a *nativeAPI) Start(handle uintptr) bool {
	return a.start(handle) != 0
}

func (a *nativeAPI) Stop(handle uintptr) bool {
	return a.stop(handle) != 0
}

func (a *nativeAPI) Running(handle uintptr) bool {
	return a.running(handle) != 0
}

func (a *nativeAPI) Connected(handle uintptr) bool {
	return a.connected(handle) != 0
}

func (a *nativeAPI) BackToHome(handle uintptr) bool {
	return a.backToHome(handle) != 0
}

func (a *nativeAPI) AsyncConnect(handle uintptr, adbPath, address, config string, block bool) AsyncID {
	adbPtr, adbBuf := cStr(adbPath)
	addrPtr, addrBuf := cStr(address)
	cfgPtr, cfgBuf := cStr(config)
	var b uint8
	if block {
		b = 1
	}
	id := AsyncID(a.asyncConnect(handle, adbPtr, addrPtr, cfgPtr, b))
	runtime.KeepAlive(adbBuf)
	runtime.KeepAlive(addrBuf)
	runtime.KeepAlive(cfgBuf)
	return id
}

func (a *nativeAPI) SetConnectionExtras(name, extrasJSON string) bool {
	if a == nil || a.setConnectionExtras == nil {
		return false
	}
	nPtr, nBuf := cStr(name)
	ePtr, eBuf := cStr(extrasJSON)
	a.setConnectionExtras(nPtr, ePtr)
	runtime.KeepAlive(nBuf)
	runtime.KeepAlive(eBuf)
	return true
}

func (a *nativeAPI) ReleaseScreencap(handle uintptr) bool {
	if a == nil || a.releaseScreencap == nil || handle == 0 {
		return false
	}
	return a.releaseScreencap(handle) != 0
}

func (a *nativeAPI) EvalOCR(requestJSON string, cb CallbackFunc) (bool, error) {
	if a == nil || a.evalOcr == nil {
		return false, ErrUnsupportedSymbol
	}
	var token uintptr
	var unregister func()
	if cb != nil {
		token, unregister = registerCallback(cb)
		defer unregister()
	}
	reqPtr, reqBuf := cStr(requestJSON)
	var cbPtr uintptr
	if cb != nil {
		cbPtr = globalCallbackPtr()
	}
	ok := a.evalOcr(reqPtr, cbPtr, token) != 0
	runtime.KeepAlive(reqBuf)
	return ok, nil
}

func (a *nativeAPI) GetVersion() string {
	return cStringToGo(a.getVersion())
}

const maxNativeImageBytes = 8 * 1024 * 1024

var imageBufPool = sync.Pool{
	New: func() any {
		buf := make([]byte, maxNativeImageBytes)
		return &buf
	},
}

func (a *nativeAPI) GetImage(handle uintptr) ([]byte, bool) {
	if a == nil || a.getImage == nil || handle == 0 {
		return nil, false
	}
	bp := imageBufPool.Get().(*[]byte)
	buf := *bp
	defer imageBufPool.Put(bp)
	n := a.getImage(handle, &buf[0], uint64(len(buf)))
	runtime.KeepAlive(buf)
	if n == 0 || n == ^uint64(0) || n > uint64(len(buf)) {
		return nil, false
	}
	out := make([]byte, n)
	copy(out, buf[:n])
	return out, true
}

func (a *nativeAPI) Close() error {
	if a == nil || a.lib == nil {
		return nil
	}
	err := a.lib.close()
	a.lib = nil
	return err
}
