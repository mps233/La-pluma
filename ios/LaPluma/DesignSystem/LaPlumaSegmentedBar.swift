import SwiftUI

/// Custom spring-animated floating capsule segmented control matching Web `GlassSegmented`.
struct LaPlumaSegmentedBar<Option: Hashable & Identifiable>: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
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
                    if reduceMotion {
                        selection = option
                    } else {
                        withAnimation(.spring(duration: 0.32, bounce: 0.18)) {
                            selection = option
                        }
                    }
                } label: {
                    HStack(spacing: 5) {
                        if let icon {
                            let iconName = icon(option)
                            LaPlumaGlyphView(iconName, size: iconName.hasPrefix("prts-") ? 14 : 11.5, weight: .semibold)
                        }
                        Text(label(option))
                            .font(.callout.weight(active ? .semibold : .medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(active ? .primary : .secondary)
                    #if os(macOS)
                    .padding(.vertical, 7)
                    .padding(.horizontal, 18)
                    #else
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .padding(.horizontal, 8)
                    #endif
                    .background {
                        if active {
                            if reduceMotion {
                                Capsule()
                                    .fill(colorScheme == .dark ? Color.white.opacity(0.14) : Color.white)
                                    .shadow(color: Color.black.opacity(colorScheme == .dark ? 0.25 : 0.08), radius: 6, y: 2)
                            } else {
                                Capsule()
                                    .fill(colorScheme == .dark ? Color.white.opacity(0.14) : Color.white)
                                    .shadow(color: Color.black.opacity(colorScheme == .dark ? 0.25 : 0.08), radius: 6, y: 2)
                                    .matchedGeometryEffect(id: "segmented-pill", in: highlightNS)
                            }
                        }
                    }
                    .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(active ? .isSelected : [])
            }
        }
        .padding(4)
        .background(LaPlumaPalette.cardFill(colorScheme), in: .capsule)
        .overlay {
            Capsule()
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        }
        #if os(macOS)
        .fixedSize(horizontal: true, vertical: false)
        .frame(maxWidth: .infinity, alignment: .leading)
        #endif
    }
}
