import LaPlumaCore
import SwiftUI

struct PreviewTabView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.scenePhase) private var scenePhase
    @State private var session = WebRTCPreviewSession()
    @State private var isFullscreen = false
    @State private var wasConnectedBeforeBackground = false
    @State private var navHaptic = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    previewCard

                    qualityControlsCard

                    tipsCard
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 28)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("模拟器画面")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if session.state == .connected {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            isFullscreen = true
                        } label: {
                            Image(systemName: "arrow.up.left.and.arrow.down.right")
                        }
                    }
                }
            }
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
    }

    private var previewCard: some View {
        VStack(spacing: 0) {
            // Header
            HStack {
                HStack(spacing: 6) {
                    Circle()
                        .fill(statusDotColor)
                        .frame(width: 7, height: 7)
                    Text(session.state.rawValue)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    if session.state == .connected {
                        Text("\(session.videoWidth)×\(session.videoHeight)")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.tertiary)
                    }
                }
                Spacer()
                if session.state == .connected || session.state.isBusy {
                    Button("断开") {
                        session.stop(alsoStopServer: false)
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.red)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)

            // 16:9 Viewport
            ZStack {
                Color.black

                if session.state == .connected {
                    MetalVideoCanvas(session: session)
                } else {
                    VStack(spacing: 12) {
                        if session.state.isBusy {
                            ProgressView()
                                .tint(.white)
                            Text(session.state.rawValue)
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(.white.opacity(0.85))
                        } else {
                            Image(systemName: session.state == .error ? "exclamationmark.triangle.fill" : "iphone.landscape")
                                .font(.system(size: 30, weight: .semibold))
                                .foregroundStyle(session.state == .error ? .orange : .white.opacity(0.7))

                            if let err = session.errorMessage {
                                Text(err)
                                    .font(.caption)
                                    .foregroundStyle(.white.opacity(0.8))
                                    .multilineTextAlignment(.center)
                                    .padding(.horizontal, 20)
                            } else {
                                Text("点击下方启动原生 Metal 实时画面")
                                    .font(.caption)
                                    .foregroundStyle(.white.opacity(0.65))
                            }

                            Button {
                                Task { await session.start(using: appState.client) }
                            } label: {
                                Label(session.state == .error ? "重新连接" : "启动预览", systemImage: "play.fill")
                                    .font(.subheadline.weight(.semibold))
                                    .padding(.horizontal, 18)
                                    .padding(.vertical, 9)
                            }
                            .buttonStyle(.glassProminent)
                        }
                    }
                }
            }
            .aspectRatio(16 / 9, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .padding(.horizontal, 10)

            // Android Navigation Bar + Fullscreen Action
            HStack(spacing: 12) {
                HStack(spacing: 0) {
                    navButton(icon: "arrowtriangle.left", keycode: 4)
                    Divider().frame(height: 16)
                    navButton(icon: "circle", keycode: 3)
                    Divider().frame(height: 16)
                    navButton(icon: "square", keycode: 187)
                }
                .background(Color(.tertiarySystemFill), in: Capsule())

                Spacer()

                Button {
                    if session.state != .connected && !session.state.isBusy {
                        Task { await session.start(using: appState.client) }
                    }
                    isFullscreen = true
                } label: {
                    Label("横屏全屏", systemImage: "rectangle.landscape.rotate")
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                }
                .buttonStyle(.glass)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
        }
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func navButton(icon: String, keycode: Int) -> some View {
        Button {
            navHaptic.toggle()
            session.sendNavKey(keycode)
        } label: {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.primary)
                .frame(width: 44, height: 32)
        }
        .buttonStyle(.plain)
    }

    private var qualityControlsCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("画质与帧率")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            Picker("画质", selection: $session.quality) {
                ForEach(PreviewQualityPreset.allCases) { preset in
                    Text(preset.rawValue).tag(preset)
                }
            }
            .pickerStyle(.segmented)
            .onChange(of: session.quality) { _, _ in
                if session.state == .connected {
                    Task { await session.start(using: appState.client) }
                }
            }
        }
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private var tipsCard: some View {
        HStack(spacing: 10) {
            Image(systemName: "hand.tap.fill")
                .foregroundStyle(Color.accentColor)
            Text("进入「横屏全屏」后会自动锁定横屏，即使手机开启了系统竖屏锁定也能直接横屏操控游戏。")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var statusDotColor: Color {
        switch session.state {
        case .connected: return .green
        case .error: return .red
        case .idle: return .secondary
        default: return .orange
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
