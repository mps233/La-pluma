import SwiftUI

/// A single continuous vector silhouette for the fused inverted-L Bento card
/// (top-right status arm + bottom-right launch deck) with a smooth concave inner fillet.
struct InvertedLCardShape: Shape {
    /// Width of the left notch (top-left Sanity card + gap).
    var notchWidth: CGFloat
    /// Height of the top-left notch (top-left Sanity card + gap).
    var notchHeight: CGFloat
    /// Corner radius for both outer corners and the inner concave fillet.
    var cornerRadius: CGFloat = 18

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(notchWidth, notchHeight) }
        set {
            notchWidth = newValue.first
            notchHeight = newValue.second
        }
    }

    func path(in rect: CGRect) -> Path {
        let w = rect.width
        let h = rect.height
        let r = min(cornerRadius, min(w, h) / 4)
        let nx = max(r * 2, min(w - r * 2, notchWidth))
        let ny = max(r * 2, min(h - r * 2, notchHeight))

        var p = Path()
        // Start at top edge of upper-right arm (after top-left corner of arm)
        p.move(to: CGPoint(x: nx + r, y: 0))
        // Top edge -> top-right corner
        p.addLine(to: CGPoint(x: w - r, y: 0))
        p.addArc(
            center: CGPoint(x: w - r, y: r),
            radius: r,
            startAngle: .degrees(-90),
            endAngle: .degrees(0),
            clockwise: false
        )
        // Right edge -> bottom-right corner
        p.addLine(to: CGPoint(x: w, y: h - r))
        p.addArc(
            center: CGPoint(x: w - r, y: h - r),
            radius: r,
            startAngle: .degrees(0),
            endAngle: .degrees(90),
            clockwise: false
        )
        // Bottom edge -> bottom-left corner
        p.addLine(to: CGPoint(x: r, y: h))
        p.addArc(
            center: CGPoint(x: r, y: h - r),
            radius: r,
            startAngle: .degrees(90),
            endAngle: .degrees(180),
            clockwise: false
        )
        // Lower-left vertical edge -> step top-left outer corner
        p.addLine(to: CGPoint(x: 0, y: ny + r))
        p.addArc(
            center: CGPoint(x: r, y: ny + r),
            radius: r,
            startAngle: .degrees(180),
            endAngle: .degrees(270),
            clockwise: false
        )
        // Step horizontal edge -> CONCAVE inner fillet curving up into the upper-right arm
        p.addLine(to: CGPoint(x: nx - r, y: ny))
        p.addArc(
            center: CGPoint(x: nx - r, y: ny - r),
            radius: r,
            startAngle: .degrees(90),
            endAngle: .degrees(0),
            clockwise: true
        )
        // Upper-right arm left vertical edge -> top-left outer corner of arm
        p.addLine(to: CGPoint(x: nx, y: r))
        p.addArc(
            center: CGPoint(x: nx + r, y: r),
            radius: r,
            startAngle: .degrees(180),
            endAngle: .degrees(270),
            clockwise: false
        )
        p.closeSubpath()
        return p
    }
}
