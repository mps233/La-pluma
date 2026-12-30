#if os(macOS)
import SwiftUI

/// Progressive variable-blur + tonal fade mask beneath the floating top bar,
/// cleanly reaching zero opacity before the resting card top edge (y = 68pt).
struct MacTopScrollFadeMask: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let base = LaPlumaPalette.canvasBase(colorScheme)
        ZStack {
            Rectangle()
                .fill(.ultraThinMaterial)
                .mask {
                    LinearGradient(
                        stops: [
                            .init(color: .black, location: 0.0),
                            .init(color: .black, location: 0.56),
                            .init(color: .black.opacity(0.40), location: 0.80),
                            .init(color: .clear, location: 1.0),
                        ],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                }

            LinearGradient(
                stops: [
                    .init(color: base.opacity(colorScheme == .dark ? 0.94 : 0.92), location: 0.0),
                    .init(color: base.opacity(colorScheme == .dark ? 0.82 : 0.78), location: 0.56),
                    .init(color: base.opacity(colorScheme == .dark ? 0.28 : 0.22), location: 0.80),
                    .init(color: base.opacity(0.0), location: 1.0),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        }
        .frame(maxWidth: .infinity)
        .frame(height: 76)
    }
}
#endif
