import Foundation

enum PreviewQualityPreset: String, CaseIterable, Identifiable, Sendable {
    case power = "省电"
    case smooth = "流畅"
    case balanced = "均衡"
    case crisp = "清晰"
    case ultra = "超清"

    var id: String { rawValue }

    var maxSize: Int {
        switch self {
        case .power: 720
        case .smooth: 960
        case .balanced: 1280
        case .crisp: 1600
        case .ultra: 1920
        }
    }

    var maxFPS: Int {
        switch self {
        case .power: 30
        case .smooth: 60
        case .balanced: 45
        case .crisp: 60
        case .ultra: 60
        }
    }

    var bitrate: Int {
        switch self {
        case .power: 2_000_000
        case .smooth: 4_000_000
        case .balanced: 8_000_000
        case .crisp: 14_000_000
        case .ultra: 20_000_000
        }
    }

    var subtitle: String {
        "\(maxSize)p · \(maxFPS)fps · \(bitrate / 1_000_000)M"
    }
}
