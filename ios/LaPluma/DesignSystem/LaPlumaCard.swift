import SwiftUI

/// Unified elevated surface card with crisp rim border, continuous corners, and soft ambient shadow.
struct LaPlumaCard<Content: View>: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.laPlumaSurfaceStyle) private var surfaceStyle
    let cornerRadius: CGFloat
    let padding: CGFloat
    let content: Content

    init(
        cornerRadius: CGFloat = LaPlumaMetrics.cardCornerRadius,
        padding: CGFloat = LaPlumaMetrics.cardPadding,
        @ContentBuilder content: () -> Content
    ) {
        self.cornerRadius = cornerRadius
        self.padding = padding
        self.content = content()
    }

    var body: some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                LaPlumaPalette.cardFill(colorScheme, style: surfaceStyle),
                in: .rect(cornerRadius: cornerRadius)
            )
            .overlay {
                RoundedRectangle(cornerRadius: cornerRadius)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: surfaceStyle), lineWidth: 1)
            }
            .shadow(color: LaPlumaPalette.cardShadow(colorScheme, style: surfaceStyle), radius: 14, y: 6)
    }
}

extension View {
    func laPlumaCardSurface(colorScheme: ColorScheme, cornerRadius: CGFloat = 22, embedded: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: embedded ? 0 : cornerRadius, style: .continuous)
        return self
            .background(embedded ? Color.clear : LaPlumaPalette.cardFill(colorScheme), in: shape)
            .overlay(shape.strokeBorder(embedded ? Color.clear : LaPlumaPalette.cardBorder(colorScheme), lineWidth: embedded ? 0 : 1))
            .shadow(color: embedded ? .clear : LaPlumaPalette.cardShadow(colorScheme), radius: embedded ? 0 : 14, y: embedded ? 0 : 6)
    }
}
