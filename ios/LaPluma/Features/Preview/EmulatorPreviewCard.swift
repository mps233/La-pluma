import LaPlumaCore
import SwiftUI

/// Inline native Metal WebRTC emulator preview card embedded directly in the Dashboard,
/// matching the Web/PWA layout while adding hardware-locked landscape fullscreen control.
struct EmulatorPreviewCard: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase

    @State private var isFullscreen = false
    @State private var wasConnectedBeforeBackground = false
    @State private var navHaptic = false
    @State private var snapshotImage: UIImage?
    @State private var isLoadingSnapshot = false
    @State private var snapshotError: String?
    @State private var showClipboardSheet = false
    @State private var clipboardText = ""
    @State private var isClipboardBusy = false

    private var session: WebRTCPreviewSession { appState.previewSession }

    var body: some View {
        VStack(spacing: 0) {
            headerBar

            viewportArea
                .padding(.horizontal, 10)

            controlBar
        }
        .background(
            LaPlumaPalette.cardFill(colorScheme),
            in: RoundedRectangle(cornerRadius: 18, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
        .shadow(
            color: Color.black.opacity(colorScheme == .dark ? 0.28 : 0.06),
            radius: 12,
            y: 5
        )
        .fullScreenCover(isPresented: $isFullscreen) {
            FullscreenPreviewView(session: session, isPresented: $isFullscreen)
        }
        .sheet(isPresented: $showClipboardSheet) {
            clipboardSheet
                .presentationDetents([.medium])
                .scrollIndicators(.hidden)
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
                    (session.state == .connected ? Color.green : Color(.tertiarySystemFill))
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
                (session.state == .connected ? Color.green : (session.state == .error ? Color.red : Color(.tertiarySystemFill)))
                    .opacity(session.state == .connected || session.state == .error ? 0.14 : 1),
                in: Capsule()
            )

            Spacer(minLength: 4)

            Menu {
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
            } label: {
                HStack(spacing: 3) {
                    Text(session.quality.rawValue)
                        .font(.system(size: 11, weight: .medium))
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 9, weight: .semibold))
                }
                .foregroundStyle(.secondary)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(Color(.tertiarySystemFill), in: Capsule())
            }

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
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.secondary)
                        .frame(width: 26, height: 26)
                        .background(Color(.tertiarySystemFill), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("关闭预览")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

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
                        Image(uiImage: snapshotImage)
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
                                in: RoundedRectangle(cornerRadius: 14, style: .continuous)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .strokeBorder(
                                        isDark ? Color.white.opacity(0.10) : LaPlumaPalette.cardBorder(.light),
                                        lineWidth: 1
                                    )
                            )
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
        .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .strokeBorder(
                    isConnected
                        ? Color.clear
                        : (isDark ? Color.white.opacity(0.07) : LaPlumaPalette.cardBorder(.light)),
                    lineWidth: 1
                )
        )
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
                    Label("横屏全屏", systemImage: "rectangle.landscape.rotate")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 14)
                        .frame(height: 36)
                        .contentShape(Capsule())
                }
                .buttonStyle(GlassKeyPressStyle())
                .glassEffect(.regular.interactive(), in: Capsule())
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
                .frame(width: 48, height: 36)
                .contentShape(Rectangle())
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
            if let img = UIImage(data: data) {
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
                    TextField("输入要粘贴到模拟器的文本…", text: $clipboardText, axis: .vertical)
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
                        if let text = UIPasteboard.general.string, !text.isEmpty {
                            clipboardText = text
                        } else {
                            appState.showToast("本机剪贴板为空", isError: true)
                        }
                    } label: {
                        Label("从 iPhone 剪贴板填入", systemImage: "doc.on.clipboard")
                    }
                }
            }
            .navigationTitle("模拟器剪贴板")
            .navigationBarTitleDisplayMode(.inline)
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
                UIPasteboard.general.string = text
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

// MARK: - Refined Android 3-Button Geometric Glyphs

enum AndroidNavGlyphKind {
    case back
    case home
    case recents
}

/// Optically balanced, modern minimal vector icons for Android's Back / Home / Recents keys,
/// drawn with uniform stroke weight and iOS-native continuous curves so they sit naturally inside Liquid Glass.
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
                RoundedRectangle(cornerRadius: size * 0.22, style: .continuous)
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

// MARK: - Hardware-Locked Landscape Fullscreen Controller

struct FullscreenPreviewView: View {
    @Environment(AppState.self) private var appState
    let session: WebRTCPreviewSession
    @Binding var isPresented: Bool
    @State private var navHaptic = false

