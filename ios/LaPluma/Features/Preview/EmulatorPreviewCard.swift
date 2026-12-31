import LaPlumaCore
import SwiftUI

/// Inline native Metal WebRTC emulator preview card embedded directly in the Dashboard,
/// matching the Web/PWA layout while adding hardware-locked landscape fullscreen control.
struct EmulatorPreviewCard: View {
    var fillHeight: Bool = false
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase

    @State private var isFullscreen = false
    @State private var wasConnectedBeforeBackground = false
    @State private var navHaptic = false
    @State private var snapshotImage: PlatformImage?
    @State private var isLoadingSnapshot = false
    @State private var snapshotError: String?
    @State private var showClipboardSheet = false
    @State private var showQualityPopover = false
    @State private var hoveredPopoverRow: String?
    @State private var isHoveringClose = false
    @State private var clipboardText = ""
    @State private var isClipboardBusy = false

    private var session: WebRTCPreviewSession { appState.previewSession }

    var body: some View {
        VStack(spacing: 0) {
            headerBar

            viewportArea
                .padding(.horizontal, 10)
                .frame(maxWidth: .infinity, maxHeight: fillHeight ? .infinity : nil, alignment: .center)

            controlBar
        }
        .frame(maxWidth: .infinity, maxHeight: fillHeight ? .infinity : nil)
        .background(
            LaPlumaPalette.cardFill(colorScheme),
            in: .rect(cornerRadius: 18)
        )
        .overlay {
            RoundedRectangle(cornerRadius: 18)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        }
        .shadow(
            color: Color.black.opacity(colorScheme == .dark ? 0.28 : 0.06),
            radius: 12,
            y: 5
        )
        .laPlumaFullScreenOrSheet(isPresented: $isFullscreen) {
            FullscreenPreviewView(session: session, isPresented: $isFullscreen)
        }
        .sheet(isPresented: $showClipboardSheet) {
            clipboardSheet
                .presentationDetents([.medium])
                .scrollIndicators(.never)
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .background {
                wasConnectedBeforeBackground = (session.state == .connected || session.state.isBusy)
                if wasConnectedBeforeBackground {
                    session.stop(alsoStopServer: false)
                }
            } else if newPhase == .active && wasConnectedBeforeBackground {
                wasConnectedBeforeBackground = false
                Task { await session.start(using: appState.client) }
            }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: navHaptic)
    }

    // MARK: - Header

    private var headerBar: some View {
        HStack(spacing: 8) {
            Image(systemName: "iphone.landscape")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(statusAccentColor)
                .frame(width: 28, height: 28)
                .background(
                    (session.state == .connected ? Color.green : Color.laPlumaTertiaryFill)
                        .opacity(session.state == .connected ? 0.16 : 1),
                    in: Circle()
                )

            Text("模拟器画面")
                .font(.system(size: 14, weight: .semibold))

            HStack(spacing: 5) {
                Circle()
                    .fill(statusDotColor)
                    .frame(width: 6, height: 6)
                Text(statusPillTitle)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(session.state == .connected ? .green : (session.state == .error ? .red : .secondary))
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 3.5)
            .background(
                (session.state == .connected ? Color.green : (session.state == .error ? Color.red : Color.laPlumaTertiaryFill))
                    .opacity(session.state == .connected || session.state == .error ? 0.14 : 1),
                in: Capsule()
            )

            Spacer(minLength: 4)

            #if os(macOS)
            Button {
                showQualityPopover.toggle()
            } label: {
                HStack(spacing: 5) {
                    Text(session.quality.rawValue)
                        .font(.system(size: 12.5, weight: .medium))
                    Image(systemName: "chevron.down")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .rotationEffect(.degrees(showQualityPopover ? 180 : 0))
                        .animation(.easeInOut(duration: 0.16), value: showQualityPopover)
                }
                .padding(.horizontal, 4)
            }
            .buttonStyle(.glass)
            .fixedSize()
            .popover(isPresented: $showQualityPopover, arrowEdge: .bottom) {
                macQualityPopoverContent
            }
            .accessibilityLabel("画质与预览工具，当前\(session.quality.rawValue)")
            #else
            Menu {
                previewMenuContent
            } label: {
                HStack(spacing: 3) {
                    Text(session.quality.rawValue)
                        .font(.caption.weight(.medium))
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 9, weight: .semibold))
                }
                .foregroundStyle(.secondary)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(Color.laPlumaTertiaryFill, in: .capsule)
            }
            .accessibilityLabel("画质与预览工具，当前\(session.quality.rawValue)")
            #endif

