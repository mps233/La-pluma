import SwiftUI

/// Styled recessed input field matching Web `.app-input`.
struct LaPlumaTextField: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.laPlumaSurfaceStyle) private var surfaceStyle
    let label: String
    let placeholder: String
    @Binding var text: String
    var isSecure: Bool = false
    var keyboard: LaPlumaKeyboardKind = .default
    var autocap: LaPlumaAutocapKind = .never

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Group {
                if isSecure {
                    SecureField(placeholder, text: $text)
                } else {
                    TextField(placeholder, text: $text)
                        .laPlumaKeyboard(keyboard)
                        .laPlumaAutocapitalization(autocap)
                        .autocorrectionDisabled()
                }
            }
            .textFieldStyle(.plain)
            .font(.subheadline)
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(
                LaPlumaPalette.cardMutedFill(colorScheme, style: surfaceStyle),
                in: .rect(cornerRadius: 12)
            )
            .overlay {
                RoundedRectangle(cornerRadius: 12)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: surfaceStyle), lineWidth: 1)
            }
        }
    }
}
