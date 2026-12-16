import Foundation
import LaPlumaCore
import Observation
#if canImport(WebRTC)
@preconcurrency import WebRTC
#endif

enum PreviewConnectionState: String, Sendable {
    case idle = "未连接"
    case connecting = "连接中"
    case signaling = "信令中"
    case waitingOffer = "等待画面"
    case connectingWebRTC = "建立视频通道"
    case connected = "实时中"
    case error = "连接失败"

    var isBusy: Bool {
        switch self {
        case .connecting, .signaling, .waitingOffer, .connectingWebRTC: return true
        default: return false
        }
    }
}

enum PreviewQualityPreset: String, CaseIterable, Identifiable, Sendable {
    case smooth = "流畅"
    case balanced = "标准"
    case high = "高清 60fps"

    var id: String { rawValue }
    var maxSize: Int {
        switch self {
        case .smooth: return 960
        case .balanced: return 1280
        case .high: return 1280
        }
    }
    var maxFPS: Int {
        switch self {
        case .smooth: return 30
        case .balanced: return 45
        case .high: return 60
        }
    }
    var bitrate: Int {
        switch self {
        case .smooth: return 4_000_000
        case .balanced: return 8_000_000
        case .high: return 10_000_000
        }
    }
}

@MainActor
@Observable
final class WebRTCPreviewSession: NSObject {
    var state: PreviewConnectionState = .idle
    var errorMessage: String?
    var inputReady = false
    var deviceWidth: Int = 1280
    var deviceHeight: Int = 720
    var videoWidth: Int = 1280
    var videoHeight: Int = 720
    var captureBackend: String?
    var quality: PreviewQualityPreset = .balanced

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
    #endif

    private var webSocketTask: URLSessionWebSocketTask?
    private var receiveTask: Task<Void, Never>?
    private var heartbeatTask: Task<Void, Never>?
    private var connectGeneration = 0
    private var activeClient: LaPlumaClient?

    func start(using client: LaPlumaClient) async {
        activeClient = client
        connectGeneration += 1
        let gen = connectGeneration
        teardown(resetState: false)
        state = .connecting
        errorMessage = nil

        do {
            let status = try await client.startWebRTC(
                maxSize: quality.maxSize,
                maxFPS: quality.maxFPS,
                bitrate: quality.bitrate
            )
            guard gen == connectGeneration else { return }
            captureBackend = status.captureBackend
            if let w = status.width, let h = status.height, w > 0, h > 0 {
                deviceWidth = w
                deviceHeight = h
            }

            let ticket = try await client.requestSignalingTicket()
            guard gen == connectGeneration else { return }

            let baseURL = await client.currentBaseURL()
            guard let wsURL = ServerURLNormalizer.webSocketURL(
                baseURL: baseURL,
                path: "/webrtc-signaling/connect_client",
                queryItems: [
                    URLQueryItem(name: "token", value: ticket.token),
                    URLQueryItem(name: "deviceId", value: status.deviceId ?? "mumu-la-pluma"),
                ]
            ) else {
                throw LaPlumaError.invalidServerURL(baseURL.absoluteString)
            }

            state = .signaling
            let ws = URLSession.shared.webSocketTask(with: wsURL)
            webSocketTask = ws
            ws.resume()

            sendJSON(["message_type": "connect", "device_id": status.deviceId ?? "mumu-la-pluma"])
            startHeartbeat(gen: gen)
            startReceiveLoop(ws: ws, gen: gen)
        } catch {
            guard gen == connectGeneration else { return }
            state = .error
            errorMessage = error.localizedDescription
        }
    }

    func stop(alsoStopServer: Bool = false) {
        connectGeneration += 1
        teardown(resetState: true)
        if alsoStopServer, let client = activeClient {
            Task { try? await client.stopWebRTC() }
        }
    }

