import SwiftUI

enum AndroidNavGlyphKind: Sendable {
    case back
    case home
    case recents
}

/// Optically balanced vector icons for Android's Back / Home / Recents keys.
struct AndroidNavGlyph: View {
    let kind: AndroidNavGlyphKind
    var size: CGFloat = 15
    var lineWidth: CGFloat = 1.75

    private var strokeStyle: StrokeStyle {
        StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round)
    }

    var body: some View {
        ZStack {
            switch kind {
            case .back:
                AndroidBackChevronShape()
                    .stroke(style: strokeStyle)
                    .frame(width: size, height: size)
            case .home:
                Circle()
                    .stroke(style: strokeStyle)
                    .frame(width: size * 0.72, height: size * 0.72)
            case .recents:
                RoundedRectangle(cornerRadius: size * 0.22)
                    .stroke(style: strokeStyle)
                    .frame(width: size * 0.68, height: size * 0.68)
            }
        }
        .frame(width: size, height: size)
    }
}

private struct AndroidBackChevronShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let midY = rect.midY
        let leftX = rect.minX + rect.width * 0.28
        let rightX = rect.maxX - rect.width * 0.26
        let topY = rect.minY + rect.height * 0.14
        let bottomY = rect.maxY - rect.height * 0.14
        path.move(to: CGPoint(x: rightX, y: topY))
        path.addLine(to: CGPoint(x: leftX, y: midY))
        path.addLine(to: CGPoint(x: rightX, y: bottomY))
        return path
    }
}
