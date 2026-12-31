import LaPlumaCore
import SwiftUI

struct ConfigView: View {
    @Environment(AppState.self) private var appState
    #if os(macOS)
    @Environment(LocalBackendManager.self) private var backend
    @State private var openAtLogin = MacDesktopServices.isOpenAtLoginEnabled
    @State private var isRestartingBackend = false
    @State private var cachedLANIPs: [String] = []
    #endif
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.calendar) private var calendar

    private enum ConfigRoute: Hashable {
        case accountSecurity
    }

    #if os(macOS)
    private enum MacConfigTab: String, CaseIterable, Identifiable {
        case connection = "连接配置"
        case updates = "组件更新"
        case system = "系统与安全"
        var id: String { rawValue }
        var icon: String {
            switch self {
            case .connection: return "link"
            case .updates: return "arrow.down.circle"
            case .system: return PrtsGlyph.shieldCheck.assetName
            }
        }
    }
    @State private var macTab: MacConfigTab = .connection
    @State private var isSwitchingCoreChannel = false
    private let connectionPresets: [(String, String)] = [
        ("General", "通用配置 (General)"),
        ("MuMuPlayer12", "MuMu 模拟器 12"),
        ("PlayCover", "PlayCover (macOS)"),
        ("LDPlayer", "雷电模拟器"),
        ("BlueStacks", "蓝叠模拟器"),
        ("WSA", "WSA (Windows 子系统)"),
        ("WSAOld", "WSA 旧版"),
        ("ARPS", "ARPS (实机/无障碍)"),
    ]
    private let touchModes: [(String, String)] = [
        ("", "自动选择"),
        ("maatouch", "MaaTouch"),
        ("minitouch", "MiniTouch"),
        ("adb", "ADB Input"),
        ("MacPlayTools", "MacPlayTools"),
        ("MumuExtras", "MumuExtras"),
        ("WsaExtras", "WsaExtras"),
        ("ModAvdExtras", "ModAvdExtras"),
        ("MaaFw", "MaaFw (Linux/Native)"),
    ]
    #endif

    private enum SectionTab: String, CaseIterable, Identifiable {
        case connection = "连接"
        case notifications = "通知"
        case system = "系统"
        var id: String { rawValue }
        var icon: String {
            switch self {
            case .connection: return "link"
            case .notifications: return "bell"
            case .system: return PrtsGlyph.config.assetName
            }
        }
    }

    @State private var activeTab: SectionTab = .connection
    @State private var maaConfig = MaaConnectionSettings()
    @State private var notifications = NotificationSettingsModel()
    @State private var isNotifDirty = false
    @State private var versionInfo: MaaVersionInfo?
    @State private var appUpdateStatus: AppUpdateStatus?
    @State private var appUpdateProgress: AppUpdateProgress?
    @State private var isCheckingAppUpdate = false
    @State private var isRemoteUpdatingApp = false
    @State private var showAppUpdateConfirm = false
    @State private var isTesting = false
    @State private var testStatusMessage: String?
    @State private var testStatusSuccess = false
    @State private var isTestingOCR = false
    @State private var ocrReport: OCRCompatReport?
    @State private var ocrError: String?
    @State private var isSaving = false
    @State private var showSklandSheet = false
    @State private var hapticTrigger = false

    // Device discovery
    @State private var discoveredDevices: [DiscoveredDevice] = []
    @State private var discoveryMessage: String?
    @State private var isDiscovering = false

    // Skland unbind confirmation
    @State private var pendingUnbindAccount: SklandAccountSummary?

    // Component updates & auto-update
    private enum PendingComponentUpdate: Identifiable {
        case resources, core
        var id: Self { self }
        var title: String {
            switch self {
            case .resources: return "同步 MAA 资源"
            case .core: return "更新 MaaCore"
            }
        }
        var detail: String {
            switch self {
            case .resources: return "将从远程拉取最新 MAA 活动与干员识别资源包，可能需要数分钟。"
            case .core: return "将下载并更新服务端 MaaCore 核心与资源，耗时较长，请确认当前无任务运行。"
            }
        }
    }
    @State private var pendingUpdateAction: PendingComponentUpdate?
    @State private var activeUpdateKind: PendingComponentUpdate?
    @State private var maaUpdateProgress: MaaUpdateProgress?
    @State private var isCancelingMaaUpdate = false
    @State private var autoUpdate = AutoUpdateConfig()
    @State private var isAutoUpdateDirty = false
    @State private var isSavingAutoUpdate = false

    // Resource source (MirrorChyan CDK / Git) & GitHub network acceleration
    @State private var resourceSource = ResourceSourceConfig()
    @State private var resourceSourceType: String = "git"
    @State private var mirrorCdkInput = ""
    @State private var mirrorCheckInterval = 600
    @State private var githubMirrorMode: String = "auto"
    @State private var githubMirrorURL = ""
    @State private var networkProxyURL = ""
    @State private var isSavingResourceSource = false

    private let gpuOcrOptions: [(String, String)] = [
        ("", "CPU 默认"),
        ("webgpu:0", "WebGPU"),
        ("directml:0", "DirectML"),
        ("0", "GPU 0"),
    ]

    private let clientTypes: [(String, String)] = [
        ("Official", "官服"),
        ("Bilibili", "B 服"),
        ("Txwy", "繁中服"),
        ("YostarEN", "美服"),
        ("YostarJP", "日服"),
        ("YostarKR", "韩服"),
    ]

    var body: some View {
        LaPlumaTabNavigationContainer {
            Group {
                #if os(macOS)
                macConfigWorkspace
                #else
                ScrollView {
                    VStack(spacing: LaPlumaMetrics.sectionGap) {
                        LaPlumaSegmentedBar(
                            options: SectionTab.allCases,
                            selection: $activeTab,
                            label: { $0.rawValue },
                            icon: { $0.icon }
                        )

                        switch activeTab {
                        case .connection:
                            connectionTabContent
                        case .notifications:
                            NotificationSettingsCard(notifications: $notifications, isDirty: $isNotifDirty)
                        case .system:
                            systemTabContent
                        }
                    }
                    .laPlumaDesktopReadable()
                }
                .scrollEdgeEffectStyle(.soft, for: .all)
                .refreshable { await loadAll() }
                #endif
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("配置")
            .laPlumaInlineNavigationTitle()
            .task {
                #if os(macOS)
                applyPendingConfigSection()
                #endif
                await loadAll()
            }
            #if os(macOS)
            .onChange(of: appState.pendingConfigSection) { _, _ in
                applyPendingConfigSection()
            }
            .task(id: backend.lanAccessEnabled) {
                cachedLANIPs = backend.lanAccessEnabled ? MacDesktopServices.localLANIPv4Addresses() : []
            }
            #else
            .navigationDestination(for: ConfigRoute.self) { route in
                switch route {
                case .accountSecurity: AccountSecurityView()
                }
            }
            #endif
            .sheet(isPresented: $showSklandSheet) {
                SklandBindSheet {
                    Task { await appState.refreshDashboard() }
                }
                .scrollIndicators(.never)
            }
            .alert("解绑森空岛账号", item: $pendingUnbindAccount) { acc in
                Button("解绑", role: .destructive) {
                    Task { await unbindSklandAccount(acc) }
                }
                Button("取消", role: .cancel) {}
            } message: { acc in
                Text("确认移除「\(acc.resolvedDisplayName)」的森空岛凭证？")
            }
            .alert(pendingUpdateAction?.title ?? "确认更新", item: $pendingUpdateAction) { kind in
                Button("开始执行") {
                    Task { await runComponentUpdate(kind) }
                }
                Button("取消", role: .cancel) {}
            } message: { kind in
                Text(kind.detail)
            }
            .alert(
                "远程更新服务端",
                isPresented: $showAppUpdateConfirm
            ) {
                Button("更新并重启") {
                    Task { await runRemoteAppUpdate() }
                }
                Button("取消", role: .cancel) {}
            } message: {
                let target = appUpdateStatus?.latestVersion.map { " v\($0)" } ?? ""
                Text("将指示 Mac 端自动下载、校验并原位替换至\(target)，完成后服务端会自动重启（期间短暂断开几秒）。")
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    // MARK: - 1. Connection Tab

    private var connectionTabContent: some View {
        VStack(spacing: LaPlumaMetrics.sectionGap) {
            #if os(macOS)
            macDesktopServiceCard
            #endif

            // Skland Account Card
            LaPlumaSectionCard(
                icon: PrtsGlyph.users.assetName,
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
                                        RoundedRectangle(cornerRadius: 12)
                                            .fill(Color.accentColor.opacity(0.18))
                                            .overlay {
                                                Text(String((appState.snapshot.skland.nickname ?? "博").prefix(1)))
                                                    .font(.headline)
                                                    .foregroundStyle(Color.accentColor)
                                            }
                                    }
                                }
                                .frame(width: 42, height: 42)
                                .clipShape(.rect(cornerRadius: 12))
                            }
                            VStack(alignment: .leading, spacing: 2) {
                                Text(appState.snapshot.skland.nickname ?? "已绑定博士")
                                    .font(.headline)
                                Text("\(appState.snapshot.skland.channel ?? "官服") · UID \(appState.snapshot.skland.uid ?? "-")")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                        }

                        if let bindings = appState.snapshot.skland.bindings, bindings.count > 1 {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("切换角色")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                ScrollView(.horizontal) {
                                    HStack(spacing: 6) {
                                        ForEach(bindings) { b in
                                            let isCurrent = b.uid == appState.snapshot.skland.uid
                                            Button {
                                                guard !isCurrent else { return }
                                                hapticTrigger.toggle()
                                                Task { await appState.switchSklandUID(uid: b.uid) }
                                            } label: {
                                                Text("\(b.nickname ?? b.uid)\(b.channelName.map { " · \($0)" } ?? "")")
                                                    .font(.system(size: 11.5, weight: .semibold))
                                                    .padding(.horizontal, 10)
                                                    .padding(.vertical, 6)
                                                    .background(isCurrent ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                                    .foregroundStyle(isCurrent ? .white : .secondary)
                                            }
                                            .buttonStyle(.plain)
                                            .disabled(appState.isSyncingSkland)
                                        }
                                    }
                                }
                            }
                        }

                        if let accounts = appState.snapshot.skland.accounts, !accounts.isEmpty {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("已绑定账号 (\(accounts.count))")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                ForEach(accounts) { acc in
                                    let isActive = acc.active == true || acc.id == appState.snapshot.skland.activeAccountId
                                    HStack(spacing: 8) {
                                        Button {
                                            guard !isActive else { return }
                                            hapticTrigger.toggle()
                                            Task { await appState.switchSklandAccount(accountId: acc.id) }
                                        } label: {
                                            HStack(spacing: 8) {
                                                Image(systemName: isActive ? "checkmark.circle.fill" : "circle")
                                                    .font(.system(size: 14))
                                                    .foregroundStyle(isActive ? Color.green : .secondary)
                                                VStack(alignment: .leading, spacing: 1) {
                                                    Text(acc.resolvedDisplayName)
                                                        .font(.system(size: 13, weight: .semibold))
                                                        .foregroundStyle(.primary)
                                                    Text("\(acc.channel ?? "官服") · UID \(acc.uid ?? "-")")
                                                        .font(.caption2)
                                                        .foregroundStyle(.secondary)
                                                }
                                                Spacer()
                                            }
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(appState.isSyncingSkland)

                                        Button {
                                            pendingUnbindAccount = acc
                                        } label: {
                                            Image(systemName: "trash")
                                                .font(.system(size: 12.5, weight: .semibold))
                                                .foregroundStyle(.red)
                                                .padding(7)
                                                .background(Color.red.opacity(0.10), in: Circle())
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityLabel("解绑账号")
                                    }
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 8)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                                }
                            }
                        }
                    }

                    Button {
                        showSklandSheet = true
                    } label: {
                        Label(appState.snapshot.skland.configured ? "添加 / 更换森空岛账号" : "绑定森空岛账号", systemImage: "link.badge.plus")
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
                    #if os(macOS)
                    HStack(alignment: .bottom, spacing: 8) {
                        LaPlumaTextField(label: "ADB 路径", placeholder: "/opt/homebrew/bin/adb", text: $maaConfig.adb_path)
                        Button("选择…") {
                            if let picked = MacDesktopServices.pickADBExecutable(initialPath: maaConfig.adb_path) {
                                maaConfig.adb_path = picked
                            }
                        }
                        .frame(height: 36)
                    }
                    #else
                    LaPlumaTextField(label: "ADB 路径", placeholder: "/opt/homebrew/bin/adb", text: $maaConfig.adb_path)
                    #endif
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
                        HStack {
                            Text("OCR 推理后端")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Text((maaConfig.gpu_ocr ?? "") == "webgpu:0" ? "Metal / Vulkan 加速" : ((maaConfig.gpu_ocr ?? "") == "0" ? "Windows DirectML" : "通用稳定"))
                                .font(.caption2)
                                .foregroundStyle(.tertiary)
                        }
                        HStack(spacing: 6) {
                            ForEach(gpuOcrOptions, id: \.0) { val, title in
                                let active = (maaConfig.gpu_ocr ?? "") == val
                                Button(title) {
                                    maaConfig.gpu_ocr = val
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

                    VStack(spacing: 8) {
                        Toggle("部署干员时自动暂停", isOn: Binding(
                            get: { maaConfig.deployment_with_pause == true },
                            set: { maaConfig.deployment_with_pause = $0 }
                        ))
                        .font(.system(size: 13))
                        .tint(Color.accentColor)

                        Toggle("启用 AdbLite 控制器", isOn: Binding(
                            get: { maaConfig.adb_lite_enabled == true },
                            set: { maaConfig.adb_lite_enabled = $0 }
                        ))
                        .font(.system(size: 13))
                        .tint(Color.accentColor)
                    }

                    if !discoveredDevices.isEmpty || discoveryMessage != nil {
                        VStack(alignment: .leading, spacing: 8) {
                            if let msg = discoveryMessage {
                                Text(msg)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            ForEach(discoveredDevices) { dev in
                                Button {
                                    maaConfig.address = dev.address
                                    if let adb = dev.adbPath, !adb.isEmpty {
                                        maaConfig.adb_path = adb
                                    }
                                    hapticTrigger.toggle()
                                    appState.showToast("已填入设备地址：\(dev.address)")
                                } label: {
                                    HStack(spacing: 8) {
                                        Circle()
                                            .fill(dev.state == "device" ? Color.green : Color.orange)
                                            .frame(width: 7, height: 7)
                                        Text(dev.address)
                                            .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                                            .foregroundStyle(.primary)
                                        Spacer()
                                        Text(deviceStateLabel(dev.state))
                                            .font(.caption2.weight(.semibold))
                                            .foregroundStyle(dev.state == "device" ? .green : .secondary)
                                    }
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 8)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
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

                    HStack(spacing: 8) {
                        Button {
                            Task { await discoverDevices() }
                        } label: {
                            HStack(spacing: 4) {
                                if isDiscovering { ProgressView().scaleEffect(0.75) }
                                Text(isDiscovering ? "扫描中…" : "扫描设备")
                                    .font(.system(size: 12.5, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                        }
                        .buttonStyle(.glass)
                        .disabled(isDiscovering)

                        Button {
                            Task { await testConnection() }
                        } label: {
                            HStack(spacing: 4) {
                                if isTesting { ProgressView().scaleEffect(0.75) }
                                Text(isTesting ? "测试中…" : "测试连接")
                                    .font(.system(size: 12.5, weight: .semibold))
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
                                .font(.system(size: 12.5, weight: .semibold))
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
        VStack(spacing: LaPlumaMetrics.sectionGap) {
            // La Pluma Server Self-Update Card
            LaPlumaSectionCard(
                icon: "arrow.down.circle.fill",
                title: "La Pluma 服务端",
                subtitle: appUpdateStatus?.hasUpdate == true
                    ? "发现新版本 v\(appUpdateStatus?.latestVersion ?? "")，支持远程一键更新重启"
                    : "当前运行版本 \(appUpdateStatus.map { "v\($0.currentVersion)" } ?? "-")",
                tint: appUpdateStatus?.hasUpdate == true ? .accentColor : .green
            ) {
                if let st = appUpdateStatus {
                    if st.hasUpdate, let latest = st.latestVersion {
                        LaPlumaBadge(text: "v\(latest)", dotColor: .accentColor, tint: .accentColor)
                    } else {
                        LaPlumaBadge(text: "已是最新", dotColor: .green, tint: .green)
                    }
                }
            } bodyContent: {
                VStack(alignment: .leading, spacing: 10) {
                    if let st = appUpdateStatus, st.hasUpdate, let notes = st.notes?.trimmingCharacters(in: .whitespacesAndNewlines), !notes.isEmpty {
                        Text(notes)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(5)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }

                    if isRemoteUpdatingApp, let prog = appUpdateProgress {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(prog.message ?? "正在更新服务端…")
                                    .font(.caption.weight(.medium))
                                Spacer()
                                if let pct = prog.percent {
                                    Text("\(pct)%")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                            }
                            ProgressView(value: Double(max(4, min(100, prog.percent ?? 0))), total: 100)
                                .tint(Color.accentColor)
                        }
                        .padding(10)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }

                    HStack(spacing: 8) {
                        Button {
                            hapticTrigger.toggle()
                            Task { await checkServerAppUpdate(force: true) }
                        } label: {
                            HStack(spacing: 4) {
                                if isCheckingAppUpdate { ProgressView().scaleEffect(0.75) }
                                Text(isCheckingAppUpdate ? "检查中…" : "检查更新")
                                    .font(.system(size: 12.5, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                        }
                        .buttonStyle(.glass)
                        .disabled(isCheckingAppUpdate || isRemoteUpdatingApp)

                        if let st = appUpdateStatus, st.hasUpdate {
                            if st.canRemoteInstall == true {
                                Button {
                                    hapticTrigger.toggle()
                                    showAppUpdateConfirm = true
                                } label: {
                                    HStack(spacing: 4) {
                                        if isRemoteUpdatingApp { ProgressView().tint(.white).scaleEffect(0.75) }
                                        Text(isRemoteUpdatingApp ? "更新中…" : "更新并重启")
                                            .font(.system(size: 12.5, weight: .semibold))
                                    }
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 28)
                                }
                                .buttonStyle(.glassProminent)
                                .disabled(isRemoteUpdatingApp)
                            } else if let raw = st.releaseUrl, let url = URL(string: raw) {
                                Link(destination: url) {
                                    Text("查看发布页")
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .frame(maxWidth: .infinity)
                                        .frame(height: 28)
                                }
                                .buttonStyle(.glassProminent)
                            }
                        }
                    }
                }
            }

            LaPlumaSectionCard(
                icon: PrtsGlyph.packageBox.assetName,
                title: "MAA 运行时版本",
                subtitle: versionInfo?.resource?.message ?? "服务端当前核心与资源包状态",
                tint: .blue
            ) {
                let resStatus = versionInfo?.resource?.status
                let badgeText = resStatus == "current" ? "最新" : (resStatus == "stale" ? "需要同步" : "未知")
                let badgeTint: Color = resStatus == "current" ? .green : (resStatus == "stale" ? .orange : .secondary)
                LaPlumaBadge(
                    text: badgeText,
                    dotColor: badgeTint,
                    tint: badgeTint
                )
            } bodyContent: {
                VStack(spacing: 12) {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                        versionTile(label: "MaaCore", value: versionInfo?.core ?? "-")
                        versionTile(
                            label: "版本渠道",
                            value: (versionInfo?.core?.contains("beta") == true || versionInfo?.core?.contains("alpha") == true)
                                ? "测试版"
                                : (versionInfo?.core != nil ? "正式版" : "-")
                        )
                        versionTile(label: "资源状态", value: versionInfo?.resource?.status ?? "-")
                        versionTile(label: "资源更新日", value: versionInfo?.resource?.lastUpdated ?? "-")
                    }

                    if activeUpdateKind != nil, let prog = maaUpdateProgress {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 8) {
                                Text(prog.message?.isEmpty == false ? (prog.message ?? "") : "正在更新 MAA 组件…")
                                    .font(.caption.weight(.medium))
                                    .lineLimit(1)
                                Spacer()
                                if let pct = prog.percent, pct > 0 {
                                    Text("\(min(100, pct))%")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await cancelActiveMaaUpdate() }
                                } label: {
                                    Text(isCancelingMaaUpdate ? "取消中…" : "取消")
                                        .font(.caption.weight(.semibold))
                                }
                                .disabled(isCancelingMaaUpdate)
                            }
                            ProgressView(value: Double(max(6, min(100, prog.percent ?? 12))), total: 100)
                                .tint(Color.accentColor)
                        }
                        .padding(10)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }

                    HStack(spacing: 8) {
                        Button {
                            pendingUpdateAction = .resources
                        } label: {
                            HStack(spacing: 4) {
                                if activeUpdateKind == .resources { ProgressView().scaleEffect(0.75) }
                                Text(activeUpdateKind == .resources ? "同步中…" : "同步资源")
                                    .font(.system(size: 12, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(activeUpdateKind != nil)

                        Button {
                            pendingUpdateAction = .core
                        } label: {
                            HStack(spacing: 4) {
                                if activeUpdateKind == .core { ProgressView().scaleEffect(0.75) }
                                Text(activeUpdateKind == .core ? "更新中…" : "更新 Core")
                                    .font(.system(size: 12, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                        }
                        .buttonStyle(.glass)
                        .disabled(activeUpdateKind != nil)
                    }
                }
            }

            // MirrorChyan / Git Resource Source Card
            LaPlumaSectionCard(
                icon: "bolt.horizontal.circle.fill",
                title: "资源更新加速",
                subtitle: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk
                    ? "已启用 Mirror酱 CDK 高速热更新"
                    : "配置 Mirror酱 CDK 可大幅提升国内资源同步速度",
                tint: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk ? .green : .accentColor
            ) {
                LaPlumaBadge(
                    text: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk ? "Mirror酱" : "Git 默认",
                    dotColor: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk ? .green : .secondary,
                    tint: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk ? .green : .secondary
                )
            } bodyContent: {
                VStack(alignment: .leading, spacing: 12) {
                    Picker("更新源", selection: $resourceSourceType) {
                        Text("Git 官方").tag("git")
                        Text("Mirror酱 CDK").tag("mirrorchyan")
                    }
                    .pickerStyle(.segmented)

                    if resourceSourceType == "mirrorchyan" {
                        LaPlumaTextField(
                            label: "Mirror酱 CDK",
                            placeholder: resourceSource.hasCdk ? "已配置（\(resourceSource.cdkMasked ?? "已隐藏")），留空保持不变" : "粘贴 Mirror酱 CDK",
                            text: $mirrorCdkInput,
                            isSecure: true
                        )

                        Stepper(value: $mirrorCheckInterval, in: 60...86400, step: 60) {
                            HStack {
                                Text("检查间隔")
                                    .font(.system(size: 13))
                                Spacer()
                                Text("\(mirrorCheckInterval) 秒")
                                    .font(.system(size: 13, weight: .semibold).monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }

                    Divider()

                    VStack(alignment: .leading, spacing: 6) {
                        Text("GitHub 加速策略")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Picker("GitHub 加速策略", selection: $githubMirrorMode) {
                            Text("自动镜像").tag("auto")
                            Text("自定义镜像").tag("custom")
                            Text("仅直连").tag("direct")
                        }
                        .labelsHidden()
                        .pickerStyle(.segmented)
                    }

                    if githubMirrorMode == "custom" {
                        LaPlumaTextField(
                            label: "自定义加速前缀",
                            placeholder: "https://ghfast.top/",
                            text: $githubMirrorURL
                        )
                    }

                    LaPlumaTextField(
                        label: "网络代理（可选）",
                        placeholder: "http://127.0.0.1:7890 或 socks5://...",
                        text: $networkProxyURL
                    )

                    Button {
                        hapticTrigger.toggle()
                        Task { await saveResourceSource() }
                    } label: {
                        HStack(spacing: 6) {
                            if isSavingResourceSource { ProgressView().tint(.white).scaleEffect(0.75) }
                            Text(isSavingResourceSource ? "保存中…" : "保存资源更新源")
                                .font(.system(size: 13, weight: .semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(isSavingResourceSource)
                }
            }

            // Auto-Update Schedule Card
            LaPlumaSectionCard(
                icon: "clock.arrow.circlepath",
                title: "定时自动更新",
                subtitle: autoUpdate.enabled ? "每天 \(autoUpdate.time) 自动检查更新" : "已关闭定时自动更新",
                tint: .green
            ) {
                Toggle("启用定时自动更新", isOn: Binding(
                    get: { autoUpdate.enabled },
                    set: {
                        autoUpdate.enabled = $0
                        isAutoUpdateDirty = true
                    }
                ))
                .labelsHidden()
                .tint(Color.accentColor)
            } bodyContent: {
                VStack(spacing: 10) {
                    HStack {
                        Text("每日更新时间")
                            .font(.subheadline.weight(.medium))
                        Spacer()
                        DatePicker(
                            "每日更新时间",
                            selection: Binding(
                                get: { parseHHmm(autoUpdate.time) },
                                set: {
                                    autoUpdate.time = formatHHmm($0)
                                    isAutoUpdateDirty = true
                                }
                            ),
                            displayedComponents: .hourAndMinute
                        )
                        .labelsHidden()
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 11))

                    Toggle("自动更新 MaaCore 与资源", isOn: Binding(
                        get: { autoUpdate.updateCore },
                        set: { autoUpdate.updateCore = $0; isAutoUpdateDirty = true }
                    ))
                    .font(.system(size: 13.5))
                    .tint(Color.accentColor)

                    Toggle("自动同步游戏资源", isOn: Binding(
                        get: { autoUpdate.updateResources },
                        set: { autoUpdate.updateResources = $0; isAutoUpdateDirty = true }
                    ))
                    .font(.system(size: 13.5))
                    .tint(Color.accentColor)

                    if isAutoUpdateDirty {
                        Button {
                            hapticTrigger.toggle()
                            Task { await saveAutoUpdate() }
                        } label: {
                            HStack(spacing: 6) {
                                if isSavingAutoUpdate { ProgressView().tint(.white).scaleEffect(0.75) }
                                Text(isSavingAutoUpdate ? "保存中…" : "保存自动更新设置")
                                    .font(.system(size: 13, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isSavingAutoUpdate)
                    }
                }
            }
            LaPlumaSectionCard(
                icon: "paintbrush.fill",
                title: "客户端与外观",
                subtitle: "浅色 / 深色主题实时生效",
                tint: .accentColor
            ) {
                LaPlumaBadge(text: Self.appVersionLabel, tint: .accentColor)
            } bodyContent: {
                VStack(alignment: .leading, spacing: 12) {
                    Picker("外观模式", selection: Bindable(appState).themePreference) {
                        ForEach(AppThemePreference.allCases) { pref in
                            Text(pref.label).tag(pref)
                        }
                    }
                    .pickerStyle(.segmented)

                    infoRow(title: "服务端地址", value: appState.serverURLString)
                    if let user = appState.currentUser {
                        infoRow(title: "当前登录账号", value: "\(user.displayName) (@\(user.username))")
                    }
                }
            }

            LaPlumaSectionCard(
                icon: PrtsGlyph.shieldCheck.assetName,
                title: "账号与安全",
                subtitle: "管理登录设备会话、PAT 令牌与密码",
                tint: .orange
            ) {
                VStack(spacing: 10) {
                    #if os(macOS)
                    Button {
                        appState.activeDesktopNav = .security
                    } label: {
                        HStack {
                            Label("打开会话与 PAT 令牌管理", systemImage: "person.badge.key.fill")
                                .font(.subheadline.weight(.semibold))
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.tertiary)
                        }
                        .padding(12)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 12))
                        .foregroundStyle(.primary)
                    }
                    .buttonStyle(.plain)
                    #else
                    NavigationLink(value: ConfigRoute.accountSecurity) {
                        HStack {
                            Label("打开会话与 PAT 令牌管理", systemImage: "person.badge.key.fill")
                                .font(.subheadline.weight(.semibold))
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.tertiary)
                        }
                        .padding(12)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 12))
                        .foregroundStyle(.primary)
                    }
                    .buttonStyle(.plain)
                    #endif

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
        async let appUpd = try? appState.client.fetchAppUpdate(force: false)
        async let autoUpd = try? appState.client.fetchAutoUpdateConfig()
        async let resSrc = try? appState.client.fetchResourceSource()
        let (c, n, v, u, a, r) = await (cfg, notif, ver, appUpd, autoUpd, resSrc)
        if let c { maaConfig = c }
        if let n {
            notifications = n
            isNotifDirty = false
        }
        if let v { versionInfo = v }
        if let u { appUpdateStatus = u }
        if let a {
            autoUpdate = a
            isAutoUpdateDirty = false
        }
        if let r {
            resourceSource = r
            resourceSourceType = r.type == "mirrorchyan" ? "mirrorchyan" : "git"
            if let interval = r.checkInterval, interval > 0 {
                mirrorCheckInterval = interval
            }
            githubMirrorMode = ["auto", "custom", "direct"].contains(r.githubMirrorMode) ? r.githubMirrorMode : "auto"
            githubMirrorURL = r.githubMirrorUrl ?? ""
            networkProxyURL = r.proxyUrl ?? ""
        }
    }

    private func saveResourceSource() async {
        let trimmed = mirrorCdkInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if resourceSourceType == "mirrorchyan" && trimmed.isEmpty && !resourceSource.hasCdk {
            appState.showToast("请先输入 Mirror酱 CDK", isError: true)
            return
        }
        let trimmedMirrorURL = githubMirrorURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if githubMirrorMode == "custom" && trimmedMirrorURL.isEmpty {
            appState.showToast("请填写 https:// 自定义加速前缀", isError: true)
            return
        }
        let trimmedProxyURL = networkProxyURL.trimmingCharacters(in: .whitespacesAndNewlines)
        isSavingResourceSource = true
        defer { isSavingResourceSource = false }
        do {
            let update = ResourceSourceUpdate(
                type: resourceSourceType,
                cdk: resourceSourceType == "mirrorchyan" ? trimmed : nil,
                checkInterval: resourceSourceType == "mirrorchyan" ? mirrorCheckInterval : nil,
                githubMirrorMode: githubMirrorMode,
                githubMirrorUrl: trimmedMirrorURL,
                proxyUrl: trimmedProxyURL
            )
            let saved = try await appState.client.saveResourceSource(update)
            resourceSource = saved
            resourceSourceType = saved.type == "mirrorchyan" ? "mirrorchyan" : "git"
            githubMirrorMode = ["auto", "custom", "direct"].contains(saved.githubMirrorMode) ? saved.githubMirrorMode : "auto"
            githubMirrorURL = saved.githubMirrorUrl ?? ""
            networkProxyURL = saved.proxyUrl ?? ""
            mirrorCdkInput = ""
            appState.showToast(saved.type == "mirrorchyan" ? "Mirror酱与网络加速已保存" : "资源源与网络加速已保存")
        } catch {
            appState.showToast("保存失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func discoverDevices() async {
        isDiscovering = true
        defer { isDiscovering = false }
        do {
            let res = try await appState.client.discoverDevices(adbPath: maaConfig.adb_path)
            discoveredDevices = res.allFound
            discoveryMessage = res.message.isEmpty ? "发现 \(res.allFound.count) 个候选设备" : res.message
        } catch {
            discoveryMessage = "扫描失败：\(error.localizedDescription)"
            appState.showToast("扫描设备失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func deviceStateLabel(_ state: String) -> String {
        switch state {
        case "device": return "已连接"
        case "candidate": return "可尝试连接"
        case "offline": return "离线"
        case "unauthorized": return "待授权"
        default: return "未知"
        }
    }

    private func unbindSklandAccount(_ account: SklandAccountSummary) async {
        do {
            let updated = try await appState.client.removeSklandAccount(accountId: account.id)
            appState.snapshot.skland = updated
            appState.showToast("已解绑森空岛账号：\(account.resolvedDisplayName)")
        } catch {
            appState.showToast("解绑失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func checkServerAppUpdate(force: Bool) async {
        isCheckingAppUpdate = true
        defer { isCheckingAppUpdate = false }
        do {
            let status = try await appState.client.fetchAppUpdate(force: force)
            appUpdateStatus = status
            if force {
                if status.hasUpdate, let latest = status.latestVersion {
                    appState.showToast("发现新版本 v\(latest)")
                } else if let err = status.checkError, !err.isEmpty {
                    appState.showToast(err, isError: true)
                } else {
                    appState.showToast("服务端当前已是最新版本 v\(status.currentVersion)")
                }
            }
        } catch {
            if force {
                appState.showToast("检查更新失败：\(error.localizedDescription)", isError: true)
            }
        }
    }

    private func runRemoteAppUpdate() async {
        guard !isRemoteUpdatingApp else { return }
        let oldVersion = appUpdateStatus?.currentVersion ?? ""
        isRemoteUpdatingApp = true
        appUpdateProgress = AppUpdateProgress(
            active: true,
            phase: "downloading",
            downloaded: 0,
            total: nil,
            percent: 4,
            message: "正在通知服务端下载更新…",
            mode: nil,
            error: nil
        )
        defer { isRemoteUpdatingApp = false }

        do {
            let res = try await appState.client.installAppUpdate()
            if let p = res.progress {
                appUpdateProgress = p
            }
        } catch {
            appUpdateProgress = nil
            appState.showToast("启动远程更新失败：\(error.localizedDescription)", isError: true)
            return
        }

        // Poll download/install progress until host starts restarting.
        var restarting = false
        for _ in 0..<240 {
            do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
            do {
                let p = try await appState.client.fetchAppUpdateProgress()
                appUpdateProgress = p
                if p.phase == "restarting" {
                    restarting = true
                    break
                }
                if p.phase == "error" {
                    appState.showToast(p.error ?? p.message ?? "远程更新失败", isError: true)
                    appUpdateProgress = nil
                    return
                }
                if !p.active && p.phase == "idle" {
                    appUpdateProgress = nil
                    if let msg = p.message, !msg.isEmpty {
                        appState.showToast(msg)
                    }
                    return
                }
            } catch {
                // Brief disconnect while Mac swaps .app and relaunches.
                restarting = true
                appUpdateProgress = AppUpdateProgress(
                    active: true,
                    phase: "restarting",
                    downloaded: nil,
                    total: nil,
                    percent: 100,
                    message: "服务端正在重启，等待重新连接…",
                    mode: "restarting",
                    error: nil
                )
                break
            }
        }

        guard restarting else {
            appUpdateProgress = nil
            appState.showToast("等待服务端更新超时", isError: true)
            return
        }

        // Wait for the updated Mac host to come back online.
        for _ in 0..<30 {
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            if let st = try? await appState.client.fetchAppUpdate(force: true),
               !st.currentVersion.isEmpty,
               st.currentVersion != oldVersion {
                appUpdateStatus = st
                appUpdateProgress = nil
                appState.showToast("服务端已更新并重启至 v\(st.currentVersion)")
                return
            }
        }
        appUpdateProgress = nil
        appState.showToast("服务端重启耗时较长，请稍后下拉刷新确认版本", isError: true)
    }

    private func runComponentUpdate(_ kind: PendingComponentUpdate) async {
        guard activeUpdateKind == nil else { return }
        activeUpdateKind = kind
        maaUpdateProgress = MaaUpdateProgress(
            active: true,
            kind: kind == .core ? "core" : "resources",
            phase: "starting",
            percent: 6,
            message: kind == .core ? "正在准备更新 MaaCore…" : "正在准备同步游戏资源…"
        )
        let pollTask = Task {
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(800)) } catch { break }
                if let p = try? await appState.client.fetchMaaUpdateProgress(), p.active {
                    maaUpdateProgress = p
                }
            }
        }
        defer {
            pollTask.cancel()
            activeUpdateKind = nil
            maaUpdateProgress = nil
            isCancelingMaaUpdate = false
        }
        do {
            let msg: String
            switch kind {
            case .resources:
                msg = try await appState.client.hotUpdateMaaResources()
            case .core:
                msg = try await appState.client.updateMaaCore()
            }
            appState.showToast(msg)
            if let v = try? await appState.client.fetchMaaVersion() {
                versionInfo = v
            }
        } catch {
            appState.showToast("更新失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func cancelActiveMaaUpdate() async {
        guard !isCancelingMaaUpdate else { return }
        isCancelingMaaUpdate = true
        defer { isCancelingMaaUpdate = false }
        do {
            let msg = try await appState.client.cancelMaaUpdate()
            appState.showToast(msg)
        } catch {
            appState.showToast("取消失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func saveAutoUpdate() async {
        isSavingAutoUpdate = true
        defer { isSavingAutoUpdate = false }
        do {
            let msg = try await appState.client.saveAutoUpdateConfig(autoUpdate)
            isAutoUpdateDirty = false
            appState.showToast(msg)
        } catch {
            appState.showToast("保存失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func parseHHmm(_ str: String) -> Date {
        let parts = str.split(separator: ":").compactMap { Int($0) }
        let hour = parts.count >= 2 ? max(0, min(23, parts[0])) : 4
        let minute = parts.count >= 2 ? max(0, min(59, parts[1])) : 0
        return calendar.date(bySettingHour: hour, minute: minute, second: 0, of: .now) ?? .now
    }

    private func formatHHmm(_ date: Date) -> String {
        let comps = calendar.dateComponents([.hour, .minute], from: date)
        let h = (comps.hour ?? 4).formatted(.number.precision(.integerLength(2...)).grouping(.never))
        let m = (comps.minute ?? 0).formatted(.number.precision(.integerLength(2...)).grouping(.never))
        return "\(h):\(m)"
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

    private func runOCRCompatTest() async {
        isTestingOCR = true
        ocrError = nil
        ocrReport = nil
        defer { isTestingOCR = false }
        do {
            let report = try await appState.client.testOCRCompatibility(
                gpuOcr: maaConfig.gpu_ocr ?? "",
                clientType: maaConfig.client_type
            )
            ocrReport = report
            appState.showToast(report.message, isError: !report.passed)
        } catch {
            ocrError = error.localizedDescription
            appState.showToast("OCR 兼容性测试失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func saveMaaConfig() async {
        isSaving = true
        defer { isSaving = false }
        do {
            var payload = maaConfig
            let explicitConfigs: Set<String> = ["WSA", "WSAOld", "ARPS"]
            if let cfg = payload.config, !explicitConfigs.contains(cfg) {
                payload.config = nil
            }
            try await appState.client.saveMaaConfig(payload)
            appState.showToast("MAA 连接配置已保存")
        } catch {
            appState.showToast("保存失败：\(error.localizedDescription)", isError: true)
        }
    }

    #if os(macOS)
    private var macDesktopServiceCard: some View {
        let lanIPs = cachedLANIPs
        return LaPlumaSectionCard(
            icon: "macbook",
            title: "macOS 桌面与本机服务",
            subtitle: backend.connectionMode == .local
                ? (backend.lanAccessEnabled ? "内嵌 Go 后端运行中 · 已开放局域网供 iOS/浏览器访问" : "内嵌 Go 后端运行中 · 仅监听本机 127.0.0.1")
                : "当前连接至远程服务器：\(appState.serverURLString)",
            tint: backend.state.isRunning || backend.connectionMode == .remote ? .green : .orange
        ) {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("运行模式")
                        .font(.system(size: 13, weight: .semibold))
                    Spacer()
                    Picker("运行模式", selection: Binding(
                        get: { backend.connectionMode },
                        set: { newMode in
                            guard newMode != backend.connectionMode else { return }
                            backend.connectionMode = newMode
                            Task {
                                if newMode == .local {
                                    isRestartingBackend = true
                                    defer { isRestartingBackend = false }
                                    if await backend.startIfNeeded() {
                                        await appState.switchServerURL(backend.localBaseURLString)
                                    }
                                } else {
                                    await backend.stopAsync()
                                    await appState.logout()
                                }
                            }
                        }
                    )) {
                        ForEach(MacConnectionMode.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .frame(width: 240)
                }

                Divider()

                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("登录 macOS 时自动启动")
                            .font(.system(size: 13, weight: .medium))
                        Text("通过系统登录项启动，保持定时任务与菜单栏常驻")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Toggle("登录 macOS 时自动启动", isOn: Binding(
                        get: { openAtLogin },
                        set: { enabled in
                            do {
                                try MacDesktopServices.setOpenAtLogin(enabled)
                                openAtLogin = MacDesktopServices.isOpenAtLoginEnabled
                                appState.showToast(openAtLogin ? "已开启登录时自动启动" : "已关闭开机自启")
                            } catch {
                                openAtLogin = MacDesktopServices.isOpenAtLoginEnabled
                                appState.showToast("设置开机自启失败：\(error.localizedDescription)", isError: true)
                            }
                        }
                    ))
                    .labelsHidden()
                    .toggleStyle(.switch)
                }

                if backend.connectionMode == .local {
                    HStack(alignment: .center, spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("允许局域网设备访问（iOS 客户端 / 浏览器）")
                                .font(.callout.weight(.medium))
                            Text(backend.lanAccessEnabled ? "监听 0.0.0.0:\(String(backend.localPort))，切换后会自动平滑重启内嵌服务" : "默认仅监听 127.0.0.1:\(String(backend.localPort))，更安全")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Toggle("允许局域网设备访问", isOn: Binding(
                            get: { backend.lanAccessEnabled },
                            set: { enabled in
                                backend.lanAccessEnabled = enabled
                                Task {
                                    isRestartingBackend = true
                                    defer { isRestartingBackend = false }
                                    if await backend.restart() {
                                        appState.showToast(enabled ? "已开启局域网访问（监听 0.0.0.0:\(String(backend.localPort))）" : "已切换为仅本机访问（127.0.0.1:\(String(backend.localPort))）")
                                    } else {
                                        appState.showToast("重启本机服务失败", isError: true)
                                    }
                                }
                            }
                        ))
                        .labelsHidden()
                        .toggleStyle(.switch)
                        .disabled(isRestartingBackend)
                    }

                    if backend.lanAccessEnabled, !lanIPs.isEmpty {
                        HStack(spacing: 8) {
                            Image(systemName: "wifi")
                                .foregroundStyle(Color.accentColor)
                            let urlStr = "http://\(lanIPs[0]):\(String(backend.localPort))"
                            Text("局域网地址：\(urlStr)")
                                .font(.system(size: 12, design: .monospaced))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Button("复制地址") {
                                PlatformClipboard.copy(urlStr)
                                appState.showToast("已复制局域网地址：\(urlStr)")
                            }
                            .controlSize(.small)
                        }
                        .padding(10)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }

                HStack(spacing: 8) {
                    Button {
                        MacDesktopServices.openDataDirectory()
                    } label: {
                        Label("数据目录", systemImage: "folder")
                            .font(.caption.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 26)
                    }
                    .buttonStyle(.glass)

                    Button {
                        MacDesktopServices.openLogsDirectory()
                    } label: {
                        Label("日志目录", systemImage: "doc.text")
                            .font(.caption.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 26)
                    }
                    .buttonStyle(.glass)

                    Button {
                        appState.showUpdateSheet = true
                    } label: {
                        Label(
                            appState.appUpdateStatus?.hasUpdate == true ? "安装更新" : "检查更新",
                            systemImage: "arrow.down.circle"
                        )
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 26)
                    }
                    .buttonStyle(.glass)

                    if isRestartingBackend {
                        ProgressView().controlSize(.small)
                    }
                }
            }
        }
    }

    // MARK: - macOS Single-Screen 3-Tab 2-Column ConfigManager (1:1 with Web ConfigManager.tsx)

    private func applyPendingConfigSection() {
        guard let target = appState.pendingConfigSection else { return }
        appState.pendingConfigSection = nil
        switch target {
        case "system": macTab = .system
        case "updates": macTab = .updates
        default: macTab = .connection
        }
    }

    private var macConfigWorkspace: some View {
        let g = LaPlumaMetrics.sectionGap
        return VStack(alignment: .leading, spacing: g) {
            LaPlumaSegmentedBar(
                options: MacConfigTab.allCases,
                selection: $macTab,
                label: { $0.rawValue },
                icon: { $0.icon }
            )

            GeometryReader { geo in
                switch macTab {
                case .connection:
                    let leftW = floor((geo.size.width - g) * 0.56)
                    let rightW = geo.size.width - g - leftW
                    HStack(alignment: .top, spacing: g) {
                        macConnectionPrimaryCard
                            .frame(width: leftW, height: geo.size.height)
                        ScrollView {
                            VStack(spacing: g) {
                                macEmulatorDiscoveryCard
                                macConfigDirectoryCard
                                macSklandCompactCard
                            }
                        }
                        .scrollIndicators(.never)
                        .frame(width: rightW, height: geo.size.height)
                    }
                case .updates:
                    let leftW = floor((geo.size.width - g) * 0.42)
                    let rightW = geo.size.width - g - leftW
                    HStack(alignment: .top, spacing: g) {
                        ScrollView {
                            macAutoUpdateCard
                        }
                        .scrollIndicators(.never)
                        .frame(width: leftW, height: geo.size.height)

                        ScrollView {
                            VStack(spacing: g) {
                                macComponentUpdatesCard
                                macResourceSourceCard
                            }
                        }
                        .scrollIndicators(.never)
                        .frame(width: rightW, height: geo.size.height)
                    }
                case .system:
                    let leftW = floor((geo.size.width - g) * 0.56)
                    let rightW = geo.size.width - g - leftW
                    HStack(alignment: .top, spacing: g) {
                        AccountSecurityView(embeddedInConfig: true)
                            .frame(width: leftW, height: geo.size.height)

                        ScrollView {
                            VStack(spacing: g) {
                                macDesktopInfoReadoutCard
                                macDesktopServiceCard
                                macAppearanceCard
                            }
                        }
                        .scrollIndicators(.never)
                        .frame(width: rightW, height: geo.size.height)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(g)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var macConnectionPrimaryCard: some View {
        LaPlumaSectionCard(
            icon: "cable.connector",
            title: "连接配置",
            subtitle: "ADB 路径、设备地址、触控模式与 OCR 推理后端",
            tint: .accentColor
        ) {
            HStack(spacing: 8) {
                Button("重置") {
                    Task { await loadAll() }
                }
                .font(.caption.weight(.semibold))
                .buttonStyle(.glass)

                Button {
                    hapticTrigger.toggle()
                    Task { await saveMaaConfig() }
                } label: {
                    Text(isSaving ? "保存中…" : "保存")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.glassProminent)
                .disabled(isSaving)
            }
        } bodyContent: {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    // Row 1: ADB Path | Device Address
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                        HStack(alignment: .bottom, spacing: 6) {
                            LaPlumaTextField(label: "ADB 路径", placeholder: "/opt/homebrew/bin/adb", text: $maaConfig.adb_path)
                            Button("选择") {
                                if let picked = MacDesktopServices.pickADBExecutable(initialPath: maaConfig.adb_path) {
                                    maaConfig.adb_path = picked
                                }
                            }
                            .font(.caption.weight(.semibold))
                            .buttonStyle(.glass)
                            .frame(height: 36)
                        }
                        LaPlumaTextField(label: "连接地址", placeholder: "127.0.0.1:16384", text: $maaConfig.address)

                        // Row 2: Client Type | Connection Preset
                        VStack(alignment: .leading, spacing: 5) {
                            Text("客户端类型").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            Picker("客户端类型", selection: Binding(
                                get: { maaConfig.client_type ?? "Official" },
                                set: { maaConfig.client_type = $0 }
                            )) {
                                ForEach(clientTypes, id: \.0) { val, title in Text(title).tag(val) }
                            }
                            .labelsHidden()
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            let curPreset = (maaConfig.config?.isEmpty == false) ? maaConfig.config! : "General"
                            let presetOptions: [(String, String)] = connectionPresets.contains(where: { $0.0 == curPreset })
                                ? connectionPresets
                                : [(curPreset, curPreset)] + connectionPresets
                            Text("连接预设").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            Picker("连接预设", selection: Binding(
                                get: { curPreset },
                                set: { maaConfig.config = $0 }
                            )) {
                                ForEach(presetOptions, id: \.0) { val, title in Text(title).tag(val) }
                            }
                            .labelsHidden()
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }

                        // Row 3: Touch Mode | OCR Backend
                        VStack(alignment: .leading, spacing: 5) {
                            let rawTouch = maaConfig.touch_mode ?? ""
                            let curTouch = touchModes.first(where: { $0.0.caseInsensitiveCompare(rawTouch) == .orderedSame })?.0 ?? rawTouch
                            let touchOptions: [(String, String)] = touchModes.contains(where: { $0.0 == curTouch })
                                ? touchModes
                                : [(curTouch, curTouch)] + touchModes
                            Text("触控模式").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            Picker("触控模式", selection: Binding(
                                get: { curTouch },
                                set: { maaConfig.touch_mode = $0.isEmpty ? nil : $0 }
                            )) {
                                ForEach(touchOptions, id: \.0) { val, title in Text(title).tag(val) }
                            }
                            .labelsHidden()
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            Text("OCR 推理后端").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            Picker("OCR 推理后端", selection: Binding(
                                get: { maaConfig.gpu_ocr ?? "" },
                                set: { maaConfig.gpu_ocr = $0 }
                            )) {
                                ForEach(gpuOcrOptions, id: \.0) { val, title in Text(title).tag(val) }
                            }
                            .labelsHidden()
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }

                    Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)

                    VStack(spacing: 10) {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("OCR 兼容性测试")
                                    .font(.system(size: 13, weight: .semibold))
                                Text("孤立子进程离线验证当前推理后端（需 MaaCore v6.24+）")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button {
                                Task { await runOCRCompatTest() }
                            } label: {
                                if isTestingOCR {
                                    ProgressView().controlSize(.small)
                                } else {
                                    Label("测试 OCR", systemImage: "cpu")
                                }
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .disabled(isTestingOCR || !appState.serviceOnline)
                        }

                        if let err = ocrError {
                            Text(err)
                                .font(.caption)
                                .foregroundStyle(.red)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        } else if let rep = ocrReport {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(rep.message)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(rep.passed ? .green : .orange)
                                    Spacer()
                                    Button("复制诊断") {
                                        PlatformClipboard.copy(rep.diagnosticText)
                                        appState.showToast("已复制 OCR 诊断信息")
                                    }
                                    .buttonStyle(.borderless)
                                    .font(.caption)
                                }
                                if let w = rep.wordOcr?.activeBackend {
                                    Text("文字模型：\(w)\(rep.wordOcr?.fellBackToCpu == true ? "（回退 CPU）" : "") · 耗时 \(rep.durationMs)ms")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .padding(10)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }

                        LaPlumaToggleRow(
                            title: "自动重连",
                            subtitle: "ADB 断线后自动尝试重连模拟器",
                            isOn: Binding(get: { maaConfig.auto_reconnect ?? true }, set: { maaConfig.auto_reconnect = $0 })
                        )
                        LaPlumaToggleRow(
                            title: "部署干员时自动暂停",
                            subtitle: "高难关卡作业建议开启以提升部署精度",
                            isOn: Binding(get: { maaConfig.deployment_with_pause == true }, set: { maaConfig.deployment_with_pause = $0 })
                        )
                        LaPlumaToggleRow(
                            title: "启用 AdbLite 控制器",
                            subtitle: "适用于部分兼容旧版 ADB 协议的模拟器环境",
                            isOn: Binding(get: { maaConfig.adb_lite_enabled == true }, set: { maaConfig.adb_lite_enabled = $0 })
                        )
                    }
                }
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macEmulatorDiscoveryCard: some View {
        LaPlumaSectionCard(
            icon: "antenna.radiowaves.left.and.right",
            title: "模拟器连接",
            subtitle: "自动发现设备或测试连接",
            tint: .blue
        ) {
            HStack(spacing: 6) {
                Button {
                    Task { await discoverDevices() }
                } label: {
                    HStack(spacing: 4) {
                        if isDiscovering { ProgressView().controlSize(.mini) }
                        Text("查找模拟器").font(.caption.weight(.semibold))
                    }
                }
                .buttonStyle(.glass)
                .disabled(isDiscovering)

                Button {
                    Task { await testConnection() }
                } label: {
                    HStack(spacing: 4) {
                        if isTesting { ProgressView().controlSize(.mini) }
                        Text("测试连接").font(.caption.weight(.semibold))
                    }
                }
                .buttonStyle(.glassProminent)
                .disabled(isTesting)
            }
        } bodyContent: {
            VStack(alignment: .leading, spacing: 8) {
                if let msg = testStatusMessage {
                    HStack(spacing: 6) {
                        Image(systemName: testStatusSuccess ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                            .foregroundStyle(testStatusSuccess ? .green : .orange)
                        Text(msg).font(.caption)
                    }
                    .padding(9)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background((testStatusSuccess ? Color.green : Color.orange).opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                if let msg = discoveryMessage {
                    Text(msg).font(.caption).foregroundStyle(.secondary)
                }

                if discoveredDevices.isEmpty {
                    Text("点击右上角「查找模拟器」自动扫描 MuMu / PlayCover / ADB 设备")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(discoveredDevices) { dev in
                        Button {
                            maaConfig.address = dev.address
                            if let adb = dev.adbPath, !adb.isEmpty { maaConfig.adb_path = adb }
                            appState.showToast("已填入设备地址：\(dev.address)")
                        } label: {
                            HStack(spacing: 8) {
                                Circle()
                                    .fill(dev.state == "device" ? Color.green : Color.orange)
                                    .frame(width: 7, height: 7)
                                Text(dev.address)
                                    .font(.caption.monospaced().bold())
                                    .foregroundStyle(.primary)
                                Spacer()
                                Text(deviceStateLabel(dev.state))
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(dev.state == "device" ? .green : .secondary)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private var macConfigDirectoryCard: some View {
        LaPlumaSectionCard(
            icon: "folder.fill",
            title: "配置与数据目录",
            subtitle: "本机配置、掉落统计与日志存储路径",
            tint: .secondary
        ) {
            Button("打开目录", action: MacDesktopServices.openDataDirectory)
                .font(.caption.weight(.semibold))
                .buttonStyle(.glass)
        } bodyContent: {
            Text(MacDesktopServices.dataDirectoryURL.path)
                .font(.caption.monospaced())
                .foregroundStyle(.secondary)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(9)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
    }

    private var macSklandCompactCard: some View {
        LaPlumaSectionCard(
            icon: PrtsGlyph.users.assetName,
            title: "森空岛账号",
            subtitle: appState.snapshot.skland.configured
                ? "\(appState.snapshot.skland.nickname ?? "博士") · UID \(appState.snapshot.skland.uid ?? "-")"
                : "未绑定森空岛账号",
            tint: appState.snapshot.skland.configured ? .green : .accentColor
        ) {
            HStack(spacing: 6) {
                if appState.snapshot.skland.configured {
                    Button("同步") { Task { await appState.syncSkland() } }
                        .font(.caption.weight(.semibold))
                        .buttonStyle(.glass)
                        .disabled(appState.isSyncingSkland)
                }
                Button(appState.snapshot.skland.configured ? "管理" : "绑定") {
                    appState.showSklandBindSheet = true
                }
                .font(.caption.weight(.semibold))
                .buttonStyle(.glassProminent)
            }
        } bodyContent: {
            if let accounts = appState.snapshot.skland.accounts, !accounts.isEmpty {
                VStack(spacing: 6) {
                    ForEach(accounts) { acc in
                        let isActive = acc.active == true || acc.id == appState.snapshot.skland.activeAccountId
                        HStack(spacing: 8) {
                            Image(systemName: isActive ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(isActive ? .green : .secondary)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(acc.resolvedDisplayName).font(.caption.bold())
                                Text([acc.channel, acc.uid.map { "UID \($0)" }].compactMap { $0 }.joined(separator: " · "))
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            if !isActive {
                                Button("切换") { Task { await appState.switchSklandAccount(accountId: acc.id) } }
                                    .font(.caption2.weight(.semibold))
                                    .buttonStyle(.glass)
                            }
                            Button("解绑", systemImage: "trash") { pendingUnbindAccount = acc }
                                .labelStyle(.iconOnly)
                                .font(.caption)
                                .foregroundStyle(.red)
                                .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    }
                }
            } else {
                Text("绑定森空岛后可自动同步实时理智、日常/周常进度、干员练度与仓库库存。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var macAutoUpdateCard: some View {
        LaPlumaSectionCard(
            icon: "clock.arrow.circlepath",
            title: "自动更新",
            subtitle: autoUpdate.enabled ? "每天 \(autoUpdate.time) 自动检查更新" : "已关闭定时自动更新",
            tint: .green
        ) {
            Toggle("启用自动更新", isOn: Binding(
                get: { autoUpdate.enabled },
                set: { autoUpdate.enabled = $0; isAutoUpdateDirty = true }
            ))
            .labelsHidden()
            .tint(Color.accentColor)
        } bodyContent: {
            VStack(spacing: 12) {
                HStack {
                    Text("每日更新时间").font(.subheadline.weight(.medium))
                    Spacer()
                    DatePicker(
                        "每日更新时间",
                        selection: Binding(
                            get: { parseHHmm(autoUpdate.time) },
                            set: { autoUpdate.time = formatHHmm($0); isAutoUpdateDirty = true }
                        ),
                        displayedComponents: .hourAndMinute
                    )
                    .labelsHidden()
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                LaPlumaToggleRow(
                    title: "自动更新 MaaCore 与资源",
                    isOn: Binding(get: { autoUpdate.updateCore }, set: { autoUpdate.updateCore = $0; isAutoUpdateDirty = true })
                )
                LaPlumaToggleRow(
                    title: "自动同步游戏资源",
                    isOn: Binding(get: { autoUpdate.updateResources }, set: { autoUpdate.updateResources = $0; isAutoUpdateDirty = true })
                )

                Button {
                    hapticTrigger.toggle()
                    Task { await saveAutoUpdate() }
                } label: {
                    HStack(spacing: 6) {
                        if isSavingAutoUpdate { ProgressView().tint(.white).controlSize(.mini) }
                        Text(isSavingAutoUpdate ? "保存中…" : (isAutoUpdateDirty ? "保存自动更新" : "已同步自动更新"))
                            .font(.subheadline.weight(.semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(isSavingAutoUpdate || !isAutoUpdateDirty)
            }
        }
    }

    private var macComponentUpdatesCard: some View {
        let isBeta = versionInfo?.core?.contains("beta") == true || versionInfo?.core?.contains("alpha") == true
        let resStatus = versionInfo?.resource?.status
        let badgeText = resStatus == "current" ? "最新" : (resStatus == "stale" ? "需要同步" : "未知")
        let badgeTint: Color = resStatus == "current" ? .green : (resStatus == "stale" ? .orange : .secondary)

        return LaPlumaSectionCard(
            icon: PrtsGlyph.packageBox.assetName,
            title: "组件更新",
            subtitle: "管理 La Pluma 应用版本、MaaCore 渠道与游戏资源包",
            tint: .blue
        ) {
            LaPlumaBadge(text: badgeText, dotColor: badgeTint, tint: badgeTint)
        } bodyContent: {
            VStack(alignment: .leading, spacing: 14) {
                // La Pluma App Update Row
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("La Pluma \(Self.appVersionLabel)")
                            .font(.subheadline.bold())
                        Text(appUpdateStatus?.hasUpdate == true ? "发现新版本 v\(appUpdateStatus?.latestVersion ?? "")" : "当前已是最新版本")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button(appUpdateStatus?.hasUpdate == true ? "安装更新…" : "检查更新") {
                        appState.showUpdateSheet = true
                    }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.glass)
                }
                .padding(10)
                .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 11, style: .continuous))

                // MaaCore Version Tiles
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    versionTile(label: "MaaCore", value: versionInfo?.core ?? "-")
                    versionTile(label: "版本渠道", value: versionInfo?.core != nil ? (isBeta ? "测试版 (Beta)" : "正式版 (Stable)") : "-")
                    versionTile(label: "资源状态", value: versionInfo?.resource?.status ?? "-")
                    versionTile(label: "资源更新日", value: versionInfo?.resource?.lastUpdated ?? "-")
                }

                if activeUpdateKind != nil, let prog = maaUpdateProgress {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(prog.message?.isEmpty == false ? (prog.message ?? "") : "正在更新 MAA 组件…")
                                .font(.caption.weight(.medium))
                            Spacer()
                            if let pct = prog.percent, pct > 0 {
                                Text("\(min(100, pct))%").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                            }
                            Button(isCancelingMaaUpdate ? "取消中…" : "取消") {
                                Task { await cancelActiveMaaUpdate() }
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(isCancelingMaaUpdate)
                        }
                        ProgressView(value: Double(max(6, min(100, prog.percent ?? 12))), total: 100)
                            .tint(Color.accentColor)
                    }
                    .padding(10)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                HStack(spacing: 8) {
                    Button {
                        pendingUpdateAction = .core
                    } label: {
                        Text(activeUpdateKind == .core ? "更新中…" : "更新 MaaCore")
                            .font(.caption.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                    }
                    .buttonStyle(.glass)
                    .disabled(activeUpdateKind != nil || isSwitchingCoreChannel)

                    Button {
                        Task { await toggleCoreChannel(toBeta: !isBeta) }
                    } label: {
                        HStack(spacing: 4) {
                            if isSwitchingCoreChannel { ProgressView().controlSize(.mini) }
                            Text(isBeta ? "切换正式版" : "切换测试版")
                                .font(.caption.weight(.semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                    }
                    .buttonStyle(.glass)
                    .disabled(activeUpdateKind != nil || isSwitchingCoreChannel)
                }

                Button {
                    pendingUpdateAction = .resources
                } label: {
                    Text(activeUpdateKind == .resources ? "同步中…" : "仅同步游戏资源")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(activeUpdateKind != nil)
            }
        }
    }

    private func toggleCoreChannel(toBeta: Bool) async {
        isSwitchingCoreChannel = true
        defer { isSwitchingCoreChannel = false }
        do {
            let msg = try await appState.client.updateMaaCore(version: toBeta ? "beta" : "stable")
            appState.showToast(msg.isEmpty ? (toBeta ? "已切换 MaaCore 测试版" : "已切换 MaaCore 正式版") : msg)
            if let v = try? await appState.client.fetchMaaVersion() { versionInfo = v }
        } catch {
            appState.showToast("切换渠道失败：\(error.localizedDescription)", isError: true)
        }
    }

    private var macResourceSourceCard: some View {
        LaPlumaSectionCard(
            icon: "bolt.horizontal.circle.fill",
            title: "资源更新源",
            subtitle: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk
                ? "已启用 Mirror酱 CDK 高速热更新"
                : "配置 Mirror酱 CDK 可大幅提升国内资源同步速度",
            tint: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk ? .green : .accentColor
        ) {
            LaPlumaBadge(
                text: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk ? "Mirror酱" : "Git 默认",
                dotColor: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk ? .green : .secondary,
                tint: resourceSource.type == "mirrorchyan" && resourceSource.hasCdk ? .green : .secondary
            )
        } bodyContent: {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("下载来源").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Picker("更新源", selection: $resourceSourceType) {
                            Text("Git 官方").tag("git")
                            Text("Mirror酱 CDK").tag("mirrorchyan")
                        }
                        .labelsHidden()
                        .pickerStyle(.segmented)
                    }

                    if resourceSourceType == "mirrorchyan" {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("检查间隔").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            HStack {
                                Text("\(mirrorCheckInterval) 秒").font(.caption.bold()).monospacedDigit()
                                Spacer()
                                Stepper("", value: $mirrorCheckInterval, in: 60...86400, step: 60).labelsHidden()
                            }
                            .padding(.horizontal, 8)
                            .frame(height: 28)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                    }
                }

                if resourceSourceType == "mirrorchyan" {
                    LaPlumaTextField(
                        label: "Mirror酱 CDK",
                        placeholder: resourceSource.hasCdk ? "已配置（\(resourceSource.cdkMasked ?? "已隐藏")），留空保持不变" : "粘贴 Mirror酱 CDK",
                        text: $mirrorCdkInput,
                        isSecure: true
                    )
                }

                Divider()

                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("GitHub 加速策略").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Picker("GitHub 加速策略", selection: $githubMirrorMode) {
                            Text("自动镜像").tag("auto")
                            Text("自定义镜像").tag("custom")
                            Text("仅直连").tag("direct")
                        }
                        .labelsHidden()
                        .pickerStyle(.segmented)
                    }

                    LaPlumaTextField(
                        label: "网络代理（可选）",
                        placeholder: "http://127.0.0.1:7890",
                        text: $networkProxyURL
                    )
                }

                if githubMirrorMode == "custom" {
                    LaPlumaTextField(
                        label: "自定义加速前缀",
                        placeholder: "https://ghfast.top/",
                        text: $githubMirrorURL
                    )
                }

                Button {
                    hapticTrigger.toggle()
                    Task { await saveResourceSource() }
                } label: {
                    Text(isSavingResourceSource ? "保存中…" : "保存资源更新源")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(isSavingResourceSource)
            }
        }
    }

    private var macDesktopInfoReadoutCard: some View {
        LaPlumaCard(cornerRadius: LaPlumaMetrics.cardCornerRadius, padding: 12) {
            HStack(spacing: 10) {
                versionTile(label: "版本", value: Self.appVersionLabel)
                versionTile(label: "平台", value: "macOS arm64")
                versionTile(label: "数据目录", value: MacDesktopServices.dataDirectoryURL.lastPathComponent)
            }
        }
    }

    private var macAppearanceCard: some View {
        LaPlumaSectionCard(
            icon: "paintbrush.fill",
            title: "客户端与外观",
            subtitle: "浅色 / 深色主题实时生效",
            tint: .accentColor
        ) {
            EmptyView()
        } bodyContent: {
            Picker("外观模式", selection: Bindable(appState).themePreference) {
                ForEach(AppThemePreference.allCases) { pref in Text(pref.label).tag(pref) }
            }
            .pickerStyle(.segmented)
        }
    }
    #endif
}
