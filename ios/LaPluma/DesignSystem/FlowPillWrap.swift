import SwiftUI

/// Reusable horizontal wrapping `Layout` shared by Dashboard open-stage pills and Combat chips.
struct FlowWrapLayout: Layout {
    var horizontalSpacing: CGFloat = 6
    var verticalSpacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxW = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowH: CGFloat = 0
        var maxRowW: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > maxW {
                maxRowW = max(maxRowW, x - horizontalSpacing)
                x = 0
                y += rowH + verticalSpacing
                rowH = 0
            }
            rowH = max(rowH, size.height)
            x += size.width + horizontalSpacing
        }
        if x > 0 {
            maxRowW = max(maxRowW, x - horizontalSpacing)
        }
        return CGSize(width: min(maxW, maxRowW), height: y + rowH)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowH: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX {
                x = bounds.minX
                y += rowH + verticalSpacing
                rowH = 0
            }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            rowH = max(rowH, size.height)
            x += size.width + horizontalSpacing
        }
    }
}

/// Simple horizontal wrapping layout for open stage pills.
struct FlowPillWrap<Data: RandomAccessCollection, Content: View>: View where Data.Element: Identifiable {
    let items: Data
    @ContentBuilder let content: (Data.Element) -> Content

    var body: some View {
        FlowWrapLayout(horizontalSpacing: 4.5, verticalSpacing: 4.5) {
            ForEach(items) { item in
                content(item)
            }
        }
    }
}
