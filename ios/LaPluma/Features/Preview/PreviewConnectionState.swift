import Foundation

enum PreviewConnectionState: String, Sendable {
    case idle = "未连接"
    case connecting = "启动服务"
    case signaling = "连接信令"
    case waitingOffer = "等待画面"
    case connectingWebRTC = "建立视频通道"
    case connected = "实时中"
    case error = "连接失败"

    var isBusy: Bool {
        switch self {
        case .connecting, .signaling, .waitingOffer, .connectingWebRTC: true
        default: false
        }
    }
}
