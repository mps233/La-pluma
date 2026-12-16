import LaPlumaCore
import SwiftUI

struct ConfigView: View {
    @Environment(AppState.self) private var appState
    @State private var maaConfig = MaaConnectionSettings()
    @State private var notifications = NotificationSettingsModel()
    @State private var versionInfo: MaaVersionInfo?
    @State private var isTesting = false
    @State private var testStatusMessage: String?
    @State private var testStatusSuccess = false
    @State private var isSaving = false
    @State private var showSklandSheet = false
    @State private var showWebConfig = false
    @State private var hapticTrigger = false

    var body: some View {
        NavigationStack {
            Form {
                // 1. Skland Account
                Section("森空岛账号") {
                    if appState.snapshot.skland.configured {
                        HStack(spacing: 12) {
                            Image(systemName: "person.crop.circle.badge.checkmark")
                                .font(.title2)
                                .foregroundStyle(.green)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(appState.snapshot.skland.nickname ?? "已绑定博士")
                                    .font(.headline)
                                Text("\(appState.snapshot.skland.channel ?? "官服") · UID \(appState.snapshot.skland.uid ?? "-")")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button {
                                hapticTrigger.toggle()
                                Task { await appState.syncSkland() }
                            } label: {
                                if appState.isSyncingSkland {
                                    ProgressView().scaleEffect(0.8)
                                } else {
                                    Text("同步")
                                }
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    } else {
                        Text("尚未绑定森空岛账号，绑定后控制台将自动显示实时理智与日常进度。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    Button {
                        showSklandSheet = true
                    } label: {
                        Label(appState.snapshot.skland.configured ? "更换 / 绑定新森空岛账号" : "绑定森空岛账号", systemImage: "link.badge.plus")
                    }
                }

                // 2. MAA Emulator Connection
                Section("MAA 模拟器连接") {
                    TextField("ADB 路径", text: $maaConfig.adb_path)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("设备地址（如 127.0.0.1:16384）", text: $maaConfig.address)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()

                    Picker("客户端类型", selection: Binding(
                        get: { maaConfig.client_type ?? "Official" },
                        set: { maaConfig.client_type = $0 }
                    )) {
                        Text("官服 (Official)").tag("Official")
                        Text("B 服 (Bilibili)").tag("Bilibili")
                        Text("美服 (YoStarEN)").tag("YoStarEN")
                        Text("日服 (YoStarJP)").tag("YoStarJP")
                    }

                    HStack {
                        Button {
                            Task { await testConnection() }
                        } label: {
                            HStack(spacing: 6) {
                                if isTesting { ProgressView().scaleEffect(0.75) }
                                Text(isTesting ? "测试中…" : "测试连接")
                            }
                        }
                        .disabled(isTesting)

                        Spacer()

                        Button("保存连接配置") {
                            hapticTrigger.toggle()
                            Task { await saveMaaConfig() }
                        }
                        .fontWeight(.semibold)
                        .disabled(isSaving)
                    }

                    if let msg = testStatusMessage {
                        Label(msg, systemImage: testStatusSuccess ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                            .font(.caption)
                            .foregroundStyle(testStatusSuccess ? .green : .orange)
                    }
                }

                // 3. Notifications
                Section("通知推送") {
                    Toggle("启用任务通知", isOn: $notifications.enabled)

                    if notifications.enabled {
                        Toggle("Webhook 通知", isOn: $notifications.channels.webhook.enabled)
                        if notifications.channels.webhook.enabled {
                            TextField("Webhook URL", text: $notifications.channels.webhook.url)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .keyboardType(.URL)
                            TextField("标头（如 Authorization: Bearer ...）", text: $notifications.channels.webhook.header)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                            SecureField("签名密钥（可选）", text: $notifications.channels.webhook.secret)
                        }

                        Toggle("Telegram 通知", isOn: $notifications.channels.telegram.enabled)
                        if notifications.channels.telegram.enabled {
                            SecureField("Bot Token", text: $notifications.channels.telegram.botToken)
                            TextField("Chat ID", text: $notifications.channels.telegram.chatId)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                        }
                    }

                    Button("保存通知配置") {
                        hapticTrigger.toggle()
                        Task { await saveNotifications() }
                    }
                    .fontWeight(.semibold)
                    .disabled(isSaving)
                }

                // 4. Version Info
                if let v = versionInfo {
                    Section("服务端版本") {
                        LabeledContent("MAA CLI", value: v.cli ?? "-")
                        LabeledContent("MAA Core", value: v.core ?? "-")
                        if let res = v.resource?.lastUpdated {
                            LabeledContent("资源更新", value: res)
                        }
                    }
                }

                // 5. Client & Appearance
                Section("客户端与外观") {
                    Picker("主题模式", selection: Bindable(appState).themePreference) {
                        ForEach(AppThemePreference.allCases) { pref in
                            Label(pref.label, systemImage: pref.iconName).tag(pref)
                        }
                    }
                    .pickerStyle(.segmented)

                    LabeledContent("客户端版本", value: Self.appVersionLabel)
                    LabeledContent("服务器地址", value: appState.serverURLString)
                    if let user = appState.currentUser {
                        LabeledContent("当前账号", value: "\(user.displayName) (@\(user.username))")
                    }

                    NavigationLink {
                        AccountSecurityView()
                    } label: {
                        Label("会话、PAT 令牌与修改密码", systemImage: "key.shield.fill")
                    }

                    Button("退出登录并切换服务器", role: .destructive) {
                        Task { await appState.logout() }
                    }
                }
            }
            .refreshable { await loadAll() }
            .navigationTitle("配置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showWebConfig = true
                    } label: {
                        Image(systemName: "safari")
                    }
                    .accessibilityLabel("打开完整 Web 配置")
                }
            }
            .task { await loadAll() }
            .sheet(isPresented: $showSklandSheet) {
                SklandBindSheet {
                    Task { await appState.refreshDashboard() }
                }
            }
            .sheet(isPresented: $showWebConfig) {
                EmbeddedWebTabView(title: "完整配置（Web）", path: "/app/config")
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    private static var appVersionLabel: String {
        let ver = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        return "v\(ver) (\(build))"
    }

    private func loadAll() async {
        async let cfg = try? appState.client.fetchMaaConfig()
        async let notif = try? appState.client.fetchNotificationConfig()
        async let ver = try? appState.client.fetchMaaVersion()
        let (c, n, v) = await (cfg, notif, ver)
        if let c { maaConfig = c }
        if let n { notifications = n }
        if let v { versionInfo = v }
    }

    private func testConnection() async {
        isTesting = true
        defer { isTesting = false }
        do {
            let res = try await appState.client.testMaaConnection(adbPath: maaConfig.adb_path, address: maaConfig.address)
            testStatusSuccess = res.connected ?? true
            testStatusMessage = res.message ?? "连接测试成功"
        } catch {
            testStatusSuccess = false
            testStatusMessage = error.localizedDescription
        }
    }

    private func saveMaaConfig() async {
        isSaving = true
        defer { isSaving = false }
        do {
            try await appState.client.saveMaaConfig(maaConfig)
            appState.showToast("MAA 连接配置已保存")
        } catch {
            appState.showToast("保存失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func saveNotifications() async {
        isSaving = true
        defer { isSaving = false }
        do {
            try await appState.client.saveNotificationConfig(notifications)
            appState.showToast("通知配置已保存")
        } catch {
            appState.showToast("保存失败：\(error.localizedDescription)", isError: true)
        }
    }
}

private struct SklandBindSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let onBound: () -> Void

    @State private var mode = 0 // 0 = password, 1 = cred+token
    @State private var account = ""
    @State private var password = ""
    @State private var cred = ""
    @State private var token = ""
    @State private var uid = ""
    @State private var isSubmitting = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("绑定方式", selection: $mode) {
                        Text("鹰角账号密码").tag(0)
                        Text("Cred & Token").tag(1)
                    }
                    .pickerStyle(.segmented)
                }

                if mode == 0 {
                    Section("鹰角通行证") {
                        TextField("手机号或邮箱", text: $account)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        SecureField("密码", text: $password)
                        TextField("UID（多角色时可选）", text: $uid)
                            .keyboardType(.numberPad)
                    }
                } else {
                    Section("森空岛凭据") {
                        TextField("Cred", text: $cred)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        TextField("Token", text: $token)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        TextField("UID（可选）", text: $uid)
                            .keyboardType(.numberPad)
                    }
                }

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .font(.caption)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button {
                        Task { await submit() }
                    } label: {
                        HStack {
                            Spacer()
                            if isSubmitting { ProgressView().padding(.trailing, 6) }
                            Text(isSubmitting ? "绑定中…" : "确认绑定")
                                .fontWeight(.semibold)
                            Spacer()
                        }
                    }
                    .disabled(isSubmitting)
                }
            }
            .navigationTitle("绑定森空岛")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
            }
        }
    }

    private func submit() async {
        isSubmitting = true
        errorMessage = nil
        defer { isSubmitting = false }
        do {
            if mode == 0 {
                _ = try await appState.client.loginSkland(account: account, password: password, uid: uid)
            } else {
                _ = try await appState.client.saveSklandCredentials(cred: cred, token: token, uid: uid)
            }
            appState.showToast("森空岛账号绑定成功")
            onBound()
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
