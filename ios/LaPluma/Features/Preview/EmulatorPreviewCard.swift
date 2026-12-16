import LaPlumaCore
import SwiftUI

/// Inline native Metal WebRTC emulator preview card embedded directly in the Dashboard,
/// matching the Web/PWA layout while adding hardware-locked landscape fullscreen control.
struct EmulatorPreviewCard: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase

    @State private var session = WebRTCPreviewSession()
    @State private var isFullscreen = false
    @State private var wasConnectedBeforeBackground = false
    @State private var navHaptic = false

    var body: some View {
        VStack(spacing: 0) {
            headerBar

            viewportArea
                .padding(.horizontal, 10)

            controlBar
        }
        .background(
            Color(.secondarySystemGroupedBackground),
            in: RoundedRectangle(cornerRadius: 18, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(
                    colorScheme == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.03),
                    lineWidth: 1
                )
        )
        .shadow(
            color: Color.black.opacity(colorScheme == .dark ? 0.28 : 0.06),
            radius: 12,
            y: 5
        )
        .fullScreenCover(isPresented: $isFullscreen) {
            FullscreenPreviewView(session: session, isPresented: $isFullscreen)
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
                ForEach(PreviewQualityPreset.allCases) { preset in
                    Button {
                        if session.quality != preset {
                            session.quality = preset
                            if session.state == .connected {
                                Task { await session.start(using: appState.client) }
                            }
                        }
                    } label: {
                        HStack {
                            Text(preset.rawValue)
                            if session.quality == preset {
                                Image(systemName: "checkmark")
                            }
                        }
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

            if session.state == .connected || session.state.isBusy {
                Button {
                    navHaptic.toggle()
                    session.stop(alsoStopServer: false)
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
        ZStack {
            Color(red: 0.06, green: 0.08, blue: 0.11)

            if session.state == .connected {
                MetalVideoCanvas(session: session)
            } else {
                VStack(spacing: 11) {
                    if session.state.isBusy {
                        ProgressView()
                            .tint(.white)
                        Text(session.state.rawValue)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.white.opacity(0.88))
                    } else {
                        Image(systemName: session.state == .error ? "exclamationmark.triangle.fill" : "iphone.landscape")
                            .font(.system(size: 24, weight: .semibold))
                            .foregroundStyle(session.state == .error ? .orange : .white.opacity(0.7))
                            .frame(width: 46, height: 46)
                            .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 13, style: .continuous))

                        if let err = session.errorMessage {
                            Text(err)
                                .font(.caption)
                                .foregroundStyle(.white.opacity(0.82))
                                .multilineTextAlignment(.center)
                                .lineLimit(2)
                                .padding(.horizontal, 20)
                        } else {
                            Text("预览已关闭")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(.white.opacity(0.75))
                        }

                        Button {
                            navHaptic.toggle()
                            Task { await session.start(using: appState.client) }
                        } label: {
                            Label(session.state == .error ? "重新连接" : "启动预览", systemImage: "play.fill")
                                .font(.system(size: 13, weight: .semibold))
                                .padding(.horizontal, 14)
                                .frame(height: 26)
                        }
                        .buttonStyle(.glassProminent)
                    }
                }
            }
        }
        .aspectRatio(16 / 9, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
    }

    // MARK: - Bottom Android Nav Bar + Landscape Fullscreen

    private var controlBar: some View {
        HStack(spacing: 10) {
            HStack(spacing: 0) {
                navButton(icon: "arrowtriangle.left", keycode: 4)
                Divider().frame(height: 14)
                navButton(icon: "circle", keycode: 3)
                Divider().frame(height: 14)
                navButton(icon: "square", keycode: 187)
            }
            .background(Color(.tertiarySystemFill), in: Capsule())

            Spacer(minLength: 4)

            Button {
                navHaptic.toggle()
                if session.state != .connected && !session.state.isBusy {
                    Task { await session.start(using: appState.client) }
                }
                isFullscreen = true
            } label: {
                Label("横屏全屏", systemImage: "rectangle.landscape.rotate")
                    .font(.system(size: 12, weight: .semibold))
                    .padding(.horizontal, 8)
                    .frame(height: 24)
            }
            .buttonStyle(.glass)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

    private func navButton(icon: String, keycode: Int) -> some View {
        Button {
            navHaptic.toggle()
            session.sendNavKey(keycode)
        } label: {
            Image(systemName: icon)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.primary.opacity(0.85))
                .frame(width: 42, height: 30)
        }
        .buttonStyle(.plain)
    }

    private var statusPillTitle: String {
        switch session.state {
        case .idle: return "已关闭"
        default: return session.state.rawValue
        }
    }

    private var statusDotColor: Color {
        switch session.state {
        case .connected: return .green
        case .error: return .red
        case .idle: return .secondary
        default: return .orange
        }
    }

    private var statusAccentColor: Color {
        switch session.state {
        case .connected: return .green
        case .error: return .red
        default: return .secondary
        }
    }
}

/// Hardware-locked landscape fullscreen controller.
struct FullscreenPreviewView: View {
    @Environment(AppState.self) private var appState
    let session: WebRTCPreviewSession
    @Binding var isPresented: Bool
    @State private var navHaptic = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            HStack(spacing: 0) {
                ZStack {
                    if session.state == .connected {
                        MetalVideoCanvas(session: session)
                    } else {
                        VStack(spacing: 10) {
                            ProgressView().tint(.white)
                            Text(session.errorMessage ?? session.state.rawValue)
                                .font(.subheadline)
                                .foregroundStyle(.white.opacity(0.85))
                        }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))

                // Sleek right-side floating glass dock for Android nav + exit
                VStack(spacing: 18) {
                    dockButton("arrowtriangle.left") { session.sendNavKey(4) }
                    dockButton("circle") { session.sendNavKey(3) }
                    dockButton("square") { session.sendNavKey(187) }
                    Divider().frame(width: 20).overlay(.white.opacity(0.25))
                    dockButton("arrow.clockwise") {
                        Task { await session.start(using: appState.client) }
                    }
                    dockButton("arrow.down.right.and.arrow.up.left") {
                        isPresented = false
                    }
                }
                .padding(.vertical, 14)
                .padding(.horizontal, 8)
                .glassEffect(.regular, in: Capsule())
                .padding(.horizontal, 10)
            }
            .padding(.vertical, 6)
        }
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

    private func dockButton(_ icon: String, action: @escaping () -> Void) -> some View {
        Button {
            navHaptic.toggle()
            action()
        } label: {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 34, height: 34)
        }
        .buttonStyle(.plain)
    }
}