    func sendTouch(action: Int, pointerID: Int, x: Int, y: Int, width: Int, height: Int) {
        #if canImport(WebRTC)
        guard let ch = inputChannel, ch.readyState == .open else { return }
        if action == 2 && ch.bufferedAmount > 64 * 1024 { return }
        let payload: [String: Any] = [
            "type": "touch",
            "id": pointerID,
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

    func sendNavKey(_ keycode: Int) {
        guard let client = activeClient else { return }
        Task { try? await client.sendPreviewKeyEvent(keycode: keycode) }
    }

    // MARK: - Signaling

    private func startHeartbeat(gen: Int) {
        heartbeatTask?.cancel()
        heartbeatTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                guard let self, self.connectGeneration == gen else { return }
                self.sendJSON(["type": "ping"])
            }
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
                    if self.state != .idle {
                        self.state = .error
                        self.errorMessage = "信令连接已断开"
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
            let iceList = (json["ice_servers"] as? [[String: Any]]) ?? []
            setupPeerConnection(iceServersJSON: iceList)
            state = .waitingOffer
            sendForward([
                "type": "request-offer",
                "ip_preference": "ipv4",
                "scrcpy_options": [
                    "max_fps": quality.maxFPS,
                    "max_size": quality.maxSize,
                    "bitrate": quality.bitrate,
                    "audio": false,
                ],
            ])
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
        case "scrcpy_error":
            state = .error
            errorMessage = (payload["message"] as? String) ?? "设备画面服务失败"
        case "offer":
            guard let sdp = payload["sdp"] as? String else { return }
            state = .connectingWebRTC
            applyRemoteOffer(sdp, gen: gen)
        case "ice-candidate":
            guard let raw = payload["candidate"] as? [String: Any],
                  let candStr = raw["candidate"] as? String,
                  !candStr.isEmpty
            else { return }
            let sdpMid = raw["sdpMid"] as? String
            let sdpMLineIndex = Int32((raw["sdpMLineIndex"] as? Int) ?? 0)
            addRemoteCandidate(sdp: candStr, sdpMLineIndex: sdpMLineIndex, sdpMid: sdpMid)
        default:
            break
        }
    }

    private func sendForward(_ payload: [String: Any]) {
        sendJSON([
            "message_type": "forward",
            "device_id": "mumu-la-pluma",
            "payload": payload,
        ])
    }

    private func sendJSON(_ object: [String: Any]) {
        guard let ws = webSocketTask,
              let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8)
        else { return }
        ws.send(.string(text)) { _ in }
    }

    private func teardown(resetState: Bool) {
        receiveTask?.cancel()
        receiveTask = nil
        heartbeatTask?.cancel()
        heartbeatTask = nil
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
        inputReady = false
        #if canImport(WebRTC)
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

    private func setupPeerConnection(iceServersJSON: [[String: Any]]) {
        #if canImport(WebRTC)
        peerConnection?.delegate = nil
        peerConnection?.close()

        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        config.continualGatheringPolicy = .gatherContinually

        var servers: [RTCIceServer] = []
        for item in iceServersJSON {
            var urls: [String] = []
            if let list = item["urls"] as? [String] {
                urls = list
            } else if let single = item["urls"] as? String {
                urls = [single]
            }
            guard !urls.isEmpty else { continue }
            let user = item["username"] as? String
            let cred = item["credential"] as? String
            servers.append(RTCIceServer(urlStrings: urls, username: user, credential: cred))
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
        let offer = RTCSessionDescription(type: .offer, sdp: sdp)
        Task { [weak self] in
            do {
                try await pc.setRemoteDescription(offer)
                guard let self, self.connectGeneration == gen else { return }
                let constraints = RTCMediaConstraints(
                    mandatoryConstraints: [
                        "OfferToReceiveVideo": "true",
                        "OfferToReceiveAudio": "false",
                    ],
                    optionalConstraints: nil
                )
                let answer = try await pc.answer(for: constraints)
                guard self.connectGeneration == gen else { return }
                try await pc.setLocalDescription(answer)
                guard self.connectGeneration == gen else { return }
                self.sendForward(["type": "answer", "sdp": answer.sdp])
            } catch {
                guard let self, self.connectGeneration == gen else { return }
                self.state = .error
                self.errorMessage = "WebRTC 协商失败：\(error.localizedDescription)"
            }
        }
        #endif
    }

    private func addRemoteCandidate(sdp: String, sdpMLineIndex: Int32, sdpMid: String?) {
        #if canImport(WebRTC)
        let candidate = RTCIceCandidate(sdp: sdp, sdpMLineIndex: sdpMLineIndex, sdpMid: sdpMid)
        peerConnection?.add(candidate) { _ in }
        #endif
    }
}

#if canImport(WebRTC)
extension WebRTCPreviewSession: RTCPeerConnectionDelegate {
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {
        let track = stream.videoTracks.first
        Task { @MainActor [weak self] in
            if let track {
                self?.remoteVideoTrack = track
                self?.state = .connected
            }
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    nonisolated func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            switch newState {
            case .connected, .completed:
                self.state = .connected
                self.errorMessage = nil
            case .failed:
                self.state = .error
                self.errorMessage = "ICE 连接失败，请检查网络或 TURN 服务"
            case .disconnected, .closed:
                if self.state == .connected {
                    self.state = .error
                    self.errorMessage = "实时视频连接已断开"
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
            let candMap: [String: Any] = [
                "candidate": sdp,
                "sdpMid": sdpMid,
                "sdpMLineIndex": sdpMLineIndex,
            ]
            self?.sendForward(["type": "ice-candidate", "candidate": candMap])
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.inputChannel = dataChannel
            dataChannel.delegate = self
            self.inputReady = dataChannel.readyState == .open
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didStartReceivingOn transceiver: RTCRtpTransceiver) {
        if let track = transceiver.receiver.track as? RTCVideoTrack {
            Task { @MainActor [weak self] in
                self?.remoteVideoTrack = track
                self?.state = .connected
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
