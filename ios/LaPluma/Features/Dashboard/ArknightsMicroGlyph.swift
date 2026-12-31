import SwiftUI

enum ArknightsMicroStatKind: Hashable, Sendable {
    case daily
    case weekly
    case campaign
    case drone
}

/// Vector Arknights in-game micro glyphs (24x24 design grid): Daily 24, Weekly 7, Annihilation emblem, Base Drone.
struct ArknightsMicroGlyph: View {
    let kind: ArknightsMicroStatKind
    let size: CGFloat

    var body: some View {
        Canvas { context, canvasSize in
            let s = min(canvasSize.width, canvasSize.height) / 24.0
            let p: (CGFloat, CGFloat) -> CGPoint = { CGPoint(x: $0 * s, y: $1 * s) }
            let roundStroke: (CGFloat) -> StrokeStyle = { StrokeStyle(lineWidth: $0 * s, lineCap: .round, lineJoin: .round) }

            switch kind {
            case .daily:
                var topArc = Path()
                topArc.addArc(center: p(12, 12), radius: 8.8 * s, startAngle: .degrees(-88), endAngle: .degrees(-8), clockwise: false)
                context.stroke(topArc, with: .foreground, style: roundStroke(2.1))

                var topHead = Path()
                topHead.move(to: p(22.8, 9.6))
                topHead.addLine(to: p(20.4, 13.4))
                topHead.addLine(to: p(17.6, 10.2))
                topHead.closeSubpath()
                context.fill(topHead, with: .foreground)

                var botArc = Path()
                botArc.addArc(center: p(12, 12), radius: 8.8 * s, startAngle: .degrees(92), endAngle: .degrees(172), clockwise: false)
                context.stroke(botArc, with: .foreground, style: roundStroke(2.1))

                var botHead = Path()
                botHead.move(to: p(1.2, 14.4))
                botHead.addLine(to: p(3.6, 10.6))
                botHead.addLine(to: p(6.4, 13.8))
                botHead.closeSubpath()
                context.fill(botHead, with: .foreground)

                var two = Path()
                two.move(to: p(7.2, 10.1))
                two.addCurve(to: p(11.1, 10.2), control1: p(7.4, 8.5), control2: p(11.1, 8.6))
                two.addCurve(to: p(7.3, 14.3), control1: p(11.1, 11.4), control2: p(8.8, 12.6))
                two.addLine(to: p(7.3, 15.3))
                two.addLine(to: p(11.3, 15.3))
                context.stroke(two, with: .foreground, style: roundStroke(1.8))

                var four = Path()
                four.move(to: p(16.2, 15.3))
                four.addLine(to: p(16.2, 8.7))
                four.addLine(to: p(12.9, 13.2))
                four.addLine(to: p(17.3, 13.2))
                context.stroke(four, with: .foreground, style: roundStroke(1.8))

            case .weekly:
                let box = Path(roundedRect: CGRect(x: 3.2 * s, y: 5 * s, width: 17.6 * s, height: 15.8 * s), cornerRadius: 3 * s)
                context.stroke(box, with: .foreground, style: roundStroke(2.0))

                var bar = Path()
                bar.move(to: p(3.2, 9.4))
                bar.addLine(to: p(20.8, 9.4))
                context.stroke(bar, with: .foreground, style: roundStroke(2.0))

                var pins = Path()
                pins.move(to: p(8, 2.8))
                pins.addLine(to: p(8, 6.2))
                pins.move(to: p(16, 2.8))
                pins.addLine(to: p(16, 6.2))
                context.stroke(pins, with: .foreground, style: roundStroke(2.2))

                var seven = Path()
                seven.move(to: p(9.4, 12.2))
                seven.addLine(to: p(14.8, 12.2))
                seven.addLine(to: p(11.1, 18))
                context.stroke(seven, with: .foreground, style: roundStroke(2.1))

            case .campaign:
                var outer = Path()
                outer.move(to: p(12, 3.2))
                outer.addLine(to: p(20.8, 12))
                outer.addLine(to: p(12, 20.8))
                outer.addLine(to: p(3.2, 12))
                outer.closeSubpath()
                context.stroke(outer, with: .foreground, style: roundStroke(1.9))

                var inner = Path()
                inner.move(to: p(12, 8.4))
                inner.addLine(to: p(15.6, 12))
                inner.addLine(to: p(12, 15.6))
                inner.addLine(to: p(8.4, 12))
                inner.closeSubpath()
                context.stroke(inner, with: .foreground, style: roundStroke(1.6))

                var hilts = Path()
                hilts.move(to: p(3.5, 3.5)); hilts.addLine(to: p(7.6, 7.6))
                hilts.move(to: p(20.5, 3.5)); hilts.addLine(to: p(16.4, 7.6))
                hilts.move(to: p(3.5, 20.5)); hilts.addLine(to: p(7.6, 16.4))
                hilts.move(to: p(20.5, 20.5)); hilts.addLine(to: p(16.4, 16.4))
                context.stroke(hilts, with: .foreground, style: roundStroke(1.8))

                var guards = Path()
                guards.move(to: p(4.8, 7.6)); guards.addLine(to: p(7.6, 4.8))
                guards.move(to: p(16.4, 4.8)); guards.addLine(to: p(19.2, 7.6))
                guards.move(to: p(4.8, 16.4)); guards.addLine(to: p(7.6, 19.2))
                guards.move(to: p(16.4, 19.2)); guards.addLine(to: p(19.2, 16.4))
                context.stroke(guards, with: .foreground, style: roundStroke(1.7))

            case .drone:
                let core = Path(roundedRect: CGRect(x: 8.3 * s, y: 8.3 * s, width: 7.4 * s, height: 7.4 * s), cornerRadius: 1.8 * s)
                context.fill(core, with: .foreground)

                var arms = Path()
                arms.move(to: p(9.2, 9.2)); arms.addLine(to: p(4.6, 4.6))
                arms.move(to: p(14.8, 9.2)); arms.addLine(to: p(19.4, 4.6))
                arms.move(to: p(9.2, 14.8)); arms.addLine(to: p(4.6, 19.4))
                arms.move(to: p(14.8, 14.8)); arms.addLine(to: p(19.4, 19.4))
                context.stroke(arms, with: .foreground, style: roundStroke(2.1))

                var rotors = Path()
                rotors.move(to: p(2.6, 6.6)); rotors.addLine(to: p(6.6, 2.6))
                rotors.move(to: p(17.4, 2.6)); rotors.addLine(to: p(21.4, 6.6))
                rotors.move(to: p(2.6, 17.4)); rotors.addLine(to: p(6.6, 21.4))
                rotors.move(to: p(17.4, 21.4)); rotors.addLine(to: p(21.4, 17.4))
                context.stroke(rotors, with: .foreground, style: roundStroke(2.1))
            }
        }
        .frame(width: size, height: size)
    }
}

