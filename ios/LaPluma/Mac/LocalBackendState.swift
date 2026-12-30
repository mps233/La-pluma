#if os(macOS)
import Foundation

enum LocalBackendState: Equatable, Sendable {
    case stopped
    case starting
    case running
    case failed(String)

    var isRunning: Bool {
        if case .running = self { true } else { false }
    }

    var statusText: String {
        switch self {
        case .stopped: "已停止"
        case .starting: "正在启动本机服务…"
        case .running: "本机服务运行中"
        case .failed(let msg): "启动失败：\(msg)"
        }
    }
}
#endif
