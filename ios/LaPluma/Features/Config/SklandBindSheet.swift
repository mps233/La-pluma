import LaPlumaCore
import SwiftUI

struct SklandBindSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let onBound: () -> Void

    private enum BindMode: String, CaseIterable, Identifiable {
        case password = "鹰角账号密码"
        case cred = "Cred & Token"
        var id: String { rawValue }
    }

    @State private var mode: BindMode = .password
    @State private var account = ""
    @State private var password = ""
    @State private var cred = ""
    @State private var token = ""
    @State private var uid = ""
    @State private var isSubmitting = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    LaPlumaSegmentedBar(options: BindMode.allCases, selection: $mode, label: { $0.rawValue })

                    LaPlumaSectionCard(
                        icon: "link.badge.plus",
                        title: mode == .password ? "鹰角通行证登录" : "森空岛凭据绑定",
                        tint: .accentColor
                    ) {
                        VStack(spacing: 12) {
                            if mode == .password {
                                LaPlumaTextField(label: "手机号或邮箱", placeholder: "输入鹰角账号", text: $account)
                                LaPlumaTextField(label: "密码", placeholder: "输入密码", text: $password, isSecure: true)
                                LaPlumaTextField(label: "UID（多角色可选）", placeholder: "留空使用默认角色", text: $uid, keyboard: .numberPad)
                            } else {
                                LaPlumaTextField(label: "Cred", placeholder: "粘贴森空岛 Cred", text: $cred)
                                LaPlumaTextField(label: "Token", placeholder: "粘贴森空岛 Token", text: $token)
                                LaPlumaTextField(label: "UID（可选）", placeholder: "留空使用默认角色", text: $uid, keyboard: .numberPad)
                            }

                            if let errorMessage {
                                Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                                    .font(.caption)
                                    .foregroundStyle(.red)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }

                            Button {
                                Task { await submit() }
                            } label: {
                                HStack {
                                    if isSubmitting { ProgressView().tint(.white).scaleEffect(0.8) }
                                    Text(isSubmitting ? "绑定中…" : "确认绑定")
                                        .font(.subheadline.weight(.semibold))
                                }
                                .frame(maxWidth: .infinity)
                                .frame(minHeight: 36)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(isSubmitting)
                        }
                    }
                }
                .padding(16)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("绑定森空岛")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
            }
        }
    }

    private func submit() async {
        let trimmedAccount = account.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedCred = cred.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
        if mode == .password {
            guard !trimmedAccount.isEmpty, !password.isEmpty else {
                errorMessage = "请填写鹰角账号和密码"
                return
            }
        } else {
            guard !trimmedCred.isEmpty, !trimmedToken.isEmpty else {
                errorMessage = "请填写 Cred 和 Token"
                return
            }
        }
        isSubmitting = true
        errorMessage = nil
        defer { isSubmitting = false }
        do {
            if mode == .password {
                _ = try await appState.client.loginSkland(account: trimmedAccount, password: password, uid: uid)
            } else {
                _ = try await appState.client.saveSklandCredentials(cred: trimmedCred, token: trimmedToken, uid: uid)
            }
            appState.showToast("森空岛账号绑定成功")
            onBound()
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