/// Official Arknights Elite phase emblem (1:1 with Web `ElitePhaseIcon`):
/// - E0: hollow diamond
/// - E1: single chevron crest + lower diamond
/// - E2: official PRTS double-chevron wings (`prts-training`)
struct ArknightsEliteGlyph: View {
    let phase: Int
    let size: CGFloat

    var body: some View {
        let clamped = max(0, min(2, phase))
        if clamped == 2 {
            LaPlumaGlyphView(.training, size: size)
        } else {
            Canvas { context, canvasSize in
                let s = min(canvasSize.width, canvasSize.height) / 24.0
                let p: (CGFloat, CGFloat) -> CGPoint = { CGPoint(x: $0 * s, y: $1 * s) }
                if clamped == 1 {
                    var chevron = Path()
                    chevron.move(to: p(3.6, 13.6))
                    chevron.addLine(to: p(12, 5.4))
                    chevron.addLine(to: p(20.4, 13.6))
                    chevron.addLine(to: p(18.1, 15.9))
                    chevron.addLine(to: p(12, 9.9))
                    chevron.addLine(to: p(5.9, 15.9))
                    chevron.closeSubpath()
                    context.fill(chevron, with: .foreground)

                    var diamond = Path()
                    diamond.move(to: p(12, 13.2))
                    diamond.addLine(to: p(15.4, 16.6))
                    diamond.addLine(to: p(12, 20.0))
                    diamond.addLine(to: p(8.6, 16.6))
                    diamond.closeSubpath()
                    context.stroke(diamond, with: .foreground, style: StrokeStyle(lineWidth: 1.9 * s, lineJoin: .round))
                } else {
                    var diamond = Path()
                    diamond.move(to: p(12, 5.4))
                    diamond.addLine(to: p(18.6, 12.0))
                    diamond.addLine(to: p(12, 18.6))
                    diamond.addLine(to: p(5.4, 12.0))
                    diamond.closeSubpath()
                    context.stroke(diamond, with: .foreground, style: StrokeStyle(lineWidth: 1.9 * s, lineJoin: .round))
                }
            }
            .frame(width: size, height: size)
        }
    }
}

