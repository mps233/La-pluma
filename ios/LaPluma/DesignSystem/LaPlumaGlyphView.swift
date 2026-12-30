import SwiftUI

/// Renders either an Arknights PRTS template vector asset (`prts-*`) or an SF Symbol seamlessly.
struct LaPlumaGlyphView: View {
    let name: String
    var size: CGFloat = 15
    var weight: Font.Weight = .semibold

    init(_ name: String, size: CGFloat = 15, weight: Font.Weight = .semibold) {
        self.name = name
        self.size = size
        self.weight = weight
    }

    init(_ glyph: PrtsGlyph, size: CGFloat = 15) {
        self.name = glyph.assetName
        self.size = size
        self.weight = .semibold
    }

    var body: some View {
        if name.hasPrefix("prts-") {
            Image(name)
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .frame(width: size, height: size)
        } else {
            Image(systemName: name)
                .font(.system(size: size, weight: weight))
        }
    }
}
