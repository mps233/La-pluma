#if os(macOS)
import SwiftUI

struct MacBackendLaunchView: View {
    var body: some View {
        VStack(spacing: 18) {
            Image(.brandMark)
                .resizable()
                .scaledToFit()
                .frame(width: 76, height: 76)
                .shadow(color: .black.opacity(0.18), radius: 12, y: 6)
                .accessibilityHidden(true)

            Text("La Pluma")
                .font(.largeTitle)
                .bold()

            HStack(spacing: 10) {
                ProgressView()
                    .controlSize(.small)
                Text("正在启动本机服务…")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { LaPlumaBackdrop() }
    }
}

struct MacBootstrappingView: View {
    var body: some View {
        VStack(spacing: 16) {
            Image(.brandMark)
                .resizable()
                .scaledToFit()
                .frame(width: 68, height: 68)
                .accessibilityHidden(true)
            ProgressView("正在连接服务…")
                .controlSize(.regular)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { LaPlumaBackdrop() }
    }
}

struct MacBackendFailureView: View {
    @Environment(AppState.self) private var appState
    @Environment(LocalBackendManager.self) private var backend
    let message: String

    var body: some View {
        ContentUnavailableView {
            Label("本机服务启动失败", systemImage: "exclamationmark.triangle.fill")
        } description: {
            Text(message)
                .frame(maxWidth: 420)
        } actions: {
            Button("重试启动") {
                Task {
                    if await backend.restart() {
                        await appState.switchServerURL(backend.localBaseURLString)
                    }
                }
            }
            .buttonStyle(.borderedProminent)

            Button("改用远程服务器") {
                backend.connectionMode = .remote
                appState.isBootstrapping = false
                Task { await backend.stopAsync() }
            }

            Button("打开日志目录", action: MacDesktopServices.openLogsDirectory)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { LaPlumaBackdrop() }
    }
}
#endif