/// Official Arknights 3-pip triangular skill mastery emblem (M1 / M2 / M3).
/// Uses high-contrast solid vs pure hollow diamonds so confirmed, in-training, and pending ranks read unmistakably at small sizes.
struct ArknightsMasteryPipsGlyph: View {
    let confirmed: Int
    let target: Int
    let isTraining: Bool
    let tint: Color
    let size: CGFloat

    var body: some View {
        let clampedConfirmed = max(0, min(3, confirmed))
        let clampedTarget = max(clampedConfirmed, min(3, target))
        let activePip = isTraining ? min(3, clampedConfirmed + 1) : 0

        Canvas { context, canvasSize in
            let s = min(canvasSize.width, canvasSize.height) / 18.0
            let centers: [CGPoint] = [
                CGPoint(x: 9.0 * s, y: 3.9 * s),
                CGPoint(x: 4.1 * s, y: 12.9 * s),
                CGPoint(x: 13.9 * s, y: 12.9 * s),
            ]
            let r = 3.1 * s

            for (idx, center) in centers.enumerated() {
                let rank = idx + 1
                var diamond = Path()
                diamond.move(to: CGPoint(x: center.x, y: center.y - r))
                diamond.addLine(to: CGPoint(x: center.x + r, y: center.y))
                diamond.addLine(to: CGPoint(x: center.x, y: center.y + r))
                diamond.addLine(to: CGPoint(x: center.x - r, y: center.y))
                diamond.closeSubpath()

                if rank <= clampedConfirmed {
                    context.fill(diamond, with: .color(tint))
                } else if rank == activePip {
                    context.stroke(diamond, with: .color(tint), style: StrokeStyle(lineWidth: 1.45 * s, lineJoin: .miter))
                } else if rank <= clampedTarget {
                    context.stroke(diamond, with: .color(Color.secondary.opacity(0.48)), style: StrokeStyle(lineWidth: 1.25 * s, lineJoin: .miter))
                } else {
                    context.stroke(diamond, with: .color(Color.secondary.opacity(0.22)), style: StrokeStyle(lineWidth: 1.0 * s, lineJoin: .miter))
                }
            }
        }
        .frame(width: size, height: size)
    }
}

/// Compact 3-stage Arknights module level bar emblem (Lv.1 / Lv.2 / Lv.3).
struct ArknightsModuleStagePips: View {
    let current: Int
    let target: Int
    let tint: Color

    var body: some View {
        HStack(spacing: 2) {
            ForEach(1...3, id: \.self) { lv in
                RoundedRectangle(cornerRadius: 1.2, style: .continuous)
                    .fill(
                        lv <= current
                            ? tint
                            : (lv <= target ? tint.opacity(0.30) : Color.secondary.opacity(0.18))
                    )
                    .frame(width: 6, height: 4)
            }
        }
    }
}
