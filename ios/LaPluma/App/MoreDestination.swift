import Foundation

public enum MoreDestination: String, Hashable, CaseIterable, Identifiable, Sendable {
    case training
    case logs
    case statistics
    case roguelike
    case tools
    case security

    public var id: String { rawValue }

    public init?(routePath: String) {
        switch routePath.lowercased() {
        case "/app/training", "training": self = .training
        case "/app/logs", "logs": self = .logs
        case "/app/statistics", "statistics": self = .statistics
        case "/app/roguelike", "roguelike": self = .roguelike
        case "/app/tools", "tools": self = .tools
        case "/app/security", "security": self = .security
        default: return nil
        }
    }
}
