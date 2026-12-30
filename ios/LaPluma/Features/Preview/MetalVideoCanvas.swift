import LaPlumaCore
import SwiftUI
#if canImport(WebRTC)
@preconcurrency import WebRTC
#endif

#if os(iOS)

struct MetalVideoCanvas: UIViewRepresentable {
    let session: WebRTCPreviewSession

    func makeUIView(context: Context) -> VideoTouchContainerView {
        let view = VideoTouchContainerView()
        view.onTouch = { action, pointerID, point, size in
            let target = TouchCoordinateMapper.resolveTargetSize(
                deviceWidth: session.deviceWidth,
                deviceHeight: session.deviceHeight,
                videoWidth: session.videoWidth,
                videoHeight: session.videoHeight
            )
            guard let mapped = TouchCoordinateMapper.mapPoint(
                localX: point.x,
                localY: point.y,
                containerWidth: size.width,
                containerHeight: size.height,
                videoWidth: Double(session.videoWidth),
                videoHeight: Double(session.videoHeight),
                targetWidth: target.width,
                targetHeight: target.height,
                requireInside: action == 0
            ) else { return }
            session.sendTouch(
                action: action,
                pointerID: pointerID,
                x: mapped.x,
                y: mapped.y,
                width: mapped.width,
                height: mapped.height
            )
        }
        view.onVideoSizeChanged = { width, height in
            if width > 0, height > 0 {
                session.videoWidth = width
                session.videoHeight = height
            }
        }
        #if canImport(WebRTC)
        view.attach(track: session.remoteVideoTrack)
        #endif
        return view
    }

