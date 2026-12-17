import SwiftUI

// MARK: - Arknights PRTS Vector Glyphs (Exact 1:1 with Web client/src/icons/prtsGlyphs.ts)

enum PrtsGlyph: String, Sendable, CaseIterable {
    case dashboard = "prts-dashboard"
    case automation = "prts-automation"
    case combat = "prts-combat"
    case roguelike = "prts-roguelike"
    case training = "prts-training"
    case tools = "prts-tools"
    case logs = "prts-logs"
    case statistics = "prts-statistics"
    case config = "prts-config"
    case mastery = "prts-mastery"
    case operatorDossier = "prts-operator_dossier"
    case storeCart = "prts-store_cart"
    case annihilation = "prts-annihilation"
    case credit = "prts-credit"
    case sanity = "prts-sanity"
    case `protocol` = "prts-protocol"
    case target = "prts-target"
    case star = "prts-star"
    case starFilled = "prts-star_filled"
    case crown = "prts-crown"
    case compass = "prts-compass"
    case packageBox = "prts-package_box"
    case packageOpen = "prts-package_open"
    case gift = "prts-gift"
    case users = "prts-users"
    case building = "prts-building"
    case shieldCheck = "prts-shield_check"

    var assetName: String { rawValue }
}

/// Renders either an Arknights PRTS template vector asset (`prts-*`) or an SF Symbol seamlessly.
struct LaPlumaGlyphView: View {
    let name: String
    var size: CGFloat = 15
    var weight: Font.Weight = .semibold

    init(_ name: String, size: CGFloat = 15, weight: Font.Weight = .semibold) {
        self.name = name
        self.size = size
        self.weight = weight
    }

    init(_ glyph: PrtsGlyph, size: CGFloat = 15) {
        self.name = glyph.assetName
        self.size = size
        self.weight = .semibold
    }

    var body: some View {
        if name.hasPrefix("prts-") {
            Image(name)
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .frame(width: size, height: size)
        } else {
            Image(systemName: name)
                .font(.system(size: size, weight: weight))
        }
    }
}

// MARK: - La Pluma Unified Design Tokens & Surfaces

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
            return scheme == .dark
                ? Color(red: 0.095, green: 0.118, blue: 0.160).opacity(0.92) // #181e29
                : Color.white.opacity(0.92)
        case .sheet:
            return scheme == .dark
                ? Color.white.opacity(0.085)
                : Color.white.opacity(0.76)
        }
    }

    static func cardMutedFill(_ scheme: ColorScheme, style: LaPlumaSurfaceStyle = .canvas) -> Color {
        switch style {
        case .canvas:
            return scheme == .dark
                ? Color(red: 0.135, green: 0.165, blue: 0.220).opacity(0.75)
                : Color(red: 0.945, green: 0.961, blue: 0.984)
        case .sheet:
            return scheme == .dark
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
            return scheme == .dark
                ? Color.white.opacity(0.085)
                : Color(red: 0.08, green: 0.15, blue: 0.28).opacity(0.065)
        case .sheet:
            return scheme == .dark
                ? Color.white.opacity(0.11)
                : Color.black.opacity(0.065)
        }
    }

    static func cardShadow(_ scheme: ColorScheme, style: LaPlumaSurfaceStyle = .canvas) -> Color {
        switch style {
        case .canvas:
            return scheme == .dark
                ? Color.black.opacity(0.32)
                : Color(red: 0.07, green: 0.14, blue: 0.28).opacity(0.06)
        case .sheet:
            return .clear
        }
    }

    static func divider(_ scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.07)
            : Color.black.opacity(0.055)
    }
}

/// Signature La Pluma dot-matrix atmospheric backdrop matching the Web & macOS app.
struct LaPlumaBackdrop: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        ZStack {
            LaPlumaPalette.canvasBase(colorScheme)

            Canvas { context, size in
                let step: CGFloat = 18
                let dotSize: CGFloat = 2.0
                let dotFill = GraphicsContext.Shading.color(LaPlumaPalette.dotColor(colorScheme))
                var y: CGFloat = 6
                while y < size.height {
                    var x: CGFloat = 6
                    while x < size.width {
                        let rect = CGRect(x: x, y: y, width: dotSize, height: dotSize)
                        context.fill(Path(ellipseIn: rect), with: dotFill)
                        x += step
                    }
                    y += step
                }
            }
            .allowsHitTesting(false)
        }
        .ignoresSafeArea()
    }
}

/// Unified elevated surface card with crisp rim border, continuous corners, and soft ambient shadow.
struct LaPlumaCard<Content: View>: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.laPlumaSurfaceStyle) private var surfaceStyle
    var cornerRadius: CGFloat = 20
    var padding: CGFloat = 14
    @ViewBuilder var content: () -> Content

    var body: some View {
        content()
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                LaPlumaPalette.cardFill(colorScheme, style: surfaceStyle),
                in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: surfaceStyle), lineWidth: 1)
            )
            .shadow(color: LaPlumaPalette.cardShadow(colorScheme, style: surfaceStyle), radius: 14, y: 6)
    }
}

