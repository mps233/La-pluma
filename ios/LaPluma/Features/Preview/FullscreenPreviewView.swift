import LaPlumaCore
import SwiftUI

struct FullscreenPreviewView: View {
    @Environment(AppState.self) private var appState
    let session: WebRTCPreviewSession
    @Binding var isPresented: Bool
    @State private var navHaptic = false

    var body: some View {
        ZStack {
            Color.black
                .ignoresSafeArea()

            // Full-bleed video canvas extends edge-to-edge while keeping interactive dock safe-area aware.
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
                                .font(.title2)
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
            .ignoresSafeArea()
        }
        .overlay(alignment: .trailing) {
            GlassEffectContainer(spacing: 12) {
                VStack(spacing: 12) {
                    VStack(spacing: 2) {
                        dockNavButton(.back, label: "返回") {
                            sendNav(4)
                        }
                        Rectangle()
                            .fill(Color.white.opacity(0.14))
                            .frame(width: 18, height: 0.65)
                        dockNavButton(.home, label: "主页") {
                            sendNav(3)
                        }
                        Rectangle()
                            .fill(Color.white.opacity(0.14))
                            .frame(width: 18, height: 0.65)
                        dockNavButton(.recents, label: "多任务") {
                            sendNav(187)
                        }
                    }
                    .padding(.vertical, 8)
                    .padding(.horizontal, 6)
                    .glassEffect(.regular.interactive(), in: .capsule)

                    VStack(spacing: 4) {
                        dockSymbolButton("重新连接预览", systemImage: "arrow.clockwise") {
                            Task { await session.start(using: appState.client) }
                        }
                        Rectangle()
                            .fill(Color.white.opacity(0.14))
                            .frame(width: 18, height: 0.65)
                        dockSymbolButton("退出全屏", systemImage: "arrow.down.right.and.arrow.up.left") {
                            isPresented = false
                        }
                    }
                    .padding(.vertical, 8)
                    .padding(.horizontal, 6)
                    .glassEffect(.regular.interactive(), in: .capsule)
                }
            }
            .padding(.trailing, 10)
        }
        .laPlumaStatusBarHidden()
        #if os(iOS)
        .onAppear {
            OrientationLockManager.lock(.landscape, preferred: .landscapeRight)
        }
        .onDisappear {
            OrientationLockManager.lock(.allButUpsideDown)
        }
        #endif
        .sensoryFeedback(.impact(weight: .light), trigger: navHaptic)
    }

    private func sendNav(_ keycode: Int) {
        session.sendNavKey(keycode, client: appState.client) { msg in
            appState.showToast(msg, isError: true)
        }
    }

    private func dockNavButton(_ kind: AndroidNavGlyphKind, label: String, action: @escaping () -> Void) -> some View {
        Button {
            navHaptic.toggle()
            action()
        } label: {
            AndroidNavGlyph(kind: kind, size: 16.5, lineWidth: 1.85)
                .foregroundStyle(.white)
                #if os(iOS)
                .frame(width: 44, height: 44)
                #else
                .frame(width: 36, height: 36)
                #endif
                .contentShape(.circle)
        }
        .buttonStyle(GlassKeyPressStyle())
        .accessibilityLabel(label)
    }

    private func dockSymbolButton(_ title: LocalizedStringKey, systemImage: String, action: @escaping () -> Void) -> some View {
        Button {
            navHaptic.toggle()
            action()
        } label: {
            Image(systemName: systemImage)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.white)
                #if os(iOS)
                .frame(width: 44, height: 44)
                #else
                .frame(width: 36, height: 36)
                #endif
                .contentShape(.circle)
        }
        .buttonStyle(GlassKeyPressStyle())
        .accessibilityLabel(title)
    }
}