    func updateUIView(_ uiView: VideoTouchContainerView, context: Context) {
        #if canImport(WebRTC)
        uiView.attach(track: session.remoteVideoTrack)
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
    private weak var currentTrack: RTCVideoTrack?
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
        if let old = currentTrack {
            old.remove(videoView)
        }
        currentTrack = track
        if let track {
            track.add(videoView)
        }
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
            let key = ObjectIdentifier(touch)
            let pid = nextPointerID
            nextPointerID += 1
            pointerIDs[key] = pid
            onTouch?(0, pid, touch.location(in: self), bounds.size)
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        for touch in touches {
            let key = ObjectIdentifier(touch)
            guard let pid = pointerIDs[key] else { continue }
            onTouch?(2, pid, touch.location(in: self), bounds.size)
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        for touch in touches {
            let key = ObjectIdentifier(touch)
            guard let pid = pointerIDs.removeValue(forKey: key) else { continue }
            onTouch?(1, pid, touch.location(in: self), bounds.size)
        }
        if pointerIDs.isEmpty {
            setEnclosingScrollEnabled(true)
        }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        for touch in touches {
            let key = ObjectIdentifier(touch)
            guard let pid = pointerIDs.removeValue(forKey: key) else { continue }
            onTouch?(3, pid, touch.location(in: self), bounds.size)
        }
        if pointerIDs.isEmpty {
            setEnclosingScrollEnabled(true)
        }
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

    func makeNSView(context: Context) -> MacVideoTouchContainerView {
        let view = MacVideoTouchContainerView()
        view.onTouch = { action, pointerID, point, size in
            let target = TouchCoordinateMapper.resolveTargetSize(
                deviceWidth: session.deviceWidth,
                deviceHeight: session.deviceHeight,
                videoWidth: session.videoWidth,
                videoHeight: session.videoHeight
            )
            guard let mapped = TouchCoordinateMapper.mapPoint(
                localX: point.x,
                localY: point.y,
                containerWidth: size.width,
                containerHeight: size.height,
                videoWidth: Double(session.videoWidth),
                videoHeight: Double(session.videoHeight),
                targetWidth: target.width,
                targetHeight: target.height,
                requireInside: action == 0
            ) else { return }
            session.sendTouch(
                action: action,
                pointerID: pointerID,
                x: mapped.x,
                y: mapped.y,
                width: mapped.width,
                height: mapped.height
            )
        }
        view.onScroll = { deltaX, deltaY, point, size in
            let target = TouchCoordinateMapper.resolveTargetSize(
                deviceWidth: session.deviceWidth,
                deviceHeight: session.deviceHeight,
                videoWidth: session.videoWidth,
                videoHeight: session.videoHeight
            )
            guard let mapped = TouchCoordinateMapper.mapPoint(
                localX: point.x,
                localY: point.y,
                containerWidth: size.width,
                containerHeight: size.height,
                videoWidth: Double(session.videoWidth),
                videoHeight: Double(session.videoHeight),
                targetWidth: target.width,
                targetHeight: target.height,
                requireInside: true
            ) else { return }
            session.sendScroll(
                x: mapped.x,
                y: mapped.y,
                hScroll: deltaX,
                vScroll: deltaY,
                width: mapped.width,
                height: mapped.height
            )
        }
        view.updateVideoSize(width: session.videoWidth, height: session.videoHeight)
        view.onVideoSizeChanged = { width, height in
            if width > 0, height > 0 {
                session.videoWidth = width
                session.videoHeight = height
            }
        }
        #if canImport(WebRTC)
        view.attach(track: session.remoteVideoTrack)
        #endif
        return view
    }

    func updateNSView(_ nsView: MacVideoTouchContainerView, context: Context) {
        nsView.updateVideoSize(width: session.videoWidth, height: session.videoHeight)
        #if canImport(WebRTC)
        nsView.attach(track: session.remoteVideoTrack)
        #endif
    }

    static func dismantleNSView(_ nsView: MacVideoTouchContainerView, coordinator: ()) {
        #if canImport(WebRTC)
        nsView.attach(track: nil)
        #endif
    }
}

final class MacVideoTouchContainerView: NSView {
    var onTouch: ((Int, Int, CGPoint, CGSize) -> Void)?
    var onScroll: ((Double, Double, CGPoint, CGSize) -> Void)?
    var onVideoSizeChanged: ((Int, Int) -> Void)?

    #if canImport(WebRTC)
    private let videoView = RTCMTLNSVideoView(frame: .zero)
    private weak var currentTrack: RTCVideoTrack?
    #endif
    private var videoSize: CGSize = CGSize(width: 16, height: 9)
    private var activePointerID: Int?
    private var nextPointerID = 1

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor.black.cgColor
        #if canImport(WebRTC)
        videoView.delegate = self
        addSubview(videoView)
        #endif
    }

    override func layout() {
        super.layout()
        layoutVideoView()
    }

    func updateVideoSize(width: Int, height: Int) {
        guard width > 0, height > 0 else { return }
        let next = CGSize(width: width, height: height)
        guard next != videoSize else { return }
        videoSize = next
        layoutVideoView()
    }

    private func layoutVideoView() {
        #if canImport(WebRTC)
        let container = bounds.size
        guard container.width > 0, container.height > 0 else {
            videoView.frame = .zero
            return
        }
        let aspect: CGFloat = (videoSize.width > 0 && videoSize.height > 0)
            ? (videoSize.width / videoSize.height)
            : (16.0 / 9.0)
        let containerAspect = container.width / container.height
        let fitted: CGSize
        if containerAspect > aspect {
            let h = container.height
            fitted = CGSize(width: h * aspect, height: h)
        } else {
            let w = container.width
            fitted = CGSize(width: w, height: w / aspect)
        }
        let origin = CGPoint(
            x: (container.width - fitted.width) / 2,
            y: (container.height - fitted.height) / 2
        )
        videoView.frame = CGRect(origin: origin, size: fitted)
        #endif
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    #if canImport(WebRTC)
    func attach(track: RTCVideoTrack?) {
        guard currentTrack !== track else { return }
        if let old = currentTrack {
            old.remove(videoView)
        }
        currentTrack = track
        if let track {
            track.add(videoView)
        }
    }
    #endif

    override func mouseDown(with event: NSEvent) {
        let loc = convert(event.locationInWindow, from: nil)
        let pid = nextPointerID
        nextPointerID += 1
        activePointerID = pid
        onTouch?(0, pid, loc, bounds.size)
    }

    override func mouseDragged(with event: NSEvent) {
        guard let pid = activePointerID else { return }
        let loc = convert(event.locationInWindow, from: nil)
        onTouch?(2, pid, loc, bounds.size)
    }

    override func mouseUp(with event: NSEvent) {
        guard let pid = activePointerID else { return }
        activePointerID = nil
        let loc = convert(event.locationInWindow, from: nil)
        onTouch?(1, pid, loc, bounds.size)
    }

    override func scrollWheel(with event: NSEvent) {
        let loc = convert(event.locationInWindow, from: nil)
        let dx = Double(event.scrollingDeltaX)
        let dy = Double(event.scrollingDeltaY)
        if dx != 0 || dy != 0 {
            onScroll?(dx, dy, loc, bounds.size)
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
