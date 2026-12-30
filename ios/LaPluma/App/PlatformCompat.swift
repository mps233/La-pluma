import SwiftUI

// MARK: - Cross-Platform Image

#if os(macOS)
typealias PlatformImage = NSImage
#else
typealias PlatformImage = UIImage
#endif

extension PlatformImage {
    static func fromData(_ data: Data) -> PlatformImage? {
        PlatformImage(data: data)
    }
}

extension Image {
    init(platformImage: PlatformImage) {
        #if os(macOS)
        self.init(nsImage: platformImage)
        #else
        self.init(uiImage: platformImage)
        #endif
    }
}

// MARK: - Cross-Platform Semantic System Colors

extension Color {
    static var laPlumaSystemBackground: Color {
        #if os(macOS)
        Color(nsColor: .windowBackgroundColor)
        #else
        Color(.systemBackground)
        #endif
    }

    static var laPlumaSystemGroupedBackground: Color {
        #if os(macOS)
        Color(nsColor: .windowBackgroundColor)
        #else
        Color(.systemGroupedBackground)
        #endif
    }

    static var laPlumaSecondarySystemGroupedBackground: Color {
        #if os(macOS)
        Color(nsColor: .controlBackgroundColor)
        #else
        Color(.secondarySystemGroupedBackground)
        #endif
    }

    static var laPlumaTertiaryFill: Color {
        #if os(macOS)
        Color.primary.opacity(0.08)
        #else
        Color(.tertiarySystemFill)
        #endif
    }

    static var laPlumaQuaternaryFill: Color {
        #if os(macOS)
        Color.primary.opacity(0.05)
        #else
        Color(.quaternarySystemFill)
        #endif
    }

    /// Lagoon teal accent matching Web desktop's 「自动专精中」 status palette (#46f0c6 / #28d3aa).
    static func laPlumaMasteryAccent(_ scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0.275, green: 0.941, blue: 0.776)
            : Color(red: 0.055, green: 0.620, blue: 0.502)
    }
}

// MARK: - Cross-Platform Keyboard & Autocapitalization

enum LaPlumaKeyboardKind {
    case `default`
    case URL
    case numberPad
    case numbersAndPunctuation
}

enum LaPlumaAutocapKind {
    case never
    case sentences
    case characters
}

extension View {
    @ContentBuilder
    func laPlumaInlineNavigationTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    @ContentBuilder
    func laPlumaAutocapitalization(_ kind: LaPlumaAutocapKind) -> some View {
        #if os(iOS)
        switch kind {
        case .never:
            textInputAutocapitalization(.never)
        case .sentences:
            textInputAutocapitalization(.sentences)
        case .characters:
            textInputAutocapitalization(.characters)
        }
        #else
        self
        #endif
    }

    @ContentBuilder
    func laPlumaKeyboard(_ kind: LaPlumaKeyboardKind) -> some View {
        #if os(iOS)
        switch kind {
        case .default:
            keyboardType(.default)
        case .URL:
            keyboardType(.URL)
        case .numberPad:
            keyboardType(.numberPad)
        case .numbersAndPunctuation:
            keyboardType(.numbersAndPunctuation)
        }
        #else
        self
        #endif
    }

    @ContentBuilder
    func laPlumaScrollDismissesKeyboard() -> some View {
        #if os(iOS)
        scrollDismissesKeyboard(.interactively)
        #else
        self
        #endif
    }

    @ContentBuilder
    func laPlumaStatusBarHidden() -> some View {
        #if os(iOS)
        statusBarHidden(true)
            .persistentSystemOverlays(.hidden)
        #else
        self
        #endif
    }

    @ContentBuilder
    func laPlumaFullScreenOrSheet<Content: View>(
        isPresented: Binding<Bool>,
        @ContentBuilder content: @escaping () -> Content
    ) -> some View {
        #if os(iOS)
        fullScreenCover(isPresented: isPresented, content: content)
        #else
        sheet(isPresented: isPresented) {
            content()
                .frame(minWidth: 960, idealWidth: 1180, minHeight: 580, idealHeight: 700)
        }
        #endif
    }

    @ContentBuilder
    func laPlumaDesktopReadable(maxWidth: CGFloat = LaPlumaMetrics.pageMaxWidth) -> some View {
        #if os(macOS)
        padding(.horizontal, LaPlumaMetrics.pageHorizontalPadding)
            .padding(.top, LaPlumaMetrics.pageTopPadding)
            .padding(.bottom, LaPlumaMetrics.pageBottomPadding)
            .frame(maxWidth: maxWidth)
            .frame(maxWidth: .infinity)
        #else
        padding(.horizontal, LaPlumaMetrics.pageHorizontalPadding)
            .padding(.top, LaPlumaMetrics.pageTopPadding)
            .padding(.bottom, LaPlumaMetrics.pageBottomPadding)
        #endif
    }

    /// Removes macOS's default grey bezel and automatic dropdown chevron on custom-labeled Menu controls.
    @ContentBuilder
    func laPlumaCleanMenu() -> some View {
        #if os(macOS)
        menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
        #else
        self
        #endif
    }
}

extension ToolbarItemPlacement {
    static var laPlumaLeading: ToolbarItemPlacement {
        #if os(iOS)
        .topBarLeading
        #else
        .navigation
        #endif
    }

    static var laPlumaTrailing: ToolbarItemPlacement {
        #if os(iOS)
        .topBarTrailing
        #else
        .automatic
        #endif
    }

    static var laPlumaSheetDismiss: ToolbarItemPlacement {
        .confirmationAction
    }
}
