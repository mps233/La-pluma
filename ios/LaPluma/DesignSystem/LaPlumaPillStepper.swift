import SwiftUI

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
                .font(.subheadline.weight(.medium))
            Spacer()
            HStack(spacing: 0) {
                Button("减少 \(title)", systemImage: "minus") {
                    if value > range.lowerBound { value -= 1 }
                }
                .labelStyle(.iconOnly)
                .font(.caption.bold())
                #if os(iOS)
                .frame(minWidth: 44, minHeight: 44)
                #else
                .frame(width: 32, height: 30)
                #endif
                .contentShape(.rect)
                .disabled(value <= range.lowerBound)

                Text("\(value)")
                    .font(.subheadline.bold())
                    .monospacedDigit()
                    .frame(minWidth: 32)

                Button("增加 \(title)", systemImage: "plus") {
                    if value < range.upperBound { value += 1 }
                }
                .labelStyle(.iconOnly)
                .font(.caption.bold())
                #if os(iOS)
                .frame(minWidth: 44, minHeight: 44)
                #else
                .frame(width: 32, height: 30)
                #endif
                .contentShape(.rect)
                .disabled(value >= range.upperBound)
            }
            .foregroundStyle(.primary)
            .background(LaPlumaPalette.cardMutedFill(colorScheme, style: surfaceStyle), in: .capsule)
            .overlay {
                Capsule()
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: surfaceStyle), lineWidth: 1)
            }
            .buttonStyle(.plain)
        }
    }
}
