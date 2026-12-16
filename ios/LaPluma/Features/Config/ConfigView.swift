import LaPlumaCore
import SwiftUI

struct ConfigView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum SectionTab: String, CaseIterable, Identifiable {
        case connection = "连接"
        case updates = "更新"
        case system = "系统"
        var id: String { rawValue }
        var icon: String {
            switch self {
            case .connection: return "cable.connector"
            case .updates: return "arrow.triangle.2.circlepath"
            case .system: return "gearshape.fill"
            }
        }
    }

    @State private var activeTab: SectionTab = .connection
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

    private let clientTypes: [(String, String)] = [
        ("Official", "官服"),
        ("Bilibili", "B 服"),
        ("Txwy", "繁中服"),
        ("YostarEN", "美服"),
        ("YostarJP", "日服"),
        ("YostarKR", "韩服"),
    ]

    private let platformConfigs: [(String, String)] = [
        ("CompatMac", "CompatMac (macOS)"),
        ("CompatPOSIXShell", "POSIX (Linux)"),
        ("General", "General (Windows)"),
    ]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    LaPlumaSegmentedBar(
                        options: SectionTab.allCases,
                        selection: $activeTab,
                        label: { $0.rawValue },
                        icon: { $0.icon }
                    )

                    switch activeTab {
                    case .connection:
                        connectionTabContent
                    case .updates:
                        updatesTabContent
                    case .system:
                        systemTabContent
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .background { LaPlumaBackdrop() }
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

    // MARK: - 1. Connection Tab

    private var connectionTabContent: some View {
        VStack(spacing: 14) {
            // Skland Account Card
            LaPlumaSectionCard(
                icon: "person.crop.circle.badge.checkmark",
                title: "森空岛账号",
                subtitle: appState.snapshot.skland.configured ? "已连接实时理智与日常数据源" : "绑定后控制台自动显示实时理智",
                tint: appState.snapshot.skland.configured ? .green : .accentColor
            ) {
                if appState.snapshot.skland.configured {
                    Button {
                        hapticTrigger.toggle()
                        Task { await appState.syncSkland() }
                    } label: {
                        if appState.isSyncingSkland {
                            ProgressView().scaleEffect(0.75)
                        } else {
                            Label("同步", systemImage: "arrow.clockwise")
                                .font(.system(size: 11.5, weight: .semibold))
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                    .buttonStyle(.plain)
                }
            } bodyContent: {
                VStack(alignment: .leading, spacing: 12) {
                    if appState.snapshot.skland.configured {
                        HStack(spacing: 12) {
                            if let charID = appState.snapshot.skland.profile?.resolvedAvatarCharID,
                               let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: charID) {
                                AsyncImage(url: url) { phase in
                                    if let img = phase.image {
                                        img.resizable().scaledToFill()
                                    } else {
                                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            .fill(Color.accentColor.opacity(0.18))
                                            .overlay(
                                                Text(String((appState.snapshot.skland.nickname ?? "博").prefix(1)))
                                                    .font(.system(size: 16, weight: .bold))
                                                    .foregroundStyle(Color.accentColor)
                                            )
                                    }
                                }
                                .frame(width: 42, height: 42)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                            VStack(alignment: .leading, spacing: 2) {
                                Text(appState.snapshot.skland.nickname ?? "已绑定博士")
                                    .font(.system(size: 15, weight: .bold))
                                Text("\(appState.snapshot.skland.channel ?? "官服") · UID \(appState.snapshot.skland.uid ?? "-")")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                        }
                    }

                    Button {
                        showSklandSheet = true
                    } label: {
                        Label(appState.snapshot.skland.configured ? "更换 / 绑定新森空岛账号" : "绑定森空岛账号", systemImage: "link.badge.plus")
                            .font(.system(size: 13, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                    }
                    .buttonStyle(.glass)
                }
            }

            // MAA Connection Card
            LaPlumaSectionCard(
                icon: "cable.connector",
                title: "MAA 模拟器连接",
                subtitle: "配置 ADB 路径、设备地址与客户端区服",
                tint: .accentColor
            ) {
                VStack(alignment: .leading, spacing: 12) {
                    LaPlumaTextField(label: "ADB 路径", placeholder: "/opt/homebrew/bin/adb", text: $maaConfig.adb_path)
                    LaPlumaTextField(label: "设备地址", placeholder: "127.0.0.1:16384", text: $maaConfig.address)

                    VStack(alignment: .leading, spacing: 6) {
                        Text("客户端区服")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                            ForEach(clientTypes, id: \.0) { val, title in
                                let active = (maaConfig.client_type ?? "Official") == val
                                Button(title) { maaConfig.client_type = val }
                                    .font(.system(size: 12, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 8)
                                    .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                    .foregroundStyle(active ? .white : .secondary)
                                    .buttonStyle(.plain)
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("运行平台配置")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                        HStack(spacing: 6) {
                            ForEach(platformConfigs, id: \.0) { val, title in
                                let active = maaConfig.config == val
                                Button(title.split(separator: " ").first.map(String.init) ?? title) {
                                    maaConfig.config = val
                                }
                                .font(.system(size: 11.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 8)
                                .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .foregroundStyle(active ? .white : .secondary)
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    if let msg = testStatusMessage {
                        HStack(spacing: 6) {
                            Image(systemName: testStatusSuccess ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                .foregroundStyle(testStatusSuccess ? .green : .orange)
                            Text(msg).font(.caption)
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background((testStatusSuccess ? Color.green : Color.orange).opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    HStack(spacing: 10) {
                        Button {
                            Task { await testConnection() }
                        } label: {
                            HStack(spacing: 5) {
                                if isTesting { ProgressView().scaleEffect(0.75) }
                                Text(isTesting ? "测试中…" : "测试连接")
                                    .font(.system(size: 13, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                        }
                        .buttonStyle(.glass)
                        .disabled(isTesting)

                        Button {
                            hapticTrigger.toggle()
                            Task { await saveMaaConfig() }
                        } label: {
                            Text("保存连接")
                                .font(.system(size: 13, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 28)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isSaving)
                    }
                }
            }
        }
    }

    // MARK: - 2. Updates Tab

    private var updatesTabContent: some View {
        VStack(spacing: 14) {
            LaPlumaSectionCard(
                icon: "shippingbox.fill",
                title: "MAA 运行时版本",
                subtitle: "服务端当前核心与资源包状态",
                tint: .blue
            ) {
                LaPlumaBadge(
                    text: versionInfo?.resource?.status == "current" ? "最新" : "已就绪",
                    dotColor: .green,
                    tint: .green
                )
            } bodyContent: {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    versionTile(label: "MAA CLI", value: versionInfo?.cli ?? "-")
                    versionTile(label: "MAA Core", value: versionInfo?.core ?? "-")
                    versionTile(label: "资源状态", value: versionInfo?.resource?.status ?? "-")
                    versionTile(label: "资源更新日", value: versionInfo?.resource?.lastUpdated ?? "-")
                }
            }

            LaPlumaSectionCard(
                icon: "bell.badge.fill",
                title: "通知通道状态",
                subtitle: notifications.enabled ? "已开启推送通知" : "未开启推送通知",
                tint: .purple
            ) {
                Toggle("", isOn: $notifications.enabled)
                    .labelsHidden()
                    .tint(Color.accentColor)
            } bodyContent: {
                VStack(alignment: .leading, spacing: 12) {
                    if notifications.enabled {
                        LaPlumaToggleRow(title: "Webhook 推送", isOn: $notifications.channels.webhook.enabled)
                        if notifications.channels.webhook.enabled {
                            LaPlumaTextField(label: "Webhook URL", placeholder: "https://...", text: $notifications.channels.webhook.url, keyboard: .URL)
                            LaPlumaTextField(label: "请求标头", placeholder: "Authorization: Bearer ...", text: $notifications.channels.webhook.header)
                            LaPlumaTextField(label: "签名密钥（可选）", placeholder: "Secret", text: $notifications.channels.webhook.secret, isSecure: true)
                        }
                        Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)
                        LaPlumaToggleRow(title: "Telegram 推送", isOn: $notifications.channels.telegram.enabled)
                        if notifications.channels.telegram.enabled {
                            LaPlumaTextField(label: "Bot Token", placeholder: "Token", text: $notifications.channels.telegram.botToken, isSecure: true)
                            LaPlumaTextField(label: "Chat ID", placeholder: "Chat ID", text: $notifications.channels.telegram.chatId)
                        }
                    }

                    Button {
                        hapticTrigger.toggle()
                        Task { await saveNotifications() }
                    } label: {
                        Text("保存通知配置")
                            .font(.system(size: 13.5, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(isSaving)
                }
            }
        }
    }

    private func versionTile(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(.secondary)
            Text(value)
                .font(.system(size: 14, weight: .bold, design: .monospaced))
                .lineLimit(1)
                .minimumScaleFactor(0.75)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(11)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    // MARK: - 3. System Tab

    private var systemTabContent: some View {
        VStack(spacing: 14) {
            LaPlumaSectionCard(
                icon: "paintbrush.fill",
                title: "客户端与外观",
                subtitle: "浅色 / 深色主题实时生效",
                tint: .accentColor
            ) {
                LaPlumaBadge(text: Self.appVersionLabel, tint: .accentColor)
            } bodyContent: {
                VStack(alignment: .leading, spacing: 12) {
                    LaPlumaSegmentedBar(
                        options: AppThemePreference.allCases,
                        selection: Bindable(appState).themePreference,
                        label: { $0.label },
                        icon: { $0.iconName }
                    )

                    infoRow(title: "服务端地址", value: appState.serverURLString)
                    if let user = appState.currentUser {
                        infoRow(title: "当前登录账号", value: "\(user.displayName) (@\(user.username))")
                    }
                }
            }

            LaPlumaSectionCard(
                icon: "key.shield.fill",
                title: "账号与安全",
                subtitle: "管理登录设备会话、PAT 令牌与密码",
                tint: .orange
            ) {
                VStack(spacing: 10) {
                    NavigationLink {
                        AccountSecurityView()
                    } label: {
                        HStack {
                            Label("打开会话与 PAT 令牌管理", systemImage: "person.badge.key.fill")
                                .font(.system(size: 13.5, weight: .semibold))
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.tertiary)
                        }
                        .padding(12)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .foregroundStyle(.primary)
                    }
                    .buttonStyle(.plain)

                    Button {
                        Task { await appState.logout() }
                    } label: {
                        Label("退出登录并切换服务器", systemImage: "rectangle.portrait.and.arrow.right")
                            .font(.system(size: 13.5, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                    }
                    .buttonStyle(.glassProminent)
                    .tint(.red)
                }
            }
        }
    }

    private func infoRow(title: String, value: String) -> some View {
        HStack {
            Text(title)
                .font(.system(size: 13))
                .foregroundStyle(.secondary)
            Spacer()
            Text(value)
                .font(.system(size: 13, weight: .semibold))
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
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
                                Text(errorMessage)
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
                                        .font(.system(size: 14, weight: .semibold))
                                }
                                .frame(maxWidth: .infinity)
                                .frame(height: 32)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(isSubmitting)
                        }
                    }
                }
                .padding(16)
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("绑定森空岛")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
            }
        }
    }

    private func submit() async {
        isSubmitting = true
        errorMessage = nil
        defer { isSubmitting = false }
        do {
            if mode == .password {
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
