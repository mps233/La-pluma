import Foundation
import LaPlumaCore
import Observation
import os
#if canImport(WebRTC)
@preconcurrency import WebRTC
#endif

private final class WebSocketEventBridge: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
    let onOpen: @Sendable () -> Void
    let onClose: @Sendable (URLSessionWebSocketTask.CloseCode, String?) -> Void
    let onCompleteWithError: @Sendable (Error?) -> Void

    init(
        onOpen: @escaping @Sendable () -> Void,
        onClose: @escaping @Sendable (URLSessionWebSocketTask.CloseCode, String?) -> Void,
        onCompleteWithError: @escaping @Sendable (Error?) -> Void
    ) {
        self.onOpen = onOpen
        self.onClose = onClose
        self.onCompleteWithError = onCompleteWithError
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didOpenWithProtocol protocol: String?
    ) {
        onOpen()
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        let text = reason.flatMap { String(data: $0, encoding: .utf8) }
        onClose(closeCode, text)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        onCompleteWithError(error)
    }
}

@MainActor
@Observable
final class WebRTCPreviewSession: NSObject {
    private nonisolated static let logger = Logger(subsystem: "com.mps233.lapluma", category: "WebRTCPreview")

    var state: PreviewConnectionState = .idle
    var errorMessage: String?
    var inputReady = false
    var deviceWidth: Int = 1280
    var deviceHeight: Int = 720
    var videoWidth: Int = 1280
    var videoHeight: Int = 720
    var captureBackend: String?
    var quality: PreviewQualityPreset = .smooth
    var connectionPath: WebRTCConnectionPath = .auto
    var usingRelayFallback = false

