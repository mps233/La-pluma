import SwiftUI

/// Structured card with a dedicated Web-style header bar + subtle hairline divider + body.
struct LaPlumaSectionCard<HeaderTrailing: View, BodyContent: View>: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.laPlumaSurfaceStyle) private var surfaceStyle
    let icon: String
    let title: String
    let subtitle: String?
    let tint: Color
    let headerTrailing: HeaderTrailing
    let bodyContent: BodyContent

    init(
        icon: String,
        title: String,
        subtitle: String? = nil,
        tint: Color = .accentColor,
        @ContentBuilder headerTrailing: () -> HeaderTrailing,
        @ContentBuilder bodyContent: () -> BodyContent
    ) {
        self.icon = icon
        self.title = title
        self.subtitle = subtitle
        self.tint = tint
        self.headerTrailing = headerTrailing()
        self.bodyContent = bodyContent()
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 16.5 : 13.5, weight: .semibold)
                    .foregroundStyle(tint)
                    .frame(width: 30, height: 30)
                    .background(tint.opacity(colorScheme == .dark ? 0.18 : 0.12), in: .rect(cornerRadius: 10))
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.subheadline)
                        .bold()
                        .foregroundStyle(.primary)
                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 6)

                headerTrailing
            }
            .padding(.horizontal, LaPlumaMetrics.cardPadding)
            .padding(.vertical, 12)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            bodyContent
                .padding(LaPlumaMetrics.cardPadding)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LaPlumaPalette.cardFill(colorScheme, style: surfaceStyle),
            in: .rect(cornerRadius: LaPlumaMetrics.cardCornerRadius)
        )
        .overlay {
            RoundedRectangle(cornerRadius: LaPlumaMetrics.cardCornerRadius)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: surfaceStyle), lineWidth: 1)
        }
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme, style: surfaceStyle), radius: 14, y: 6)
    }
}

extension LaPlumaSectionCard where HeaderTrailing == EmptyView {
    init(
        icon: String,
        title: String,
        subtitle: String? = nil,
        tint: Color = .accentColor,
        @ContentBuilder bodyContent: () -> BodyContent
    ) {
        self.icon = icon
        self.title = title
        self.subtitle = subtitle
        self.tint = tint
        self.headerTrailing = EmptyView()
        self.bodyContent = bodyContent()
    }
}
