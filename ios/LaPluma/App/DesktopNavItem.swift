import Foundation

public enum DesktopNavItem: String, CaseIterable, Hashable, Identifiable, Sendable {
    case dashboard
    case automation
    case combat
    case roguelike
    case training
    case tools
    case logs
    case statistics
    case config
    case security

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .dashboard: "控制台"
        case .automation: "自动化"
        case .combat: "作业"
        case .roguelike: "肉鸽"
        case .training: "养成"
        case .tools: "小工具"
        case .logs: "日志"
        case .statistics: "数据"
        case .config: "配置"
        case .security: "账号与安全"
        }
    }

    public var glyphName: String {
        switch self {
        case .dashboard: "prts-dashboard"
        case .automation: "prts-automation"
        case .combat: "prts-combat"
        case .roguelike: "prts-roguelike"
        case .training: "prts-training"
        case .tools: "prts-tools"
        case .logs: "prts-logs"
        case .statistics: "prts-statistics"
        case .config: "prts-config"
        case .security: "prts-shield_check"
        }
    }

    public static var primaryGroup: [DesktopNavItem] {
        [.dashboard, .automation, .combat, .roguelike, .training, .tools]
    }

    public static var secondaryGroup: [DesktopNavItem] {
        [.logs, .statistics, .config]
    }
}