            if session.state == .connected || session.state.isBusy || snapshotImage != nil {
                Button {
                    navHaptic.toggle()
                    if session.state == .connected || session.state.isBusy {
                        session.stop(alsoStopServer: false)
                    }
                    snapshotImage = nil
                    snapshotError = nil
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption.bold())
                        .foregroundStyle(isHoveringClose ? .primary : .secondary)
                        #if os(iOS)
                        .frame(minWidth: 44, minHeight: 44)
                        #else
                        .frame(width: 28, height: 28)
                        #endif
                        .background(
                            isHoveringClose
                                ? Color.primary.opacity(colorScheme == .dark ? 0.16 : 0.11)
                                : Color.laPlumaTertiaryFill,
                            in: .circle
                        )
                        .contentShape(.circle)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("关闭预览")
                #if os(macOS)
                .help("关闭预览")
                .onHover { hovering in
                    isHoveringClose = hovering
                }
                .onDisappear {
                    isHoveringClose = false
                }
                #endif
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

    @ViewBuilder
    private var previewMenuContent: some View {
        Section("画质预设") {
            ForEach(PreviewQualityPreset.allCases) { preset in
                Button {
                    if session.quality != preset {
                        session.quality = preset
                        if session.state == .connected || session.state.isBusy {
                            Task { await session.start(using: appState.client) }
                        }
                    }
                } label: {
                    HStack {
                        Text("\(preset.rawValue) (\(preset.subtitle))")
                        if session.quality == preset {
                            Image(systemName: "checkmark")
                        }
                    }
                }
            }
        }

        Section("连接线路") {
            ForEach([WebRTCConnectionPath.auto, WebRTCConnectionPath.relay]) { path in
                Button {
                    if session.connectionPath != path {
                        session.connectionPath = path
                        if session.state == .connected || session.state.isBusy || session.state == .error {
                            Task { await session.start(using: appState.client) }
                        }
                    }
                } label: {
                    HStack {
                        Text(path.rawValue)
                        if session.connectionPath == path {
                            Image(systemName: "checkmark")
                        }
                    }
                }
            }
        }

        Section("辅助工具") {
            Button {
                Task { await captureSnapshot() }
            } label: {
                Label("刷新单帧快照", systemImage: "camera")
            }
            Button {
                showClipboardSheet = true
            } label: {
                Label("模拟器剪贴板", systemImage: "doc.on.clipboard")
            }
        }
    }

    #if os(macOS)
    private var macQualityPopoverContent: some View {
        VStack(alignment: .leading, spacing: 6) {
            popoverSectionHeader("画质预设")
            VStack(spacing: 2) {
                ForEach(PreviewQualityPreset.allCases) { preset in
                    let selected = session.quality == preset
                    popoverRowButton(
                        id: "q-\(preset.rawValue)",
                        selected: selected
                    ) {
                        showQualityPopover = false
                        if session.quality != preset {
                            session.quality = preset
                            if session.state == .connected || session.state.isBusy {
                                Task { await session.start(using: appState.client) }
                            }
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Text(preset.rawValue)
                                .font(.system(size: 13, weight: selected ? .semibold : .medium))
                                .foregroundStyle(.primary)
                            Text(preset.subtitle)
                                .font(.system(size: 11.5).monospacedDigit())
                                .foregroundStyle(.secondary)
                            Spacer(minLength: 8)
                            if selected {
                                Image(systemName: "checkmark")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(Color.accentColor)
                            }
                        }
                    }
                }
            }

            Divider()
                .padding(.horizontal, 6)
                .padding(.vertical, 2)

            popoverSectionHeader("连接线路")
            VStack(spacing: 2) {
                ForEach([WebRTCConnectionPath.auto, WebRTCConnectionPath.relay]) { path in
                    let selected = session.connectionPath == path
                    popoverRowButton(
                        id: "p-\(path.rawValue)",
                        selected: selected
                    ) {
                        showQualityPopover = false
                        if session.connectionPath != path {
                            session.connectionPath = path
                            if session.state == .connected || session.state.isBusy || session.state == .error {
                                Task { await session.start(using: appState.client) }
                            }
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Text(path.rawValue)
                                .font(.system(size: 13, weight: selected ? .semibold : .medium))
                                .foregroundStyle(.primary)
                            Spacer(minLength: 8)
                            if selected {
                                Image(systemName: "checkmark")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(Color.accentColor)
                            }
                        }
                    }
                }
            }

            Divider()
                .padding(.horizontal, 6)
                .padding(.vertical, 2)

            popoverSectionHeader("辅助工具")
            VStack(spacing: 2) {
                popoverRowButton(id: "tool-snapshot", selected: false) {
                    showQualityPopover = false
                    Task { await captureSnapshot() }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "camera")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 16)
                        Text("刷新单帧快照")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(.primary)
                        Spacer(minLength: 0)
                    }
                }

                popoverRowButton(id: "tool-clipboard", selected: false) {
                    showQualityPopover = false
                    showClipboardSheet = true
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "doc.on.clipboard")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 16)
                        Text("模拟器剪贴板")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(.primary)
                        Spacer(minLength: 0)
                    }
                }
            }
        }
        .padding(8)
        .frame(width: 244)
        .scrollIndicators(.never)
    }

    private func popoverSectionHeader(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(.tertiary)
            .padding(.horizontal, 8)
            .padding(.top, 2)
    }

    private func popoverRowButton<Label: View>(
        id: String,
        selected: Bool,
        action: @escaping () -> Void,
        @ViewBuilder label: () -> Label
    ) -> some View {
        let isHovered = hoveredPopoverRow == id
        return Button(action: action) {
            label()
                .padding(.horizontal, 8)
                .frame(height: 30)
                .background(
                    isHovered
                        ? Color.primary.opacity(colorScheme == .dark ? 0.11 : 0.07)
                        : (selected ? Color.accentColor.opacity(colorScheme == .dark ? 0.14 : 0.10) : Color.clear),
                    in: .rect(cornerRadius: 8)
                )
                .contentShape(.rect(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .onHover { hovering in
            hoveredPopoverRow = hovering ? id : (hoveredPopoverRow == id ? nil : hoveredPopoverRow)
        }
    }
    #endif

    // MARK: - 16:9 Live Metal Viewport

    private var viewportArea: some View {
        let isConnected = session.state == .connected
        let isDark = colorScheme == .dark

        return ZStack {
            if isConnected {
                Color.black
            } else {
                idleViewportBackground
            }

            #if canImport(WebRTC)
            if session.remoteVideoTrack != nil {
                MetalVideoCanvas(session: session)
                    .opacity(isConnected ? 1 : 0.01)
            }
            #endif

            if !isConnected {
                if let snapshotImage, !session.state.isBusy {
                    ZStack(alignment: .bottomTrailing) {
                        Image(platformImage: snapshotImage)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(Color.black)

                        HStack(spacing: 8) {
                            Button {
                                navHaptic.toggle()
                                Task { await captureSnapshot() }
                            } label: {
                                Label(isLoadingSnapshot ? "刷新中" : "刷新快照", systemImage: "arrow.clockwise")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .padding(.horizontal, 10)
                                    .frame(height: 28)
                            }
                            .buttonStyle(.glass)
                            .disabled(isLoadingSnapshot)

                            Button {
                                navHaptic.toggle()
                                self.snapshotImage = nil
                                Task { await session.start(using: appState.client) }
                            } label: {
                                Label("切至实时", systemImage: "play.fill")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .padding(.horizontal, 10)
                                    .frame(height: 28)
                            }
                            .buttonStyle(.glassProminent)
                        }
                        .padding(10)
                    }
                } else {
                VStack(spacing: 11) {
                    if session.state.isBusy || isLoadingSnapshot {
                        ProgressView()
                            .tint(isDark ? .white : .accentColor)
                        Text(isLoadingSnapshot ? "截取模拟器快照..." : (session.usingRelayFallback ? "切换中继通道..." : session.state.rawValue))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(isDark ? Color.white.opacity(0.88) : Color.primary.opacity(0.82))
                    } else {
                        Image(systemName: (session.state == .error || snapshotError != nil) ? "exclamationmark.triangle.fill" : "iphone.landscape")
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(
                                (session.state == .error || snapshotError != nil)
                                    ? Color.orange
                                    : (isDark ? Color.white.opacity(0.76) : Color.accentColor.opacity(0.86))
                            )
                            .frame(width: 46, height: 46)
                            .background(
                                isDark ? Color.white.opacity(0.08) : Color.white.opacity(0.92),
                                in: .rect(cornerRadius: 14)
                            )
                            .overlay {
                                RoundedRectangle(cornerRadius: 14)
                                    .strokeBorder(
                                        isDark ? Color.white.opacity(0.10) : LaPlumaPalette.cardBorder(.light),
                                        lineWidth: 1
                                    )
                            }
                            .shadow(
                                color: Color.black.opacity(isDark ? 0.18 : 0.05),
                                radius: 6,
                                y: 2
                            )

                        if let err = session.errorMessage ?? snapshotError {
                            Text(err)
                                .font(.caption)
                                .foregroundStyle(isDark ? Color.white.opacity(0.82) : Color.secondary)
                                .multilineTextAlignment(.center)
                                .lineLimit(3)
                                .padding(.horizontal, 20)
                        } else {
                            Text("预览已关闭")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(isDark ? Color.white.opacity(0.76) : Color.secondary)
                        }

                        HStack(spacing: 10) {
                            Button {
                                navHaptic.toggle()
                                snapshotError = nil
                                Task { await session.start(using: appState.client) }
                            } label: {
                                Label(session.state == .error ? "重新连接" : "启动预览", systemImage: "play.fill")
                                    .font(.system(size: 13, weight: .semibold))
                                    .padding(.horizontal, 12)
                                    .frame(height: 26)
                            }
                            .buttonStyle(.glassProminent)

                            Button {
                                navHaptic.toggle()
                                Task { await captureSnapshot() }
                            } label: {
                                Label("快照", systemImage: "camera")
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .padding(.horizontal, 10)
                                    .frame(height: 26)
                            }
                            .buttonStyle(.glass)
                        }
                    }
                }
                }
            }
        }
        .aspectRatio(16 / 9, contentMode: .fit)
        .clipShape(.rect(cornerRadius: 13))
        .overlay {
            RoundedRectangle(cornerRadius: 13)
                .strokeBorder(
                    isConnected
                        ? Color.clear
                        : (isDark ? Color.white.opacity(0.07) : LaPlumaPalette.cardBorder(.light)),
                    lineWidth: 1
                )
        }
    }

    private var idleViewportBackground: some View {
        let isDark = colorScheme == .dark
        return ZStack {
            if isDark {
                Color(red: 0.065, green: 0.088, blue: 0.130)
            } else {
                LaPlumaPalette.cardMutedFill(.light)
            }

            RadialGradient(
                colors: [
                    Color.accentColor.opacity(isDark ? 0.11 : 0.08),
                    .clear,
                ],
                center: UnitPoint(x: 0.5, y: 0.42),
                startRadius: 4,
                endRadius: 165
            )

            Canvas { context, size in
                let spacing: CGFloat = 20
                let dotColor = isDark
                    ? Color.white.opacity(0.055)
                    : Color(red: 0.12, green: 0.24, blue: 0.42).opacity(0.075)
                var y: CGFloat = 10
                while y < size.height {
                    var x: CGFloat = 10
                    while x < size.width {
                        context.fill(
                            Path(ellipseIn: CGRect(x: x - 0.9, y: y - 0.9, width: 1.8, height: 1.8)),
                            with: .color(dotColor)
                        )
                        x += spacing
                    }
                    y += spacing
                }
            }
            .allowsHitTesting(false)
        }
    }

    // MARK: - Bottom Android Nav Bar + Landscape Fullscreen

    private var controlBar: some View {
        GlassEffectContainer(spacing: 12) {
            HStack(spacing: 10) {
                HStack(spacing: 0) {
                    navButton(kind: .back, label: "返回", keycode: 4)
                    Rectangle()
                        .fill(Color.primary.opacity(0.10))
                        .frame(width: 0.65, height: 14)
                    navButton(kind: .home, label: "主页", keycode: 3)
                    Rectangle()
                        .fill(Color.primary.opacity(0.10))
                        .frame(width: 0.65, height: 14)
                    navButton(kind: .recents, label: "多任务", keycode: 187)
                }
                .glassEffect(.regular.interactive(), in: Capsule())

                Spacer(minLength: 4)

                Button {
                    navHaptic.toggle()
                    if session.state != .connected && !session.state.isBusy {
                        Task { await session.start(using: appState.client) }
                    }
                    isFullscreen = true
                } label: {
                    #if os(macOS)
                    Label("放大预览", systemImage: "arrow.up.left.and.arrow.down.right")
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 14)
                        .frame(height: 36)
                        .contentShape(.capsule)
                    #else
                    Label("横屏全屏", systemImage: "rectangle.landscape.rotate")
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .contentShape(.capsule)
                    #endif
                }
                .buttonStyle(GlassKeyPressStyle())
                .glassEffect(.regular.interactive(), in: .capsule)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

    private func navButton(kind: AndroidNavGlyphKind, label: String, keycode: Int) -> some View {
        Button {
            navHaptic.toggle()
            session.sendNavKey(keycode, client: appState.client) { msg in
                appState.showToast(msg, isError: true)
            }
        } label: {
            AndroidNavGlyph(kind: kind, size: 15, lineWidth: 1.75)
                .foregroundStyle(.primary.opacity(0.88))
                #if os(iOS)
                .frame(width: 48, height: 44)
                #else
                .frame(width: 48, height: 36)
                #endif
                .contentShape(.rect)
        }
        .buttonStyle(GlassKeyPressStyle())
        .accessibilityLabel(label)
    }

    private var statusPillTitle: String {
        switch session.state {
        case .idle: return snapshotImage != nil ? "快照" : "已关闭"
        default: return session.state.rawValue
        }
    }

    private var statusDotColor: Color {
        switch session.state {
        case .connected: return .green
        case .error: return .red
        case .idle: return snapshotImage != nil ? .accentColor : .secondary
        default: return .orange
        }
    }

    private var statusAccentColor: Color {
        switch session.state {
        case .connected: return .green
        case .error: return .red
        default: return snapshotImage != nil ? .accentColor : .secondary
        }
    }

    private func captureSnapshot() async {
        guard !isLoadingSnapshot else { return }
        isLoadingSnapshot = true
        snapshotError = nil
        defer { isLoadingSnapshot = false }
        do {
            let data = try await appState.client.fetchScreenFrame()
            if let img = PlatformImage.fromData(data) {
                snapshotImage = img
            } else {
                snapshotError = "快照图像解码失败"
            }
        } catch {
            snapshotError = error.localizedDescription
            appState.showToast("快照获取失败：\(error.localizedDescription)", isError: true)
        }
    }

    private var clipboardSheet: some View {
        NavigationStack {
            Form {
                Section("发送到模拟器") {
                    TextField("剪贴板内容", text: $clipboardText, prompt: Text("输入要粘贴到模拟器的文本…"), axis: .vertical)
                        .labelsHidden()
                        .lineLimit(3...6)

                    HStack(spacing: 12) {
                        Button {
                            Task { await pullClipboard() }
                        } label: {
                            Label("读取模拟器剪贴板", systemImage: "arrow.down.doc")
                        }
                        .disabled(isClipboardBusy)

                        Spacer()

                        Button {
                            Task { await pushClipboard(paste: true) }
                        } label: {
                            Label("发送并粘贴", systemImage: "paperplane.fill")
                        }
                        .disabled(isClipboardBusy || clipboardText.isEmpty)
                    }
                }

                Section {
                    Button {
                        if let text = PlatformClipboard.readString(), !text.isEmpty {
                            clipboardText = text
                        } else {
                            appState.showToast("本机剪贴板为空", isError: true)
                        }
                    } label: {
                        #if os(macOS)
                        Label("从 Mac 剪贴板填入", systemImage: "doc.on.clipboard")
                        #else
                        Label("从本机剪贴板填入", systemImage: "doc.on.clipboard")
                        #endif
                    }
                }
            }
            .navigationTitle("模拟器剪贴板")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { showClipboardSheet = false }
                }
            }
        }
    }

    private func pullClipboard() async {
        isClipboardBusy = true
        defer { isClipboardBusy = false }
        do {
            let text = try await appState.client.fetchClipboard()
            clipboardText = text
            if !text.isEmpty {
                PlatformClipboard.copy(text)
                appState.showToast("已读取模拟器剪贴板并同步到本机")
            } else {
                appState.showToast("模拟器剪贴板为空")
            }
        } catch {
            appState.showToast("读取失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func pushClipboard(paste: Bool) async {
        isClipboardBusy = true
        defer { isClipboardBusy = false }
        do {
            try await appState.client.setClipboard(text: clipboardText, paste: paste)
            appState.showToast(paste ? "已发送并粘贴到模拟器" : "已写入模拟器剪贴板")
            showClipboardSheet = false
        } catch {
            appState.showToast("发送失败：\(error.localizedDescription)", isError: true)
        }
    }
}