/// Structured card with a dedicated Web-style header bar + subtle hairline divider + body.
struct LaPlumaSectionCard<HeaderTrailing: View, BodyContent: View>: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.laPlumaSurfaceStyle) private var surfaceStyle
    let icon: String
    let title: String
    var subtitle: String? = nil
    var tint: Color = .accentColor
    @ViewBuilder var headerTrailing: () -> HeaderTrailing
    @ViewBuilder var bodyContent: () -> BodyContent

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 16.5 : 13.5, weight: .semibold)
                    .foregroundStyle(tint)
                    .frame(width: 30, height: 30)
                    .background(tint.opacity(colorScheme == .dark ? 0.18 : 0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.system(size: 14.5, weight: .bold))
                        .foregroundStyle(.primary)
                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 6)

                headerTrailing()
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            bodyContent()
                .padding(14)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LaPlumaPalette.cardFill(colorScheme, style: surfaceStyle),
            in: RoundedRectangle(cornerRadius: 20, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: surfaceStyle), lineWidth: 1)
        )
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme, style: surfaceStyle), radius: 14, y: 6)
    }
}

extension LaPlumaSectionCard where HeaderTrailing == EmptyView {
    init(
        icon: String,
        title: String,
        subtitle: String? = nil,
        tint: Color = .accentColor,
        @ViewBuilder bodyContent: @escaping () -> BodyContent
    ) {
        self.icon = icon
        self.title = title
        self.subtitle = subtitle
        self.tint = tint
        self.headerTrailing = { EmptyView() }
        self.bodyContent = bodyContent
    }
}

/// Custom spring-animated floating capsule segmented control matching Web `GlassSegmented`.
struct LaPlumaSegmentedBar<Option: Hashable & Identifiable>: View {
    @Environment(\.colorScheme) private var colorScheme
    let options: [Option]
    @Binding var selection: Option
    let label: (Option) -> String
    var icon: ((Option) -> String)? = nil
    @Namespace private var highlightNS

    var body: some View {
        HStack(spacing: 4) {
            ForEach(options) { option in
                let active = selection == option
                Button {
                    withAnimation(.spring(duration: 0.32, bounce: 0.18)) {
                        selection = option
                    }
                } label: {
                    HStack(spacing: 5) {
                        if let icon {
                            let iconName = icon(option)
                            LaPlumaGlyphView(iconName, size: iconName.hasPrefix("prts-") ? 14 : 11.5, weight: .semibold)
                        }
                        Text(label(option))
                            .font(.system(size: 13, weight: active ? .semibold : .medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(active ? .primary : .secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .padding(.horizontal, 8)
                    .background {
                        if active {
                            Capsule()
                                .fill(colorScheme == .dark ? Color.white.opacity(0.14) : Color.white)
                                .shadow(color: Color.black.opacity(colorScheme == .dark ? 0.25 : 0.08), radius: 6, y: 2)
                                .matchedGeometryEffect(id: "segmented-pill", in: highlightNS)
                        }
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(4)
        .background(
            LaPlumaPalette.cardFill(colorScheme),
            in: Capsule()
        )
        .overlay(
            Capsule()
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
    }
}

/// Pill status badge matching Web `status-pill`.
struct LaPlumaBadge: View {
    let text: String
    var dotColor: Color? = nil
    var tint: Color = .secondary

    var body: some View {
        HStack(spacing: 5) {
            if let dotColor {
                Circle()
                    .fill(dotColor)
                    .frame(width: 6, height: 6)
            }
            Text(text)
                .font(.system(size: 11, weight: .semibold))
                .monospacedDigit()
        }
        .foregroundStyle(tint)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(tint.opacity(0.14), in: Capsule())
    }
}

/// Styled recessed input field matching Web `.app-input`.
struct LaPlumaTextField: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.laPlumaSurfaceStyle) private var surfaceStyle
    let label: String
    let placeholder: String
    @Binding var text: String
    var isSecure: Bool = false
    var keyboard: UIKeyboardType = .default
    var autocap: TextInputAutocapitalization = .never

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(.secondary)
            Group {
                if isSecure {
                    SecureField(placeholder, text: $text)
                } else {
                    TextField(placeholder, text: $text)
                        .keyboardType(keyboard)
                        .textInputAutocapitalization(autocap)
                        .autocorrectionDisabled()
                }
            }
            .font(.system(size: 14))
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(
                LaPlumaPalette.cardMutedFill(colorScheme, style: surfaceStyle),
                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: surfaceStyle), lineWidth: 1)
            )
        }
    }
}

/// Sleek horizontal pill stepper matching Web `.number-input-controls`.
struct LaPlumaPillStepper: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.laPlumaSurfaceStyle) private var surfaceStyle
    let title: String
    @Binding var value: Int
    let range: ClosedRange<Int>

    var body: some View {
        HStack {
            Text(title)
                .font(.system(size: 13.5, weight: .medium))
            Spacer()
            HStack(spacing: 0) {
                Button {
                    if value > range.lowerBound { value -= 1 }
                } label: {
                    Image(systemName: "minus")
                        .font(.system(size: 11, weight: .bold))
                        .frame(width: 32, height: 30)
                }
                .disabled(value <= range.lowerBound)

                Text("\(value)")
                    .font(.system(size: 13, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .frame(minWidth: 32)

                Button {
                    if value < range.upperBound { value += 1 }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 11, weight: .bold))
                        .frame(width: 32, height: 30)
                }
                .disabled(value >= range.upperBound)
            }
            .foregroundStyle(.primary)
            .background(LaPlumaPalette.cardMutedFill(colorScheme, style: surfaceStyle), in: Capsule())
            .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: surfaceStyle), lineWidth: 1))
            .buttonStyle(.plain)
        }
    }
}

/// Clean toggle row inside a LaPlumaCard (no ugly system List separator/inset).
struct LaPlumaToggleRow: View {
    let title: String
    var subtitle: String? = nil
    @Binding var isOn: Bool

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 13.5, weight: .medium))
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 8)
            Toggle("", isOn: $isOn)
                .labelsHidden()
                .tint(Color.accentColor)
        }
    }
}
