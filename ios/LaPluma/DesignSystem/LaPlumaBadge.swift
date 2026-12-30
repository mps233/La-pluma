import SwiftUI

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
                .font(.caption.weight(.semibold))
                .monospacedDigit()
        }
        .foregroundStyle(tint)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(tint.opacity(0.14), in: .capsule)
    }
}
