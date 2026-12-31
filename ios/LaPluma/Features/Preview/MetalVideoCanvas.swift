import LaPlumaCore
import os
import SwiftUI
#if canImport(WebRTC)
@preconcurrency import WebRTC
#endif

@MainActor
private func mapVideoPoint(
    session: WebRTCPreviewSession,
    point: CGPoint,
    size: CGSize,
    requireInside: Bool
) -> MappedTouchPoint? {
    let target = TouchCoordinateMapper.resolveTargetSize(
        deviceWidth: session.deviceWidth,
        deviceHeight: session.deviceHeight,
        videoWidth: session.videoWidth,
        videoHeight: session.videoHeight
    )
    return TouchCoordinateMapper.mapPoint(
        localX: point.x,
        localY: point.y,
        containerWidth: size.width,
        containerHeight: size.height,
        videoWidth: Double(session.videoWidth),
        videoHeight: Double(session.videoHeight),
        targetWidth: target.width,
        targetHeight: target.height,
        requireInside: requireInside
    )
}

@MainActor
private func sendMappedTouch(
    session: WebRTCPreviewSession,
    action: Int,
    pointerID: Int,
    point: CGPoint,
    size: CGSize
) {
    guard let mapped = mapVideoPoint(session: session, point: point, size: size, requireInside: action == 0) else { return }
    session.sendTouch(
        action: action,
        pointerID: pointerID,
        x: mapped.x,
        y: mapped.y,
        width: mapped.width,
        height: mapped.height
    )
}

@MainActor
private func updateSessionVideoSize(session: WebRTCPreviewSession, width: Int, height: Int) {
    if width > 0, height > 0 {
        session.videoWidth = width
        session.videoHeight = height
    }
}

#if os(iOS)

struct MetalVideoCanvas: UIViewRepresentable {
    let session: WebRTCPreviewSession
    #if canImport(WebRTC)
    private let track: RTCVideoTrack?
    #endif

    init(session: WebRTCPreviewSession) {
        self.session = session
        #if canImport(WebRTC)
        self.track = session.remoteVideoTrack
        #endif
    }

    func makeUIView(context: Context) -> VideoTouchContainerView {
        let view = VideoTouchContainerView()
        view.onTouch = { action, pointerID, point, size in
            sendMappedTouch(session: session, action: action, pointerID: pointerID, point: point, size: size)
        }
        view.onVideoSizeChanged = { width, height in
            updateSessionVideoSize(session: session, width: width, height: height)
        }
        #if canImport(WebRTC)
        view.attach(track: track)
        #endif
        return view
    }

    func updateUIView(_ uiView: VideoTouchContainerView, context: Context) {
        #if canImport(WebRTC)
        uiView.attach(track: track)
        #endif
    }

    static func dismantleUIView(_ uiView: VideoTouchContainerView, coordinator: ()) {
        #if canImport(WebRTC)
        uiView.attach(track: nil)
        #endif
    }
}

final class VideoTouchContainerView: UIView {
    var onTouch: ((Int, Int, CGPoint, CGSize) -> Void)?
    var onVideoSizeChanged: ((Int, Int) -> Void)?