    #if canImport(WebRTC)
    var remoteVideoTrack: RTCVideoTrack?
    private static let factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        let encoderFactory = RTCDefaultVideoEncoderFactory()
        let decoderFactory = RTCDefaultVideoDecoderFactory()
        return RTCPeerConnectionFactory(encoderFactory: encoderFactory, decoderFactory: decoderFactory)
    }()
    private var peerConnection: RTCPeerConnection?
    private var inputChannel: RTCDataChannel?
    private var hasRemoteDescription = false
    private var pendingRemoteCandidates: [RTCIceCandidate] = []
    #endif

    private var wsSession: URLSession?
    private var wsBridge: WebSocketEventBridge?
    private var webSocketTask: URLSessionWebSocketTask?
    private var wsOpened = false
    private var receiveTask: Task<Void, Never>?
    private var heartbeatTask: Task<Void, Never>?
    private var protocolTimeoutTask: Task<Void, Never>?
    private var iceTimeoutTask: Task<Void, Never>?
    private var disconnectGraceTask: Task<Void, Never>?

    private var connectGeneration = 0
    private var activeClient: LaPlumaClient?
    private var activeDeviceID: String = "mumu-la-pluma"
    private var hasTurnServers = false
    private var effectivePath: WebRTCConnectionPath = .auto
    private var touchSequence = 0

    func start(using client: LaPlumaClient) async {
        usingRelayFallback = false
        await startInternal(using: client, forcedPath: nil)
    }

    private func startInternal(using client: LaPlumaClient, forcedPath: WebRTCConnectionPath?) async {
        activeClient = client
        connectGeneration += 1
        let gen = connectGeneration
        teardown(resetState: false)
        effectivePath = forcedPath ?? connectionPath
        state = .connecting
        errorMessage = nil

        do {
            let status = try await client.startWebRTC(
                maxSize: quality.maxSize,
                maxFPS: quality.maxFPS,
                bitrate: quality.bitrate
            )
            guard gen == connectGeneration else { return }

            if let deviceId = status.deviceId, !deviceId.isEmpty {
                activeDeviceID = deviceId
            } else {
                activeDeviceID = "mumu-la-pluma"
            }
            captureBackend = status.captureBackend
            if let w = status.width, let h = status.height, w > 0, h > 0 {
                deviceWidth = w
                deviceHeight = h
            }

            let ticket = try await requestTicketWithRetry(client: client, gen: gen)
            guard gen == connectGeneration else { return }

            let baseURL = await client.currentBaseURL()
            guard let wsURL = ServerURLNormalizer.webSocketURL(
                baseURL: baseURL,
                path: "/webrtc-signaling/connect_client",
                queryItems: [
                    URLQueryItem(name: "token", value: ticket.token),
                    URLQueryItem(name: "deviceId", value: activeDeviceID),
                ]
            ) else {
                throw LaPlumaError.invalidServerURL(baseURL.absoluteString)
            }

            state = .signaling
            openWebSocket(url: wsURL, gen: gen)
        } catch {
            guard gen == connectGeneration else { return }
            Self.logger.error("start failed: \(error.localizedDescription, privacy: .public)")
            state = .error
            errorMessage = error.localizedDescription
        }
    }

    func stop(alsoStopServer: Bool = false) {
        connectGeneration += 1
        usingRelayFallback = false
        teardown(resetState: true)
        if alsoStopServer, let client = activeClient {
            Task { try? await client.stopWebRTC() }
        }
    }

    func sendTouch(action: Int, pointerID: Int, x: Int, y: Int, width: Int, height: Int) {
        #if canImport(WebRTC)
        guard let ch = inputChannel, ch.readyState == .open else { return }
        if action == 2 && ch.bufferedAmount > 64 * 1024 { return }
        touchSequence += 1
        let payload: [String: Any] = [
            "type": "touch",
            "id": pointerID,
            "seq": touchSequence,
            "client_ts_ms": Int(Date.now.timeIntervalSince1970 * 1000),
            "action": action,
            "x": x,
            "y": y,
            "w": width,
            "h": height,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return }
        ch.sendData(RTCDataBuffer(data: data, isBinary: false))
        #endif
    }

    func sendScroll(x: Int, y: Int, hScroll: Double, vScroll: Double, width: Int, height: Int) {
        #if canImport(WebRTC)
        guard let ch = inputChannel, ch.readyState == .open else { return }
        if ch.bufferedAmount > 64 * 1024 { return }
        let payload: [String: Any] = [
            "type": "scroll",
            "x": x,
            "y": y,
            "w": width,
            "h": height,
            "hscroll": hScroll,
            "vscroll": vScroll,
            "buttons": 0,
            "client_ts_ms": Int(Date.now.timeIntervalSince1970 * 1000),
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return }
        ch.sendData(RTCDataBuffer(data: data, isBinary: false))
        #endif
    }

    func sendNavKey(_ keycode: Int, client fallbackClient: LaPlumaClient? = nil, onError: ((String) -> Void)? = nil) {
        if wsOpened, webSocketTask != nil, state == .connected {
            let reqID = UUID().uuidString.prefix(8)
            sendJSON([
                "message_type": "command",
                "device_id": activeDeviceID,
                "request_id": String(reqID),
                "command": "input keyevent \(keycode)",
            ])
            return
        }
        guard let client = fallbackClient ?? activeClient else {
            onError?("尚未连接到服务端")
            return
        }
        Task {
            do {
                try await client.sendPreviewKeyEvent(keycode: keycode)
            } catch {
                onError?("按键发送失败：\(error.localizedDescription)")
            }
        }
    }

    // MARK: - Signaling Transport

    private func requestTicketWithRetry(client: LaPlumaClient, gen: Int) async throws -> SignalingTicket {
        let retryDelays: [Duration] = [.milliseconds(300), .milliseconds(800)]
        var lastError: Error?
        for attempt in 0...retryDelays.count {
            guard gen == connectGeneration else { throw CancellationError() }
            do {
                return try await client.requestSignalingTicket()
            } catch {
                lastError = error
                if case LaPlumaError.unauthorized = error { throw error }
                if attempt < retryDelays.count {
                    try? await Task.sleep(for: retryDelays[attempt])
                }
            }
        }
        throw lastError ?? LaPlumaError.networkError("无法获取信令票据")
    }

    private func openWebSocket(url: URL, gen: Int) {
        let bridge = WebSocketEventBridge(
            onOpen: { [weak self] in
                Task { @MainActor [weak self] in
                    guard let self, self.connectGeneration == gen else { return }
                    self.wsOpened = true
                    Self.logger.info("signaling ws opened (path=\(self.effectivePath.rawValue, privacy: .public))")
                    self.sendJSON(["message_type": "connect", "device_id": self.activeDeviceID])
                    self.startHeartbeat(gen: gen)
                    self.armProtocolTimeout("等待信令配置超时，请重新连接", seconds: 15, gen: gen)
                }
            },
            onClose: { [weak self] closeCode, _ in
                Task { @MainActor [weak self] in
                    guard let self, self.connectGeneration == gen else { return }
                    self.wsOpened = false
                    if self.state != .idle && self.state != .error {
                        self.state = .error
                        if closeCode == .policyViolation {
                            self.errorMessage = "信令认证失败，请重新连接"
                        } else {
                            self.errorMessage = "信令连接已断开 (code \(closeCode.rawValue))"
                        }
                    }
                }
            },
            onCompleteWithError: { [weak self] error in
                Task { @MainActor [weak self] in
                    guard let self, self.connectGeneration == gen else { return }
                    self.wsOpened = false
                    if let error, self.state != .idle && self.state != .error {
                        self.state = .error
                        self.errorMessage = "信令连接失败：\(error.localizedDescription)"
                    }
                }
            }
        )

        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 15
        cfg.waitsForConnectivity = false
        let session = URLSession(configuration: cfg, delegate: bridge, delegateQueue: nil)
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        let ws = session.webSocketTask(with: req)

        wsBridge = bridge
        wsSession = session
        webSocketTask = ws
        wsOpened = false

        ws.resume()
        armProtocolTimeout("信令握手超时，请检查网络", seconds: 10, gen: gen)
        startReceiveLoop(ws: ws, gen: gen)
    }

    private func startHeartbeat(gen: Int) {
        heartbeatTask?.cancel()
        heartbeatTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                guard let self, self.connectGeneration == gen, self.wsOpened else { return }
                self.sendJSON(["type": "ping"])
            }
        }
    }

    private func armProtocolTimeout(_ message: String, seconds: Int, gen: Int) {
        protocolTimeoutTask?.cancel()
        protocolTimeoutTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, let self, self.connectGeneration == gen else { return }
            guard self.state != .connected && self.state != .idle else { return }
            Self.logger.warning("protocol timeout: \(message, privacy: .public)")
            self.state = .error
            self.errorMessage = message
        }
    }

    private func armICETimeout(gen: Int) {
        iceTimeoutTask?.cancel()
        let timeoutSec = (effectivePath == .auto && hasTurnServers) ? 7 : 15
        iceTimeoutTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(timeoutSec))
            guard !Task.isCancelled, let self, self.connectGeneration == gen else { return }
            guard self.state != .connected && self.state != .idle else { return }

            if self.effectivePath == .auto, self.hasTurnServers, let client = self.activeClient {
                Self.logger.info("ICE auto timed out after \(timeoutSec)s, retrying with TURN relay policy")
                self.usingRelayFallback = true
                await self.startInternal(using: client, forcedPath: .relay)
                return
            }

            Self.logger.error("ICE connection timed out (path=\(self.effectivePath.rawValue, privacy: .public))")
            self.state = .error
            self.errorMessage = "视频通道建立超时，请检查网络或 TURN 中继"
        }
    }

    private func startReceiveLoop(ws: URLSessionWebSocketTask, gen: Int) {
        receiveTask?.cancel()
        receiveTask = Task { [weak self] in
            while !Task.isCancelled {
                do {
                    let msg = try await ws.receive()
                    guard let self, self.connectGeneration == gen else { return }
                    switch msg {
                    case .string(let text):
                        self.handleSignalingText(text, gen: gen)
                    case .data(let data):
                        if let text = String(data: data, encoding: .utf8) {
                            self.handleSignalingText(text, gen: gen)
                        }
                    @unknown default:
                        break
                    }
                } catch {
                    guard let self, self.connectGeneration == gen else { return }
                    if self.state != .idle && self.state != .error {
                        self.state = .error
                        self.errorMessage = "信令连接已断开：\(error.localizedDescription)"
                    }
                    return
                }
            }
        }
    }

    private func handleSignalingText(_ text: String, gen: Int) {
        guard let data = text.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return }

        let type = (json["message_type"] as? String) ?? (json["type"] as? String) ?? ""
        switch type {
        case "pong":
            return
        case "config":
            protocolTimeoutTask?.cancel()
            let iceList = (json["ice_servers"] as? [[String: Any]]) ?? []
            let normalized = WebRTCSignalingHelper.normalizeICEServers(iceList)
            hasTurnServers = normalized.contains { entry in
                entry.urls.contains { $0.lowercased().hasPrefix("turn:") || $0.lowercased().hasPrefix("turns:") }
            }
            setupPeerConnection(iceServers: normalized)
            state = .waitingOffer
            sendForward([
                "type": "request-offer",
                "ip_preference": "ipv4",
                "scrcpy_options": [
                    "max_fps": quality.maxFPS,
                    "max_size": quality.maxSize,
                    "bitrate": quality.bitrate,
                    "min_bitrate": 1_000_000,
                    "max_bitrate": quality.bitrate,
                    "bwe": true,
                    "audio": false,
                    "stay_awake": true,
                    "snapshot_interval": 10,
                ],
            ])
            armProtocolTimeout("等待设备画面超时，请重新连接", seconds: 15, gen: gen)
        case "device_info":
            if let info = json["device_info"] as? [String: Any],
               let displays = info["displays"] as? [[String: Any]],
               let first = displays.first {
                if let x = first["x_res"] as? Int, let y = first["y_res"] as? Int, x > 0, y > 0 {
                    deviceWidth = x
                    deviceHeight = y
                }
            }
        case "error":
            protocolTimeoutTask?.cancel()
            iceTimeoutTask?.cancel()
            state = .error
            errorMessage = (json["error"] as? String) ?? "信令服务返回错误"
        case "device_msg":
            guard let payload = json["payload"] as? [String: Any],
                  let payloadType = payload["type"] as? String
            else { return }
            handleDevicePayload(type: payloadType, payload: payload, gen: gen)
        default:
            break
        }
    }

    private func handleDevicePayload(type: String, payload: [String: Any], gen: Int) {
        switch type {
        case "command_result":
            return
        case "scrcpy_error":
            protocolTimeoutTask?.cancel()
            iceTimeoutTask?.cancel()
            state = .error
            errorMessage = (payload["message"] as? String) ?? "设备画面服务失败"
        case "offer":
            protocolTimeoutTask?.cancel()
            guard let sdp = payload["sdp"] as? String else { return }
            state = .connectingWebRTC
            applyRemoteOffer(sdp, gen: gen)
            armICETimeout(gen: gen)
        case "ice-candidate":
            guard let raw = payload["candidate"] as? [String: Any],
                  let candStr = raw["candidate"] as? String,
                  !candStr.isEmpty
            else { return }
            guard !WebRTCSignalingHelper.isLoopbackCandidate(candStr),
                  WebRTCSignalingHelper.shouldKeepCandidate(candStr, path: .auto, ipPreference: .ipv4)
            else { return }
            let sdpMid = raw["sdpMid"] as? String
            let sdpMLineIndex = Int32((raw["sdpMLineIndex"] as? Int) ?? (raw["sdpMLineIndex"] as? Double).map(Int.init) ?? 0)
            addRemoteCandidate(sdp: candStr, sdpMLineIndex: sdpMLineIndex, sdpMid: sdpMid)
        default:
            break
        }
    }

    private func sendForward(_ payload: [String: Any]) {
        sendJSON([
            "message_type": "forward",
            "device_id": activeDeviceID,
            "payload": payload,
        ])
    }

    private func sendJSON(_ object: [String: Any]) {
        guard let ws = webSocketTask,
              let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8)
        else { return }
        ws.send(.string(text)) { error in
            if let error {
                Self.logger.debug("ws send error: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    private func teardown(resetState: Bool) {
        receiveTask?.cancel()
        receiveTask = nil
        heartbeatTask?.cancel()
        heartbeatTask = nil
        protocolTimeoutTask?.cancel()
        protocolTimeoutTask = nil
        iceTimeoutTask?.cancel()
        iceTimeoutTask = nil
        disconnectGraceTask?.cancel()
        disconnectGraceTask = nil

        wsOpened = false
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
        wsSession?.invalidateAndCancel()
        wsSession = nil
        wsBridge = nil

        inputReady = false
        hasTurnServers = false
        #if canImport(WebRTC)
        hasRemoteDescription = false
        pendingRemoteCandidates.removeAll()
        inputChannel?.delegate = nil
        inputChannel?.close()
        inputChannel = nil
        remoteVideoTrack = nil
        peerConnection?.delegate = nil
        peerConnection?.close()
        peerConnection = nil
        #endif
        if resetState {
            state = .idle
            errorMessage = nil
        }
    }

    // MARK: - WebRTC Core

    private func setupPeerConnection(iceServers: [NormalizedICEServer]) {
        #if canImport(WebRTC)
        peerConnection?.delegate = nil
        peerConnection?.close()
        hasRemoteDescription = false
        pendingRemoteCandidates.removeAll()

        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        config.bundlePolicy = .maxBundle
        config.rtcpMuxPolicy = .require
        config.tcpCandidatePolicy = .enabled
        config.continualGatheringPolicy = .gatherContinually
        config.iceTransportPolicy = (effectivePath == .relay) ? .relay : .all
        config.disableIPV6OnWiFi = true
        config.maxIPv6Networks = 0
        config.disableLinkLocalNetworks = true
        config.shouldPresumeWritableWhenFullyRelayed = true
        config.iceCandidatePoolSize = 2

        var servers = iceServers.map { entry in
            RTCIceServer(urlStrings: entry.urls, username: entry.username, credential: entry.credential)
        }
        if servers.isEmpty {
            servers.append(RTCIceServer(urlStrings: ["stun:stun.l.google.com:19302"]))
        }
        config.iceServers = servers

        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        peerConnection = Self.factory.peerConnection(with: config, constraints: constraints, delegate: self)
        #endif
    }

    private func applyRemoteOffer(_ sdp: String, gen: Int) {
        #if canImport(WebRTC)
        guard let pc = peerConnection else { return }
        // Keep remote host/srflx/relay IPv4 candidates even when local policy is .relay:
        // the server's embedded TURN relays client traffic to the server's own host candidates.
        let filteredOfferSDP = WebRTCSignalingHelper.filterSDPCandidates(
            sdp,
            path: .auto,
            ipPreference: .ipv4
        )
        let offer = RTCSessionDescription(type: .offer, sdp: filteredOfferSDP)

        Task { [weak self] in
            do {
                try await pc.setRemoteDescription(offer)
                guard let self, self.connectGeneration == gen, self.peerConnection === pc else { return }

                self.hasRemoteDescription = true
                let queued = self.pendingRemoteCandidates
                self.pendingRemoteCandidates.removeAll()
                for candidate in queued {
                    pc.add(candidate) { _ in }
                }

                let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
                let answer = try await pc.answer(for: constraints)
                guard self.connectGeneration == gen, self.peerConnection === pc else { return }

                if WebRTCSignalingHelper.isVideoRejected(sdp: answer.sdp) {
                    self.iceTimeoutTask?.cancel()
                    self.state = .error
                    self.errorMessage = "解码器未接受视频流，请尝试重新连接"
                    return
                }

                let hintedSDP = WebRTCSignalingHelper.applyVideoBitrateHint(
                    to: answer.sdp,
                    bitrateBps: self.quality.bitrate
                )
                let finalAnswer = RTCSessionDescription(type: .answer, sdp: hintedSDP)
                try await pc.setLocalDescription(finalAnswer)
                guard self.connectGeneration == gen, self.peerConnection === pc else { return }

                let outboundSDP = WebRTCSignalingHelper.filterSDPCandidates(
                    pc.localDescription?.sdp ?? hintedSDP,
                    path: self.effectivePath,
                    ipPreference: .ipv4,
                    forceDropLoopback: true
                )
                self.sendForward(["type": "answer", "sdp": outboundSDP])
            } catch {
                guard let self, self.connectGeneration == gen else { return }
                self.iceTimeoutTask?.cancel()
                Self.logger.error("SDP negotiation failed: \(error.localizedDescription, privacy: .public)")
                self.state = .error
                self.errorMessage = "WebRTC 协商失败：\(error.localizedDescription)"
            }
        }
        #endif
    }

    private func addRemoteCandidate(sdp: String, sdpMLineIndex: Int32, sdpMid: String?) {
        #if canImport(WebRTC)
        let candidate = RTCIceCandidate(sdp: sdp, sdpMLineIndex: sdpMLineIndex, sdpMid: sdpMid)
        if hasRemoteDescription {
            peerConnection?.add(candidate) { _ in }
        } else {
            pendingRemoteCandidates.append(candidate)
        }
        #endif
    }

    #if canImport(WebRTC)
    private func acceptRemoteVideoTrack(_ track: RTCVideoTrack, from peerConnection: RTCPeerConnection) {
        guard self.peerConnection === peerConnection else { return }
        if let existing = self.remoteVideoTrack, existing.trackId == track.trackId {
            return
        }
        Self.logger.notice("remote video track attached id=\(track.trackId, privacy: .public)")
        self.remoteVideoTrack = track
    }

    private func handleTransportConnected(for pc: RTCPeerConnection) {
        guard peerConnection === pc else { return }
        protocolTimeoutTask?.cancel()
        iceTimeoutTask?.cancel()
        disconnectGraceTask?.cancel()
        disconnectGraceTask = nil
        state = .connected
        errorMessage = nil
    }

    private func handleTransportDisconnected(for pc: RTCPeerConnection) {
        guard peerConnection === pc else { return }
        guard state == .connected, disconnectGraceTask == nil else { return }
        let gen = connectGeneration
        disconnectGraceTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(8))
            guard !Task.isCancelled, let self, self.connectGeneration == gen else { return }
            guard self.peerConnection === pc else { return }
            if pc.connectionState == .connected || pc.iceConnectionState == .connected || pc.iceConnectionState == .completed {
                self.disconnectGraceTask = nil
                return
            }
            self.state = .error
            self.errorMessage = "实时视频连接已断开，请重新连接"
        }
    }

    private func handleTransportFailed(for pc: RTCPeerConnection) {
        guard peerConnection === pc else { return }
        iceTimeoutTask?.cancel()
        disconnectGraceTask?.cancel()
        disconnectGraceTask = nil

        if effectivePath == .auto, hasTurnServers, let client = activeClient {
            Self.logger.info("ICE failed in auto mode, retrying via TURN relay")
            usingRelayFallback = true
            Task { [weak self] in
                await self?.startInternal(using: client, forcedPath: .relay)
            }
            return
        }

        state = .error
        errorMessage = "ICE 连接失败，请检查网络或切换「中继优先」"
    }
    #endif
}

