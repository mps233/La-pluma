import Foundation

public enum AppThemePreference: String, CaseIterable, Identifiable, Sendable {
    case system
    case light
    case dark

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .system: "跟随系统"
        case .light: "浅色"
        case .dark: "深色"
        }
    }

    public var iconName: String {
        switch self {
        case .system:
            #if os(macOS)
            "laptopcomputer"
            #else
            "iphone"
            #endif
        case .light: "sun.max"
        case .dark: "moon.stars"
        }
    }
}
