import SwiftUI

/// Smooth GPU-animated bottom-up sinusoidal liquid reservoir driven by SwiftUI TimelineView + Canvas.
struct SanityLiquidWaveLayer: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let percent: Double
    let tone: Color
    let isFull: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: reduceMotion)) { timeline in
            Canvas { context, size in
                let t = reduceMotion ? 0 : timeline.date.timeIntervalSinceReferenceDate
                let clamped = max(0, min(100, percent))
                let fillFraction: Double = clamped <= 0 ? 0 : (isFull ? 0.74 : max(0.16, min(0.72, 0.14 + clamped * 0.0058)))
                let waterLineY = size.height * (1.0 - fillFraction)

                let topOpacity = colorScheme == .dark ? 0.24 : 0.17
                let bottomOpacity = colorScheme == .dark ? 0.09 : 0.05
                let backOpacity = colorScheme == .dark ? 0.13 : 0.10

                // Back slower wave
                var backPath = Path()
                let ampBack: CGFloat = isFull ? 3.2 : 4.5
                let wavelengthBack = size.width * 1.15
                backPath.move(to: CGPoint(x: 0, y: size.height))
                for x in stride(from: 0, through: size.width, by: 4) {
                    let phase = (Double(x) / Double(wavelengthBack)) * .pi * 2.0 - t * 0.65
                    let y = waterLineY - 2 + CGFloat(sin(phase)) * ampBack
                    backPath.addLine(to: CGPoint(x: x, y: y))
                }
                backPath.addLine(to: CGPoint(x: size.width, y: size.height))
                backPath.closeSubpath()
                context.fill(backPath, with: .color(tone.opacity(backOpacity)))

                // Front primary wave
                var frontPath = Path()
                let ampFront: CGFloat = isFull ? 2.4 : 3.5
                let wavelengthFront = size.width * 0.85
                frontPath.move(to: CGPoint(x: 0, y: size.height))
                for x in stride(from: 0, through: size.width, by: 4) {
                    let phase = (Double(x) / Double(wavelengthFront)) * .pi * 2.0 + t * 1.05
                    let y = waterLineY + CGFloat(sin(phase)) * ampFront
                    frontPath.addLine(to: CGPoint(x: x, y: y))
                }
                frontPath.addLine(to: CGPoint(x: size.width, y: size.height))
                frontPath.closeSubpath()

                let gradient = Gradient(colors: [tone.opacity(topOpacity), tone.opacity(bottomOpacity)])
                context.fill(
                    frontPath,
                    with: .linearGradient(
                        gradient,
                        startPoint: CGPoint(x: size.width / 2, y: waterLineY),
                        endPoint: CGPoint(x: size.width / 2, y: size.height)
                    )
                )
            }
        }
        .allowsHitTesting(false)
    }
}