#if canImport(WebRTC)
extension WebRTCPreviewSession: RTCPeerConnectionDelegate {
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {
        let track = stream.videoTracks.first
        Task { @MainActor [weak self] in
            guard let self, let track else { return }
            self.acceptRemoteVideoTrack(track, from: peerConnection)
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    nonisolated func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        Task { @MainActor [weak self] in
            guard let self, self.peerConnection === peerConnection else { return }
            Self.logger.info("ICE state -> \(newState.rawValue)")
            switch newState {
            case .connected, .completed:
                self.handleTransportConnected(for: peerConnection)
            case .failed:
                self.handleTransportFailed(for: peerConnection)
            case .disconnected:
                self.handleTransportDisconnected(for: peerConnection)
            case .closed:
                if self.state == .connected {
                    self.state = .error
                    self.errorMessage = "实时视频连接已关闭"
                }
            default:
                break
            }
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
        Task { @MainActor [weak self] in
            guard let self, self.peerConnection === peerConnection else { return }
            Self.logger.info("PeerConnection state -> \(newState.rawValue)")
            switch newState {
            case .connected:
                self.handleTransportConnected(for: peerConnection)
            case .failed:
                self.handleTransportFailed(for: peerConnection)
            case .disconnected:
                self.handleTransportDisconnected(for: peerConnection)
            case .closed:
                if self.state == .connected {
                    self.state = .error
                    self.errorMessage = "实时视频连接已关闭"
                }
            default:
                break
            }
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        let sdp = candidate.sdp
        let sdpMid = candidate.sdpMid ?? ""
        let sdpMLineIndex = candidate.sdpMLineIndex
        Task { @MainActor [weak self] in
            guard let self, self.peerConnection === peerConnection else { return }
            guard !WebRTCSignalingHelper.isLoopbackCandidate(sdp),
                  WebRTCSignalingHelper.shouldKeepCandidate(sdp, path: self.effectivePath, ipPreference: .ipv4)
            else { return }
            let candMap: [String: Any] = [
                "candidate": sdp,
                "sdpMid": sdpMid,
                "sdpMLineIndex": sdpMLineIndex,
            ]
            self.sendForward(["type": "ice-candidate", "candidate": candMap])
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        Task { @MainActor [weak self] in
            guard let self, self.peerConnection === peerConnection else { return }
            self.inputChannel = dataChannel
            dataChannel.delegate = self
            self.inputReady = dataChannel.readyState == .open
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didStartReceivingOn transceiver: RTCRtpTransceiver) {
        if let track = transceiver.receiver.track as? RTCVideoTrack {
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.acceptRemoteVideoTrack(track, from: peerConnection)
            }
        }
    }

    nonisolated func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didAdd rtpReceiver: RTCRtpReceiver,
        streams mediaStreams: [RTCMediaStream]
    ) {
        if let track = rtpReceiver.track as? RTCVideoTrack {
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.acceptRemoteVideoTrack(track, from: peerConnection)
            }
        }
    }
}

extension WebRTCPreviewSession: RTCDataChannelDelegate {
    nonisolated func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        let ready = dataChannel.readyState == .open
        Task { @MainActor [weak self] in
            self?.inputReady = ready
        }
    }

    nonisolated func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {}
}
#endif
