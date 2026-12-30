import SwiftUI

enum LaPlumaMetrics {
    #if os(macOS)
    static let pageHorizontalPadding: CGFloat = 12
    static let pageTopPadding: CGFloat = 12
    static let pageBottomPadding: CGFloat = 12
    static let pageMaxWidth: CGFloat = 1440
    static let sectionGap: CGFloat = 12
    static let cardCornerRadius: CGFloat = 18
    static let cardPadding: CGFloat = 14
    #else
    static let pageHorizontalPadding: CGFloat = 16
    static let pageTopPadding: CGFloat = 8
    static let pageBottomPadding: CGFloat = 32
    static let pageMaxWidth: CGFloat = .infinity
    static let sectionGap: CGFloat = 14
    static let cardCornerRadius: CGFloat = 18
    static let cardPadding: CGFloat = 14
    #endif
}

enum LaPlumaSurfaceStyle: Sendable {
    case canvas
    case sheet
}

extension EnvironmentValues {
    @Entry var laPlumaSurfaceStyle: LaPlumaSurfaceStyle = .canvas
}

enum LaPlumaPalette {
    static func canvasBase(_ scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0.043, green: 0.059, blue: 0.090) // #0b0f17
            : Color(red: 0.957, green: 0.969, blue: 0.988) // #f4f7fc
    }

    static func dotColor(_ scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0.42, green: 0.56, blue: 0.78).opacity(0.19)
            : Color(red: 0.25, green: 0.45, blue: 0.78).opacity(0.13)
    }

    static func cardFill(_ scheme: ColorScheme, style: LaPlumaSurfaceStyle = .canvas) -> Color {
        switch style {
        case .canvas:
            scheme == .dark
                ? Color(red: 0.095, green: 0.118, blue: 0.160).opacity(0.92) // #181e29
                : Color.white.opacity(0.92)
        case .sheet:
            scheme == .dark
                ? Color.white.opacity(0.085)
                : Color.white.opacity(0.76)
        }
    }

    static func cardMutedFill(_ scheme: ColorScheme, style: LaPlumaSurfaceStyle = .canvas) -> Color {
        switch style {
        case .canvas:
            scheme == .dark
                ? Color(red: 0.135, green: 0.165, blue: 0.220).opacity(0.75)
                : Color(red: 0.945, green: 0.961, blue: 0.984)
        case .sheet:
            scheme == .dark
                ? Color.black.opacity(0.22)
                : Color.black.opacity(0.055)
        }
    }

    static func sheetChipFill(_ scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.10)
            : Color.black.opacity(0.055)
    }

    static func cardBorder(_ scheme: ColorScheme, style: LaPlumaSurfaceStyle = .canvas) -> Color {
        switch style {
        case .canvas:
            scheme == .dark
                ? Color.white.opacity(0.085)
                : Color(red: 0.08, green: 0.15, blue: 0.28).opacity(0.065)
        case .sheet:
            scheme == .dark
                ? Color.white.opacity(0.11)
                : Color.black.opacity(0.065)
        }
    }

    static func cardShadow(_ scheme: ColorScheme, style: LaPlumaSurfaceStyle = .canvas) -> Color {
        switch style {
        case .canvas:
            scheme == .dark
                ? Color.black.opacity(0.32)
                : Color(red: 0.07, green: 0.14, blue: 0.28).opacity(0.06)
        case .sheet:
            .clear
        }
    }

    static func divider(_ scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.07)
            : Color.black.opacity(0.055)
    }
}