    #if canImport(WebRTC)
    private let videoView = RTCMTLVideoView(frame: .zero)
    private var currentTrack: RTCVideoTrack?
    #endif
    private var pointerIDs: [ObjectIdentifier: Int] = [:]
    private var nextPointerID = 1

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        isMultipleTouchEnabled = true
        #if canImport(WebRTC)
        videoView.videoContentMode = .scaleAspectFit
        videoView.delegate = self
        videoView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(videoView)
        NSLayoutConstraint.activate([
            videoView.leadingAnchor.constraint(equalTo: leadingAnchor),
            videoView.trailingAnchor.constraint(equalTo: trailingAnchor),
            videoView.topAnchor.constraint(equalTo: topAnchor),
            videoView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
        #endif
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    #if canImport(WebRTC)
    func attach(track: RTCVideoTrack?) {
        guard currentTrack !== track else { return }
        currentTrack?.remove(videoView)
        currentTrack = track
        track?.add(videoView)
    }
    #endif

    private var pausedScrollView: UIScrollView?

    private func setEnclosingScrollEnabled(_ enabled: Bool) {
        if !enabled {
            if pausedScrollView == nil {
                var current = superview
                while let view = current {
                    if let sv = view as? UIScrollView, sv.isScrollEnabled {
                        sv.isScrollEnabled = false
                        pausedScrollView = sv
                        break
                    }
                    current = view.superview
                }
            }
        } else if let sv = pausedScrollView {
            sv.isScrollEnabled = true
            pausedScrollView = nil
        }
    }

    override func willMove(toWindow newWindow: UIWindow?) {
        if newWindow == nil {
            setEnclosingScrollEnabled(true)
        }
        super.willMove(toWindow: newWindow)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        setEnclosingScrollEnabled(false)
        for touch in touches {
            let pid = nextPointerID
            nextPointerID += 1
            pointerIDs[ObjectIdentifier(touch)] = pid
            onTouch?(0, pid, touch.location(in: self), bounds.size)
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        for touch in touches {
            guard let pid = pointerIDs[ObjectIdentifier(touch)] else { continue }
            onTouch?(2, pid, touch.location(in: self), bounds.size)
        }
    }

    private func finishTouches(_ touches: Set<UITouch>, action: Int) {
        for touch in touches {
            guard let pid = pointerIDs.removeValue(forKey: ObjectIdentifier(touch)) else { continue }
            onTouch?(action, pid, touch.location(in: self), bounds.size)
        }
        if pointerIDs.isEmpty {
            setEnclosingScrollEnabled(true)
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        finishTouches(touches, action: 1)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        finishTouches(touches, action: 3)
    }
}

#if canImport(WebRTC)
extension VideoTouchContainerView: RTCVideoViewDelegate {
    nonisolated func videoView(_ videoView: any RTCVideoRenderer, didChangeVideoSize size: CGSize) {
        let w = Int(size.width.rounded())
        let h = Int(size.height.rounded())
        Task { @MainActor [weak self] in
            self?.onVideoSizeChanged?(w, h)
        }
    }
}
#endif

#elseif os(macOS)

struct MetalVideoCanvas: NSViewRepresentable {
    let session: WebRTCPreviewSession
    #if canImport(WebRTC)
    private let track: RTCVideoTrack?
    #endif
    private let videoWidth: Int
    private let videoHeight: Int

    init(session: WebRTCPreviewSession) {
        self.session = session
        #if canImport(WebRTC)
        self.track = session.remoteVideoTrack
        #endif
        self.videoWidth = session.videoWidth
        self.videoHeight = session.videoHeight
    }

    func makeNSView(context: Context) -> MacVideoTouchContainerView {
        let view = MacVideoTouchContainerView()
        view.onTouch = { action, pointerID, point, size in
            sendMappedTouch(session: session, action: action, pointerID: pointerID, point: point, size: size)
        }
        view.onScroll = { deltaX, deltaY, point, size in
            guard let mapped = mapVideoPoint(session: session, point: point, size: size, requireInside: true) else { return }
            session.sendScroll(
                x: mapped.x,
                y: mapped.y,
                hScroll: deltaX,
                vScroll: deltaY,
                width: mapped.width,
                height: mapped.height
            )
        }
        view.updateVideoSize(width: videoWidth, height: videoHeight)
        view.onVideoSizeChanged = { width, height in
            updateSessionVideoSize(session: session, width: width, height: height)
        }
        #if canImport(WebRTC)
        view.attach(track: track)
        #endif
        return view
    }

    func updateNSView(_ nsView: MacVideoTouchContainerView, context: Context) {
        nsView.updateVideoSize(width: videoWidth, height: videoHeight)
        #if canImport(WebRTC)
        nsView.attach(track: track)
        #endif
    }

    static func dismantleNSView(_ nsView: MacVideoTouchContainerView, coordinator: ()) {
        #if canImport(WebRTC)
        nsView.attach(track: nil)
        #endif
    }
}

#if canImport(WebRTC)
private final class MacVideoFrameProxy: NSObject, RTCVideoRenderer, @unchecked Sendable {
    private static let logger = Logger(subsystem: "com.mps233.lapluma", category: "MetalVideoCanvas")
    nonisolated(unsafe) weak var target: (AnyObject & RTCVideoRenderer)?
    private let lock = NSLock()
    private nonisolated(unsafe) var lastFrame: RTCVideoFrame?
    private nonisolated(unsafe) var receivedFrames = 0

    nonisolated func setSize(_ size: CGSize) {
        // RTCMTLNSVideoView mutates MTKView.drawableSize and calls [MTKView draw] inside setSize:,
        // which must run on the main thread to avoid racing AppKit layout and CAMetalLayer setup.
        DispatchQueue.main.async { [weak self] in
            self?.target?.setSize(size)
        }
    }

    nonisolated func renderFrame(_ frame: RTCVideoFrame?) {
        var isFirst = false
        if let frame {
            lock.lock()
            lastFrame = frame
            receivedFrames += 1
            isFirst = (receivedFrames == 1)
            lock.unlock()
            if isFirst {
                Self.logger.notice("first video frame delivered \(frame.width)x\(frame.height)")
            }
        }
        target?.renderFrame(frame)
    }

    nonisolated func replayLastFrame() {
        lock.lock()
        let frame = lastFrame
        lock.unlock()
        if let frame {
            target?.renderFrame(frame)
        }
    }

    nonisolated func reset() {
        lock.lock()
        lastFrame = nil
        receivedFrames = 0
        lock.unlock()
    }
}
#endif

final class MacVideoTouchContainerView: NSView {
    var onTouch: ((Int, Int, CGPoint, CGSize) -> Void)?
    var onScroll: ((Double, Double, CGPoint, CGSize) -> Void)?
    var onVideoSizeChanged: ((Int, Int) -> Void)?

    #if canImport(WebRTC)
    private let videoView = RTCMTLNSVideoView(frame: .zero)
    private let frameProxy = MacVideoFrameProxy()
    private var currentTrack: RTCVideoTrack?
    #endif
    private var videoSize: CGSize = CGSize(width: 16, height: 9)
    private var lastAppliedVideoFrame: CGRect = .zero
    private var activePointerID: Int?
    private var nextPointerID = 1

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor.black.cgColor
        #if canImport(WebRTC)
        frameProxy.target = videoView
        videoView.delegate = self
        addSubview(videoView)
        #endif
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window != nil {
            layoutVideoView(forceReplay: true)
        }
    }

    override func layout() {
        super.layout()
        layoutVideoView(forceReplay: false)
    }

    func updateVideoSize(width: Int, height: Int) {
        guard width > 0, height > 0 else { return }
        let next = CGSize(width: width, height: height)
        guard next != videoSize else { return }
        videoSize = next
        layoutVideoView(forceReplay: false)
    }

    private func layoutVideoView(forceReplay: Bool) {
        #if canImport(WebRTC)
        let container = bounds.size
        guard container.width > 0, container.height > 0 else {
            videoView.frame = .zero
            return
        }
        let aspect: CGFloat = (videoSize.width > 0 && videoSize.height > 0)
            ? (videoSize.width / videoSize.height)
            : (16.0 / 9.0)
        let fitted = (container.width / container.height > aspect)
            ? CGSize(width: container.height * aspect, height: container.height)
            : CGSize(width: container.width, height: container.width / aspect)
        let targetFrame = CGRect(
            origin: CGPoint(x: (container.width - fitted.width) / 2, y: (container.height - fitted.height) / 2),
            size: fitted
        )
        let sizeChanged = targetFrame.size != lastAppliedVideoFrame.size
        videoView.frame = targetFrame
        lastAppliedVideoFrame = targetFrame
        if (forceReplay || sizeChanged) && targetFrame.width > 0 && targetFrame.height > 0 {
            videoView.needsUpdateConstraints = true
            frameProxy.replayLastFrame()
            videoView.needsDisplay = true
            for subview in videoView.subviews {
                subview.needsDisplay = true
            }
        }
        #endif
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    #if canImport(WebRTC)
    func attach(track: RTCVideoTrack?) {
        guard currentTrack !== track else { return }
        currentTrack?.remove(frameProxy)
        frameProxy.reset()
        currentTrack = track
        track?.add(frameProxy)
    }
    #endif

    override func mouseDown(with event: NSEvent) {
        let pid = nextPointerID
        nextPointerID += 1
        activePointerID = pid
        onTouch?(0, pid, convert(event.locationInWindow, from: nil), bounds.size)
    }

    override func mouseDragged(with event: NSEvent) {
        guard let pid = activePointerID else { return }
        onTouch?(2, pid, convert(event.locationInWindow, from: nil), bounds.size)
    }

    override func mouseUp(with event: NSEvent) {
        guard let pid = activePointerID else { return }
        activePointerID = nil
        onTouch?(1, pid, convert(event.locationInWindow, from: nil), bounds.size)
    }

    override func scrollWheel(with event: NSEvent) {
        let dx = Double(event.scrollingDeltaX)
        let dy = Double(event.scrollingDeltaY)
        if dx != 0 || dy != 0 {
            onScroll?(dx, dy, convert(event.locationInWindow, from: nil), bounds.size)
        }
    }
}

#if canImport(WebRTC)
extension MacVideoTouchContainerView: RTCVideoViewDelegate {
    nonisolated func videoView(_ videoView: any RTCVideoRenderer, didChangeVideoSize size: CGSize) {
        let w = Int(size.width.rounded())
        let h = Int(size.height.rounded())
        Task { @MainActor [weak self] in
            self?.updateVideoSize(width: w, height: h)
            self?.onVideoSizeChanged?(w, h)
        }
    }
}
#endif
#endif
