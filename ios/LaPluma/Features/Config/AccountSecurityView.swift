import LaPlumaCore
import SwiftUI

struct AccountSecurityView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @State private var sessions: [AuthSessionInfo] = []
    @State private var tokens: [AuthPATInfo] = []
    @State private var newTokenName = ""
    @State private var issuedToken: String?
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var isLoading = false

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                // Sessions Card
                LaPlumaSectionCard(
                    icon: "iphone.and.arrow.forward",
                    title: "活跃登录会话",
                    subtitle: "查看并管理所有已登录设备",
                    tint: .accentColor
                ) {
                    LaPlumaBadge(text: "\(sessions.count) 台设备", tint: .accentColor)
                } bodyContent: {
                    VStack(spacing: 10) {
                        if isLoading && sessions.isEmpty {
                            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 12)
                        } else if sessions.isEmpty {
                            Text("暂无活跃会话").font(.caption).foregroundStyle(.secondary)
                        } else {
                            ForEach(sessions) { session in
                                HStack(spacing: 10) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        HStack(spacing: 6) {
                                            Text(session.resolvedDevice)
                                                .font(.system(size: 13.5, weight: .semibold))
                                            if session.current == true {
                                                LaPlumaBadge(text: "当前", dotColor: .green, tint: .green)
                                            }
                                        }
                                        Text("\(session.resolvedRemoteAddr) · \(formatSessionTime(session.lastUsedAt ?? session.createdAt))")
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                    if session.current != true {
                                        Button("注销") {
                                            Task {
                                                do {
                                                    try await appState.client.revokeAuthSession(id: session.id)
                                                    appState.showToast("已注销该设备会话")
                                                    await loadAll()
                                                } catch {
                                                    appState.showToast("注销失败：\(error.localizedDescription)", isError: true)
                                                }
                                            }
                                        }
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.red)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 5)
                                        .background(Color.red.opacity(0.12), in: Capsule())
                                        .buttonStyle(.plain)
                                    }
                                }
                                .padding(11)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                        }

                        if sessions.contains(where: { $0.current != true }) {
                            Button {
                                Task {
                                    do {
                                        try await appState.client.revokeOtherSessions()
                                        appState.showToast("已注销其他设备会话")
                                        await loadAll()
                                    } catch {
                                        appState.showToast("注销失败：\(error.localizedDescription)", isError: true)
                                    }
                                }
                            } label: {
                                Text("注销其他所有设备")
                                    .font(.system(size: 13, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 28)
                            }
                            .buttonStyle(.glass)
                            .tint(.red)
                        }
                    }
                }

                // PAT Tokens Card
                LaPlumaSectionCard(
                    icon: "key.fill",
                    title: "个人访问令牌 (PAT)",
                    subtitle: "用于自动化脚本与免 Cookie 快速登录",
                    tint: .orange
                ) {
                    LaPlumaBadge(text: "\(tokens.count) 个", tint: .orange)
                } bodyContent: {
                    VStack(spacing: 12) {
                        HStack(alignment: .bottom, spacing: 8) {
                            LaPlumaTextField(label: "新令牌名称", placeholder: "如 iPhone 快捷登录", text: $newTokenName)
                            Button {
                                Task { await createToken() }
                            } label: {
                                Text("签发")
                                    .font(.system(size: 13, weight: .semibold))
                                    .padding(.horizontal, 12)
                                    .frame(height: 24)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(newTokenName.trimmingCharacters(in: .whitespaces).isEmpty)
                        }

                        if let issuedToken {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("新令牌仅展示一次，请立即复制：")
                                    .font(.caption.weight(.semibold))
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
                                    .font(.caption.weight(.semibold))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(Color.accentColor.opacity(0.16), in: Capsule())
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(11)
                            .background(Color.orange.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }

                        ForEach(tokens) { tok in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(tok.name).font(.system(size: 13.5, weight: .semibold))
                                    Text("\(tok.prefix ?? "lp_***") · 创建 \(formatSessionTime(tok.createdAt))\(tok.expiresAt != nil ? " · 到期 \(formatSessionTime(tok.expiresAt))" : "")")
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                Spacer()
                                Button("吊销") {
                                    Task {
                                        do {
                                            try await appState.client.revokeAuthToken(id: tok.id)
                                            appState.showToast("已吊销令牌")
                                            await loadAll()
                                        } catch {
                                            appState.showToast("吊销失败：\(error.localizedDescription)", isError: true)
                                        }
                                    }
                                }
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.red)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(Color.red.opacity(0.12), in: Capsule())
                                .buttonStyle(.plain)
                            }
                            .padding(11)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                    }
                }

                // Change Password Card
                LaPlumaSectionCard(
                    icon: "lock.rotation",
                    title: "修改登录密码",
                    tint: .purple
                ) {
                    VStack(spacing: 12) {
                        LaPlumaTextField(label: "当前密码", placeholder: "输入当前密码", text: $currentPassword, isSecure: true)
                        LaPlumaTextField(label: "新密码（至少 6 位）", placeholder: "输入新密码", text: $newPassword, isSecure: true)
                        LaPlumaTextField(label: "确认新密码", placeholder: "再次输入新密码", text: $confirmPassword, isSecure: true)
                        if !confirmPassword.isEmpty && confirmPassword != newPassword {
                            Text("两次输入的新密码不一致")
                                .font(.caption)
                                .foregroundStyle(.red)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        Button {
                            Task { await changePassword() }
                        } label: {
                            Text("更新登录密码")
                                .font(.system(size: 13.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(currentPassword.isEmpty || newPassword.count < 6 || newPassword != confirmPassword)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .refreshable { await loadAll() }
        .navigationTitle("账号与安全")
        .navigationBarTitleDisplayMode(.inline)
        .task { await loadAll() }
    }

    private func formatSessionTime(_ raw: String?) -> String {
        guard let raw, !raw.isEmpty else { return "-" }
        let withFrac = ISO8601DateFormatter()
        withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        guard let date = withFrac.date(from: raw) ?? plain.date(from: raw) else {
            return raw
        }
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "zh_CN")
        fmt.dateFormat = "MM-dd HH:mm"
        return fmt.string(from: date)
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
        guard newPassword == confirmPassword else {
            appState.showToast("两次输入的新密码不一致", isError: true)
            return
        }
        do {
            try await appState.client.changeAuthPassword(currentPassword: currentPassword, newPassword: newPassword)
            currentPassword = ""
            newPassword = ""
            confirmPassword = ""
            appState.showToast("密码已修改")
        } catch {
            appState.showToast("修改失败：\(error.localizedDescription)", isError: true)
        }
    }
}
