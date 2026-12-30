#if os(macOS)
import SwiftUI

/// Clean desktop configuration section container without nested AppKit grouped-Form chrome.
struct MacConfigSection<Trailing: View, Content: View>: View {
    @Environment(\.colorScheme) private var colorScheme

    let title: String
    let subtitle: String?
    @ViewBuilder let trailing: () -> Trailing
    @ViewBuilder let content: () -> Content

    init(
        title: String,
        subtitle: String? = nil,
        @ViewBuilder trailing: @escaping () -> Trailing = { EmptyView() },
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.title = title
        self.subtitle = subtitle
        self.trailing = trailing
        self.content = content
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.system(size: 11))
                            .foregroundStyle(.tertiary)
                    }
                }
                Spacer(minLength: 4)
                trailing()
            }
            .padding(.horizontal, 2)

            VStack(alignment: .leading, spacing: 10) {
                content()
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                LaPlumaPalette.cardMutedFill(colorScheme),
                in: .rect(cornerRadius: 12)
            )
            .overlay {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
            }
        }
    }
}

/// Compact 2-column-ready toggle tile for macOS task parameter forms.
struct MacConfigToggleTile: View {
    @Environment(\.colorScheme) private var colorScheme

    let title: String
    var subtitle: String? = nil
    @Binding var isOn: Bool
    var disabled: Bool = false

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(disabled ? .tertiary : .primary)
                    .lineLimit(1)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 6)
            Toggle(title, isOn: $isOn)
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.small)
                .tint(Color.accentColor)
                .disabled(disabled)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, subtitle == nil ? 8 : 9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LaPlumaPalette.cardFill(colorScheme).opacity(colorScheme == .dark ? 0.72 : 0.90),
            in: .rect(cornerRadius: 10)
        )
        .overlay {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 0.75)
        }
        .opacity(disabled ? 0.55 : 1)
    }
}

/// Compact macOS labeled text field matching ConfigView & NotificationSettingsCard.
struct MacConfigTextField: View {
    @Environment(\.colorScheme) private var colorScheme

    let label: String
    let placeholder: String
    @Binding var text: String
    var monospaced: Bool = false

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(.secondary)
            TextField(label, text: $text, prompt: Text(placeholder))
                .labelsHidden()
                .textFieldStyle(.plain)
                .font(monospaced ? .system(size: 12.5, design: .monospaced) : .system(size: 12.5))
                .autocorrectionDisabled()
                .padding(.horizontal, 10)
                .frame(height: 32)
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                .background(
                    LaPlumaPalette.cardFill(colorScheme).opacity(colorScheme == .dark ? 0.80 : 0.96),
                    in: .rect(cornerRadius: 9)
                )
                .overlay {
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
    }
}

/// Compact macOS labeled native capsule Picker field.
struct MacConfigPickerField<SelectionValue: Hashable, Content: View>: View {
    let label: String
    @Binding var selection: SelectionValue
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(.secondary)
            Picker(label, selection: $selection) {
                content()
            }
            .labelsHidden()
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: 32)
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
    }
}

/// Compact macOS inline numeric stepper tile with human-readable formatted value.
struct MacConfigStepperTile: View {
    @Environment(\.colorScheme) private var colorScheme

    let title: String
    let valueLabel: String
    @Binding var value: Int
    let range: ClosedRange<Int>

    var body: some View {
        HStack(spacing: 8) {
            Text(title)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(.primary)
                .lineLimit(1)
            Spacer(minLength: 4)
            HStack(spacing: 0) {
                Button("减少\(title)", systemImage: "minus") {
                    if value > range.lowerBound { value -= 1 }
                }
                .labelStyle(.iconOnly)
                .font(.system(size: 10.5, weight: .bold))
                .frame(width: 26, height: 26)
                .contentShape(.rect)
                .disabled(value <= range.lowerBound)
                .opacity(value <= range.lowerBound ? 0.35 : 1)

                Text(valueLabel)
                    .font(.system(size: 12, weight: .semibold).monospacedDigit())
                    .foregroundStyle(value == range.lowerBound ? .secondary : .primary)
                    .frame(minWidth: 46)
                    .padding(.horizontal, 4)

                Button("增加\(title)", systemImage: "plus") {
                    if value < range.upperBound { value += 1 }
                }
                .labelStyle(.iconOnly)
                .font(.system(size: 10.5, weight: .bold))
                .frame(width: 26, height: 26)
                .contentShape(.rect)
                .disabled(value >= range.upperBound)
                .opacity(value >= range.upperBound ? 0.35 : 1)
            }
            .buttonStyle(.plain)
            .background(
                LaPlumaPalette.cardMutedFill(colorScheme),
                in: .capsule
            )
            .overlay {
                Capsule()
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 0.75)
            }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LaPlumaPalette.cardFill(colorScheme).opacity(colorScheme == .dark ? 0.72 : 0.90),
            in: .rect(cornerRadius: 10)
        )
        .overlay {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 0.75)
        }
    }
}

/// Clean collapsible advanced section for macOS task configs.
struct MacConfigDisclosure<Content: View>: View {
    @Environment(\.colorScheme) private var colorScheme

    let title: String
    var subtitle: String? = nil
    @Binding var isExpanded: Bool
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) {
                    isExpanded.toggle()
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(.secondary)
                        .rotationEffect(.degrees(isExpanded ? 90 : 0))
                        .frame(width: 14)

                    Text(title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.primary)

                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.system(size: 11))
                            .foregroundStyle(.tertiary)
                            .lineLimit(1)
                    }

                    Spacer(minLength: 4)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)

            if isExpanded {
                Rectangle()
                    .fill(LaPlumaPalette.divider(colorScheme))
                    .frame(height: 1)
                    .padding(.horizontal, 12)

                VStack(alignment: .leading, spacing: 10) {
                    content()
                }
                .padding(12)
            }
        }
        .background(
            LaPlumaPalette.cardMutedFill(colorScheme),
            in: .rect(cornerRadius: 12)
        )
        .overlay {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        }
    }
}

/// Interactive selectable chip for facilities, stars, factions, and theme presets.
struct MacConfigChip: View {
    @Environment(\.colorScheme) private var colorScheme

    let title: String
    let isSelected: Bool
    var tint: Color = .accentColor
    var showCheckmark: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if showCheckmark && isSelected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 10, weight: .bold))
                }
                Text(title)
                    .font(.system(size: 12, weight: isSelected ? .semibold : .medium))
            }
            .padding(.horizontal, 10)
            .frame(height: 28)
            .foregroundStyle(isSelected ? tint : .secondary)
            .background(
                isSelected
                    ? tint.opacity(colorScheme == .dark ? 0.20 : 0.14)
                    : LaPlumaPalette.cardFill(colorScheme).opacity(colorScheme == .dark ? 0.65 : 0.90),
                in: .capsule
            )
            .overlay {
                Capsule()
                    .strokeBorder(
                        isSelected ? tint.opacity(0.45) : LaPlumaPalette.cardBorder(colorScheme),
                        lineWidth: 0.75
                    )
            }
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
    }
}
#endif
