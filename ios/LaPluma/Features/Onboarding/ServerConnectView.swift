import LaPlumaCore
import SwiftUI

struct ServerConnectView: View {
    @Environment(AppState.self) private var appState

    private enum AuthMode: String, CaseIterable, Identifiable {
        case password = "账号密码"
        case token = "访问令牌 (PAT)"
        var id: String { rawValue }
    }

    @State private var serverInput = ""
    @State private var authMode: AuthMode = .password
    @State private var username = ""
    @State private var password = ""
    @State private var patToken = ""
    @State private var isSubmitting = false
    @State private var errorMessage: String?

    var body: some View {
        ZStack {
            LinearGradient(
                colors: [
                    Color.accentColor.opacity(0.14),
                    Color.laPlumaSystemGroupedBackground,
                    Color.laPlumaSystemGroupedBackground,
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            .ignoresSafeArea()

            ScrollView {
                VStack(spacing: 24) {
                    VStack(spacing: 12) {
                        Image(.brandMark)
                            .resizable()
                            .scaledToFit()
                            .frame(width: 82, height: 82)
                            .shadow(color: Color.black.opacity(0.16), radius: 14, y: 6)
                            .accessibilityHidden(true)

                        Text("La Pluma")
                            .font(.largeTitle)
                            .bold()
                            .tracking(-0.8)

                        Text("连接 Mac 端服务 · 原生控屏与实时理智")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.top, 36)

                    VStack(alignment: .leading, spacing: 18) {
                        VStack(alignment: .leading, spacing: 8) {
                            Label("服务器地址", systemImage: "network")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)

                            TextField("http://mps.sgponte:32123", text: $serverInput)
                                .textFieldStyle(.plain)
                                .laPlumaAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .laPlumaKeyboard(.URL)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 12)
                                .background(Color.laPlumaTertiaryFill, in: .rect(cornerRadius: 12))

                            HStack(spacing: 8) {
                                presetChip("Surge Ponte", value: "http://mps.sgponte:32123")
                                presetChip("本机模拟", value: "http://127.0.0.1:32123")
                            }
                        }

                        Picker("登录方式", selection: $authMode) {
                            ForEach(AuthMode.allCases) { mode in
                                Text(mode.rawValue).tag(mode)
                            }
                        }
                        .pickerStyle(.segmented)

                        if authMode == .password {
                            VStack(spacing: 12) {
                                TextField("用户名", text: $username)
                                    .textFieldStyle(.plain)
                                    .laPlumaAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    .textContentType(.username)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 12)
                                    .background(Color.laPlumaTertiaryFill, in: .rect(cornerRadius: 12))

                                SecureField("密码", text: $password)
                                    .textFieldStyle(.plain)
                                    .textContentType(.password)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 12)
                                    .background(Color.laPlumaTertiaryFill, in: .rect(cornerRadius: 12))
                            }
                        } else {
                            SecureField("输入 lp_... 访问令牌", text: $patToken)
                                .textFieldStyle(.plain)
                                .laPlumaAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .padding(.horizontal, 14)
                                .padding(.vertical, 12)
                                .background(Color.laPlumaTertiaryFill, in: .rect(cornerRadius: 12))
                        }

                        if let errorMessage {
                            Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                                .font(.footnote)
                                .foregroundStyle(.red)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }

                        Button {
                            Task { await submit() }
                        } label: {
                            HStack(spacing: 8) {
                                if isSubmitting {
                                    ProgressView()
                                        .tint(.white)
                                }
                                Text(isSubmitting ? "正在连接…" : "连接并登录")
                                    .fontWeight(.semibold)
                            }
                            .frame(maxWidth: .infinity)
                            .frame(minHeight: 48)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isSubmitting || serverInput.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                    .padding(20)
                    .background(Color.laPlumaSecondarySystemGroupedBackground, in: .rect(cornerRadius: 22))
                    .shadow(color: .black.opacity(0.06), radius: 20, y: 8)
                    .frame(maxWidth: 460)
                }
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .laPlumaScrollDismissesKeyboard()
        }
        .onAppear {
            if serverInput.isEmpty {
                serverInput = appState.serverURLString
            }
        }
    }

    private func presetChip(_ title: String, value: String) -> some View {
        Button {
            serverInput = value
        } label: {
            Text(title)
                .font(.caption.weight(.medium))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Color.laPlumaQuaternaryFill, in: .capsule)
                #if os(iOS)
                .frame(minHeight: 44)
                .contentShape(.rect)
                #endif
        }
        .buttonStyle(.plain)
    }

    private func submit() async {
        errorMessage = nil
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            switch authMode {
            case .password:
                try await appState.connectWithPassword(
                    serverRaw: serverInput,
                    username: username,
                    password: password
                )
            case .token:
                try await appState.connectWithToken(
                    serverRaw: serverInput,
                    token: patToken
                )
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
