import SwiftUI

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
