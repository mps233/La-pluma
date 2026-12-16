import LaPlumaCore
import SwiftUI

struct AccountSecurityView: View {
    @Environment(AppState.self) private var appState
    @State private var sessions: [AuthSessionInfo] = []
    @State private var tokens: [AuthPATInfo] = []
    @State private var newTokenName = ""
    @State private var issuedToken: String?
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var isLoading = false

    var body: some View {
        List {
            Section {
                if isLoading && sessions.isEmpty {
                    ProgressView()
                } else if sessions.isEmpty {
                    Text("暂无活跃会话")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(sessions) { session in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Text(shortAgent(session.userAgent))
                                        .font(.subheadline.weight(.semibold))
                                    if session.current == true {
                                        Text("当前设备")
                                            .font(.caption2.weight(.semibold))
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(Color.green.opacity(0.16), in: Capsule())
                                            .foregroundStyle(.green)
                                    }
                                }
                                Text("\(session.ipAddress ?? "-") · \(session.lastUsedAt ?? session.createdAt ?? "")")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            Spacer()
                        }
                        .swipeActions(edge: .trailing) {
                            if session.current != true {
                                Button("注销", role: .destructive) {
                                    Task {
                                        try? await appState.client.revokeAuthSession(id: session.id)
                                        await loadAll()
                                    }
                                }
                            }
                        }
                    }
                }

                if sessions.count > 1 {
                    Button("注销其他所有设备", role: .destructive) {
                        Task {
                            try? await appState.client.revokeOtherSessions()
                            appState.showToast("已注销其他设备会话")
                            await loadAll()
                        }
                    }
                }
            } header: {
                Text("登录会话 (\(sessions.count))")
            }

            Section("个人访问令牌 (PAT)") {
                HStack(spacing: 8) {
                    TextField("新令牌名称（如 iPhone 快捷登录）", text: $newTokenName)
                        .autocorrectionDisabled()
                    Button("签发") {
                        Task { await createToken() }
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .disabled(newTokenName.trimmingCharacters(in: .whitespaces).isEmpty)
                }

                if let issuedToken {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("新令牌仅展示一次，请立即复制保存：")
                            .font(.caption)
                            .foregroundStyle(.orange)
                        HStack {
                            Text(issuedToken)
                                .font(.caption.monospaced())
                                .lineLimit(1)
                                .truncationMode(.middle)
                            Spacer()
                            Button("复制") {
                                UIPasteboard.general.string = issuedToken
                                appState.showToast("令牌已复制")
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    }
                    .padding(.vertical, 4)
                }

                ForEach(tokens) { tok in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tok.name)
                                .font(.subheadline.weight(.semibold))
                            Text("\(tok.prefix ?? "lp_***") · 创建于 \(tok.createdAt ?? "-")")
                                .font(.caption2.monospaced())
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        Spacer()
                    }
                    .swipeActions(edge: .trailing) {
                        Button("吊销", role: .destructive) {
                            Task {
                                try? await appState.client.revokeAuthToken(id: tok.id)
                                appState.showToast("已吊销令牌")
                                await loadAll()
                            }
                        }
                    }
                }
            }

            Section("修改密码") {
                SecureField("当前密码", text: $currentPassword)
                SecureField("新密码（至少 8 位）", text: $newPassword)
                Button("更新登录密码") {
                    Task { await changePassword() }
                }
                .disabled(currentPassword.isEmpty || newPassword.count < 8)
            }
        }
        .refreshable { await loadAll() }
        .navigationTitle("账号与安全")
        .navigationBarTitleDisplayMode(.inline)
        .task { await loadAll() }
    }

    private func shortAgent(_ ua: String?) -> String {
        guard let ua, !ua.isEmpty else { return "未知设备" }
        if ua.contains("LaPluma") || ua.contains("CFNetwork") { return "La Pluma iOS" }
        if ua.contains("iPhone") { return "iPhone 浏览器" }
        if ua.contains("Macintosh") { return "Mac 客户端 / 浏览器" }
        return String(ua.prefix(24))
    }

    private func loadAll() async {
        isLoading = true
        defer { isLoading = false }
        async let s = try? appState.client.fetchAuthSessions()
        async let t = try? appState.client.fetchAuthTokens()
        let (sRes, tRes) = await (s, t)
        if let sRes { sessions = sRes }
        if let tRes { tokens = tRes }
    }

    private func createToken() async {
        let name = newTokenName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        do {
            let issued = try await appState.client.createAuthToken(name: name)
            issuedToken = issued.token
            newTokenName = ""
            appState.showToast("新访问令牌已签发")
            await loadAll()
        } catch {
            appState.showToast("签发失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func changePassword() async {
        do {
            try await appState.client.changeAuthPassword(currentPassword: currentPassword, newPassword: newPassword)
            currentPassword = ""
            newPassword = ""
            appState.showToast("密码已修改")
        } catch {
            appState.showToast("修改失败：\(error.localizedDescription)", isError: true)
        }
    }
}