    var body: some View {
        GeometryReader { geo in
            let fullW = geo.size.width
            let fullH = geo.size.height
            let videoAspect: CGFloat = (session.videoWidth > 0 && session.videoHeight > 0)
                ? CGFloat(session.videoWidth) / CGFloat(session.videoHeight)
                : (16.0 / 9.0)
            let fittedVideoW = min(fullW, fullH * videoAspect)
            let sideMarginW = max(0, (fullW - fittedVideoW) / 2)
            let dockW: CGFloat = 48
            let trailingPad: CGFloat = sideMarginW >= dockW + 8
                ? max(8, (sideMarginW - dockW) / 2)
                : 10

            ZStack {
                Color.black

                // True edge-to-edge full-bleed video canvas (no safe-area gap, no corner radius)
                ZStack {
                    #if canImport(WebRTC)
                    if session.remoteVideoTrack != nil {
                        MetalVideoCanvas(session: session)
                            .opacity(session.state == .connected ? 1 : 0.01)
                    }
                    #endif

                    if session.state != .connected {
                        VStack(spacing: 10) {
                            if session.state.isBusy {
                                ProgressView().tint(.white)
                            } else {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .font(.system(size: 24))
                                    .foregroundStyle(.orange)
                            }
                            Text(session.errorMessage ?? (session.usingRelayFallback ? "切换中继通道..." : session.state.rawValue))
                                .font(.subheadline)
                                .foregroundStyle(.white.opacity(0.85))
                                .multilineTextAlignment(.center)
                                .padding(.horizontal, 24)
                            if !session.state.isBusy {
                                Button("重新连接") {
                                    Task { await session.start(using: appState.client) }
                                }
                                .buttonStyle(.glassProminent)
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .overlay(alignment: .trailing) {
                // Grouped Liquid Glass dock centered cleanly in the right black margin
                GlassEffectContainer(spacing: 12) {
                    VStack(spacing: 12) {
                        VStack(spacing: 2) {
                            dockNavButton(.back) {
                                session.sendNavKey(4, client: appState.client) { msg in
                                    appState.showToast(msg, isError: true)
                                }
                            }
                            Rectangle()
                                .fill(Color.white.opacity(0.14))
                                .frame(width: 18, height: 0.65)
                            dockNavButton(.home) {
                                session.sendNavKey(3, client: appState.client) { msg in
                                    appState.showToast(msg, isError: true)
                                }
                            }
                            Rectangle()
                                .fill(Color.white.opacity(0.14))
                                .frame(width: 18, height: 0.65)
                            dockNavButton(.recents) {
                                session.sendNavKey(187, client: appState.client) { msg in
                                    appState.showToast(msg, isError: true)
                                }
                            }
                        }
                        .padding(.vertical, 8)
                        .padding(.horizontal, 6)
                        .glassEffect(.regular.interactive(), in: Capsule())

                        VStack(spacing: 4) {
                            dockSymbolButton("arrow.clockwise") {
                                Task { await session.start(using: appState.client) }
                            }
                            Rectangle()
                                .fill(Color.white.opacity(0.14))
                                .frame(width: 18, height: 0.65)
                            dockSymbolButton("arrow.down.right.and.arrow.up.left") {
                                isPresented = false
                            }
                        }
                        .padding(.vertical, 8)
                        .padding(.horizontal, 6)
                        .glassEffect(.regular.interactive(), in: Capsule())
                    }
                }
                .padding(.trailing, trailingPad)
            }
        }
        .ignoresSafeArea()
        .statusBarHidden(true)
        .persistentSystemOverlays(.hidden)
        .onAppear {
            OrientationLockManager.lock(.landscape, preferred: .landscapeRight)
        }
        .onDisappear {
            OrientationLockManager.lock(.portrait, preferred: .portrait)
        }
        .sensoryFeedback(.impact(weight: .light), trigger: navHaptic)
    }

    private func dockNavButton(_ kind: AndroidNavGlyphKind, action: @escaping () -> Void) -> some View {
        Button {
            navHaptic.toggle()
            action()
        } label: {
            AndroidNavGlyph(kind: kind, size: 16.5, lineWidth: 1.85)
                .foregroundStyle(.white)
                .frame(width: 36, height: 36)
                .contentShape(Circle())
        }
        .buttonStyle(GlassKeyPressStyle())
    }

    private func dockSymbolButton(_ icon: String, action: @escaping () -> Void) -> some View {
        Button {
            navHaptic.toggle()
            action()
        } label: {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 36, height: 36)
                .contentShape(Circle())
        }
        .buttonStyle(GlassKeyPressStyle())
    }
}

private struct GlassKeyPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.88 : 1.0)
            .opacity(configuration.isPressed ? 0.72 : 1.0)
            .animation(.spring(duration: 0.2, bounce: 0.25), value: configuration.isPressed)
    }
}
