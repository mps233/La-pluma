import LaPlumaCore
import SwiftUI

struct AccountSecurityView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    var embeddedInConfig: Bool = false
    @State private var showLogoutConfirm = false

    private enum SecurityTab: String, Identifiable {
        case profile = "资料与密码"
        case sessions = "会话与审计"
        case tokens = "API 密钥"
        case members = "成员管理"
        var id: String { rawValue }
    }

    private enum PATExpiryOption: Int, CaseIterable, Identifiable {
        case days30 = 30
        case days90 = 90
        case days365 = 365
        case never = 0
        var id: Int { rawValue }
        var label: String {
            switch self {
            case .days30: return "30 天"
            case .days90: return "90 天"
            case .days365: return "365 天"
            case .never: return "永不过期"
            }
        }
    }

    @State private var activeTab: SecurityTab = .profile
    @State private var isLoading = false

    // Profile & password
    @State private var displayName = ""
    @State private var username = ""
    @State private var isSavingProfile = false
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""

    // Sessions & audit
    @State private var sessions: [AuthSessionInfo] = []
    @State private var auditEvents: [AuthAuditEvent] = []

    // PATs
    @State private var tokens: [AuthPATInfo] = []
    @State private var newTokenName = ""
    @State private var newTokenExpiry: PATExpiryOption = .days90
    @State private var issuedToken: String?

    // Admin members
    @State private var members: [AuthUser] = []
    @State private var showCreateMemberSheet = false
    @State private var newMemberUsername = ""
    @State private var newMemberDisplayName = ""
    @State private var newMemberPassword = ""
    @State private var newMemberRole = "member"
    @State private var isCreatingMember = false
    @State private var resetPasswordTarget: AuthUser?
    @State private var resetPasswordValue = ""
    @State private var deleteMemberTarget: AuthUser?

    private var availableTabs: [SecurityTab] {
        var list: [SecurityTab] = [.profile, .sessions, .tokens]
        if appState.currentUser?.isAdmin == true {
            list.append(.members)
        }
        return list
    }

    var body: some View {
        Group {
            if embeddedInConfig {
                LaPlumaSectionCard(
                    icon: PrtsGlyph.shieldCheck.assetName,
                    title: "账号与安全",
                    subtitle: "管理个人资料、登录会话、API 密钥与成员权限",
                    tint: .orange
                ) {
                    Button {
                        Task { await loadAll() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.glass)
                    .help("刷新账号与安全数据")
                } bodyContent: {
                    VStack(spacing: 12) {
                        identityHeaderBar

                        LaPlumaSegmentedBar(
                            options: availableTabs,
                            selection: $activeTab,
                            label: { $0.rawValue }
                        )

                        ScrollView {
                            VStack(spacing: 12) {
                                securityTabBody
                            }
                            .environment(\.laPlumaSurfaceStyle, .sheet)
                        }
                        .scrollIndicators(.never)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .frame(maxHeight: .infinity, alignment: .top)
            } else {
                ScrollView {
                    VStack(spacing: LaPlumaMetrics.sectionGap) {
                        LaPlumaSegmentedBar(
                            options: availableTabs,
                            selection: $activeTab,
                            label: { $0.rawValue }
                        )

                        securityTabBody
                    }
                    .laPlumaDesktopReadable()
                }
                .scrollEdgeEffectStyle(.soft, for: .all)
                .background { LaPlumaBackdrop() }
                .refreshable { await loadAll() }
                .navigationTitle("账号与安全")
                .laPlumaInlineNavigationTitle()
            }
        }
        .task {
            syncProfileFieldsFromState()
            await loadAll()
        }
        .sheet(isPresented: $showCreateMemberSheet) {
            createMemberSheet
                #if os(macOS)
                .frame(minWidth: 420, idealWidth: 440, minHeight: 340, idealHeight: 380)
                #endif
                .scrollIndicators(.never)
        }
        .sheet(item: $resetPasswordTarget) { user in
            resetPasswordSheet(for: user)
                #if os(macOS)
                .frame(minWidth: 380, idealWidth: 400, minHeight: 210, idealHeight: 240)
                #else
                .presentationDetents([.medium])
                #endif
                .scrollIndicators(.never)
        }
        .alert("删除成员账号", item: $deleteMemberTarget) { target in
            Button("删除", role: .destructive) {
                Task { await deleteMember(target) }
            }
            Button("取消", role: .cancel) {}
        } message: { target in
            Text("确认永久删除成员「\(target.displayName) (@\(target.username))」？其所有会话和密钥将立即失效。")
        }
        .alert("确认退出登录？", isPresented: $showLogoutConfirm) {
            Button("取消", role: .cancel) {}
            Button("退出登录", role: .destructive) {
                Task { await appState.logout() }
            }
        } message: {
            Text("退出后需要重新登录或切换服务器连接。")
        }
    }

    @ViewBuilder
    private var securityTabBody: some View {
        switch activeTab {
        case .profile:
            #if os(macOS)
            HStack(alignment: .top, spacing: LaPlumaMetrics.sectionGap) {
                profileSection
                    .frame(minWidth: 0, maxWidth: .infinity)
                passwordSection
                    .frame(minWidth: 0, maxWidth: .infinity)
            }
            #else
            profileSection
            passwordSection
            #endif
        case .sessions:
            sessionsSection
            auditSection
        case .tokens:
            tokensSection
        case .members:
            membersSection
        }
    }

    private var identityHeaderBar: some View {
        let sklandCount = appState.snapshot.skland.accounts?.count ?? (appState.snapshot.skland.configured ? 1 : 0)
        return HStack(spacing: 10) {
            Image(systemName: appState.currentUser?.isAdmin == true ? "crown.fill" : "person.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(appState.currentUser?.isAdmin == true ? .orange : Color.accentColor)
                .frame(width: 28, height: 28)
                .background((appState.currentUser?.isAdmin == true ? Color.orange : Color.accentColor).opacity(0.14), in: Circle())

            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text(appState.currentUser?.displayName ?? "当前账号")
                        .font(.subheadline.bold())
                    if let uname = appState.currentUser?.username {
                        Text("@\(uname)")
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                    }
                }
                Text("已绑定 \(sklandCount) 个森空岛账号")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            Spacer(minLength: 4)

            Button("森空岛 (\(sklandCount))") {
                appState.showSklandBindSheet = true
            }
            .font(.caption.weight(.semibold))
            .buttonStyle(.glass)

            Button("退出登录") {
                showLogoutConfirm = true
            }
            .font(.caption.weight(.semibold))
            .foregroundStyle(.red)
            .buttonStyle(.glass)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    // MARK: - 1. Profile & Password

    private var profileSection: some View {
        LaPlumaSectionCard(
            icon: "person.text.rectangle",
            title: "个人资料",
            subtitle: "昵称与账号",
            tint: .accentColor
        ) {
            if let role = appState.currentUser?.role {
                LaPlumaBadge(text: role == "admin" ? "管理员" : "成员", tint: role == "admin" ? .orange : .accentColor)
            }
        } bodyContent: {
            VStack(spacing: 12) {
                LaPlumaTextField(label: "显示名称", placeholder: "输入显示昵称", text: $displayName)
                LaPlumaTextField(label: "用户名", placeholder: "输入登录用户名", text: $username)

                Button {
                    Task { await saveProfile() }
                } label: {
                    HStack(spacing: 6) {
                        if isSavingProfile { ProgressView().tint(.white).scaleEffect(0.75) }
                        Text(isSavingProfile ? "保存中…" : "保存个人资料")
                            .font(.system(size: 13.5, weight: .semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(
                    isSavingProfile ||
                    displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                )
            }
        }
    }

    private var passwordSection: some View {
        LaPlumaSectionCard(
            icon: "lock.rotation",
            title: "修改登录密码",
            subtitle: "改密后将注销其他设备",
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

    // MARK: - 2. Sessions & Audit Log

    private var sessionsSection: some View {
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
    }

    private var auditSection: some View {
        LaPlumaSectionCard(
            icon: "list.bullet.clipboard",
            title: "安全审计日志",
            subtitle: "最近 30 条登录、密钥与权限变更记录",
            tint: .blue
        ) {
            LaPlumaBadge(text: "\(auditEvents.count) 条", tint: .blue)
        } bodyContent: {
            if auditEvents.isEmpty {
                Text("暂无审计记录").font(.caption).foregroundStyle(.secondary)
            } else {
                VStack(spacing: 8) {
                    ForEach(auditEvents) { evt in
                        HStack(alignment: .top, spacing: 10) {
                            Circle()
                                .fill(evt.success ? Color.green : Color.red)
                                .frame(width: 7, height: 7)
                                .padding(.top, 5)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack {
                                    Text(auditActionLabel(evt.action))
                                        .font(.system(size: 13, weight: .semibold))
                                    Spacer()
                                    Text(formatSessionTime(evt.timestamp))
                                        .font(.caption2.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                                let meta = [
                                    evt.username,
                                    evt.device,
                                    evt.remoteAddr,
                                ].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                                if !meta.isEmpty {
                                    Text(meta)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                if let detail = evt.detail, !detail.isEmpty {
                                    Text(detail)
                                        .font(.caption2)
                                        .foregroundStyle(evt.success ? Color.secondary : Color.red)
                                        .lineLimit(2)
                                }
                            }
                        }
                        .padding(10)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }
                }
            }
        }
    }

    // MARK: - 3. PAT Tokens

    private var tokensSection: some View {
        LaPlumaSectionCard(
            icon: "key.fill",
            title: "个人访问令牌 (PAT)",
            subtitle: "用于自动化脚本与免 Cookie 快速登录",
            tint: .orange
        ) {
            LaPlumaBadge(text: "\(tokens.count) 个", tint: .orange)
        } bodyContent: {
            VStack(spacing: 12) {
                #if os(macOS)
                Text("请求头用法：Authorization: Bearer <密钥>")
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 8, style: .continuous))

                HStack(alignment: .bottom, spacing: 8) {
                    LaPlumaTextField(label: "新令牌名称", placeholder: "如 iPhone 快捷登录", text: $newTokenName)
                    VStack(alignment: .leading, spacing: 5) {
                        Text("有效期").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Picker("有效期", selection: $newTokenExpiry) {
                            ForEach(PATExpiryOption.allCases) { opt in Text(opt.label).tag(opt) }
                        }
                        .labelsHidden()
                        .frame(width: 112, height: 34)
                    }
                    Button {
                        Task { await createToken() }
                    } label: {
                        Text("签发")
                            .font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 14)
                            .frame(height: 32)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(newTokenName.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                #else
                LaPlumaTextField(label: "新令牌名称", placeholder: "如 iPhone 快捷登录", text: $newTokenName)

                VStack(alignment: .leading, spacing: 6) {
                    Text("有效期")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    Picker("有效期", selection: $newTokenExpiry) {
                        ForEach(PATExpiryOption.allCases) { opt in
                            Text(opt.label).tag(opt)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                Button {
                    Task { await createToken() }
                } label: {
                    Text("签发访问令牌")
                        .font(.system(size: 13.5, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(newTokenName.trimmingCharacters(in: .whitespaces).isEmpty)
                #endif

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
                                PlatformClipboard.copy(issuedToken)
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
                            Text("\(tok.prefix ?? "lp_***") · 创建 \(formatSessionTime(tok.createdAt))\(tok.expiresAt != nil ? " · 到期 \(formatSessionTime(tok.expiresAt))" : " · 永不过期")")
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
    }

    // MARK: - 4. Admin Member Management

    private var membersSection: some View {
        LaPlumaSectionCard(
            icon: "person.2.fill",
            title: "成员账号管理",
            subtitle: "仅管理员可见：创建、禁用、调整角色或重置密码",
            tint: .green
        ) {
            Button {
                showCreateMemberSheet = true
            } label: {
                Label("新增成员", systemImage: "person.badge.plus")
                    .font(.system(size: 11.5, weight: .semibold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(Color.accentColor.opacity(0.16), in: Capsule())
                    .foregroundStyle(Color.accentColor)
            }
            .buttonStyle(.plain)
        } bodyContent: {
            if members.isEmpty {
                Text("暂无成员记录").font(.caption).foregroundStyle(.secondary)
            } else {
                VStack(spacing: 10) {
                    ForEach(members) { member in
                        let isSelf = member.id == appState.currentUser?.id
                        let isDisabled = member.disabled == true
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Text(member.displayName)
                                        .font(.system(size: 14, weight: .semibold))
                                    LaPlumaBadge(
                                        text: member.isAdmin ? "管理员" : "成员",
                                        tint: member.isAdmin ? .orange : .accentColor
                                    )
                                    if isDisabled {
                                        LaPlumaBadge(text: "已禁用", tint: .red)
                                    }
                                    if isSelf {
                                        LaPlumaBadge(text: "本人", tint: .green)
                                    }
                                }
                                Text("@\(member.username)\(member.lastLoginAt != nil ? " · 最近登录 \(formatSessionTime(member.lastLoginAt))" : "")")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            if !isSelf {
                                Menu {
                                    Button {
                                        Task {
                                            await updateMember(member, role: member.isAdmin ? "member" : "admin")
                                        }
                                    } label: {
                                        Label(member.isAdmin ? "降为普通成员" : "设为管理员", systemImage: "crown")
                                    }
                                    Button {
                                        Task {
                                            await updateMember(member, disabled: !isDisabled)
                                        }
                                    } label: {
                                        Label(isDisabled ? "启用账号" : "禁用账号", systemImage: isDisabled ? "checkmark.circle" : "nosign")
                                    }
                                    Button {
                                        resetPasswordValue = ""
                                        resetPasswordTarget = member
                                    } label: {
                                        Label("重置密码", systemImage: "key.radiowaves.forward")
                                    }
                                    Divider()
                                    Button(role: .destructive) {
                                        deleteMemberTarget = member
                                    } label: {
                                        Label("删除成员", systemImage: "trash")
                                    }
                                } label: {
                                    Image(systemName: "ellipsis.circle")
                                        .font(.title3)
                                        .foregroundStyle(.secondary)
                                        #if os(iOS)
                                        .frame(minWidth: 44, minHeight: 44)
                                        #else
                                        .padding(4)
                                        #endif
                                }
                                .accessibilityLabel("成员操作")
                            }
                        }
                        .padding(11)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                }
            }
        }
    }

    private var createMemberSheet: some View {
        NavigationStack {
            Form {
                Section("成员信息") {
                    TextField("用户名（登录名）", text: $newMemberUsername)
                        .laPlumaAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("显示名称", text: $newMemberDisplayName)
                    SecureField("初始密码（至少 6 位）", text: $newMemberPassword)
                    Picker("角色权限", selection: $newMemberRole) {
                        Text("普通成员").tag("member")
                        Text("管理员").tag("admin")
                    }
                }
            }
            .navigationTitle("新增成员")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { showCreateMemberSheet = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isCreatingMember ? "创建中…" : "创建") {
                        Task { await createMember() }
                    }
                    .disabled(
                        isCreatingMember ||
                        newMemberUsername.trimmingCharacters(in: .whitespaces).isEmpty ||
                        newMemberPassword.count < 6
                    )
                }
            }
        }
    }

    private func resetPasswordSheet(for user: AuthUser) -> some View {
        NavigationStack {
            Form {
                Section("为「\(user.displayName) (@\(user.username))」设置新密码") {
                    SecureField("输入新密码（至少 6 位）", text: $resetPasswordValue)
                }
            }
            .navigationTitle("重置成员密码")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { resetPasswordTarget = nil }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("确认重置") {
                        let pw = resetPasswordValue
                        resetPasswordTarget = nil
                        Task { await updateMember(user, password: pw) }
                    }
                    .disabled(resetPasswordValue.count < 6)
                }
            }
        }
    }

    // MARK: - Helpers & Actions

    private func syncProfileFieldsFromState() {
        if let u = appState.currentUser {
            if displayName.isEmpty { displayName = u.displayName }
            if username.isEmpty { username = u.username }
        }
    }

    private func auditActionLabel(_ action: String) -> String {
        switch action {
        case "setup": return "初始化管理员"
        case "login": return "账号登录"
        case "logout": return "退出登录"
        case "profile_update": return "更新个人资料"
        case "password_change": return "修改登录密码"
        case "password_reset": return "重置成员密码"
        case "session_revoke": return "注销设备会话"
        case "token_create": return "创建 API 密钥"
        case "token_revoke": return "吊销 API 密钥"
        case "user_create": return "创建成员账号"
        case "user_update": return "更新成员权限/状态"
        case "user_delete": return "删除成员账号"
        default: return action.isEmpty ? "安全事件" : action
        }
    }

    private func formatSessionTime(_ raw: String?) -> String {
        guard let raw, !raw.isEmpty else { return "-" }
        guard let date = (try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(raw, strategy: .iso8601))
        else {
            return raw
        }
        return date.formatted(.dateTime.month(.twoDigits).day(.twoDigits).hour(.twoDigits(amPM: .omitted)).minute(.twoDigits))
    }

    private func loadAll() async {
        isLoading = true
        defer { isLoading = false }
        let isAdmin = appState.currentUser?.isAdmin == true
        async let s = try? appState.client.fetchAuthSessions()
        async let t = try? appState.client.fetchAuthTokens()
        async let a = try? appState.client.fetchAuthAuditLogs(limit: 30)
        async let u: [AuthUser]? = isAdmin ? (try? appState.client.fetchAuthUsers()) : nil
        let (sRes, tRes, aRes, uRes) = await (s, t, a, u)
        if let sRes { sessions = sRes }
        if let tRes { tokens = tRes }
        if let aRes { auditEvents = aRes }
        if let uRes { members = uRes }
    }

    private func saveProfile() async {
        let cleanDisplay = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanUser = username.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanDisplay.isEmpty, !cleanUser.isEmpty else { return }
        isSavingProfile = true
        defer { isSavingProfile = false }
        do {
            let updated = try await appState.client.updateAuthProfile(displayName: cleanDisplay, username: cleanUser)
            appState.updateCurrentUser(updated)
            displayName = updated.displayName
            username = updated.username
            appState.showToast("个人资料已更新")
            await loadAll()
        } catch {
            appState.showToast("更新资料失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func createToken() async {
        let name = newTokenName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        do {
            let issued = try await appState.client.createAuthToken(name: name, expiresInDays: newTokenExpiry.rawValue)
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
            await loadAll()
        } catch {
            appState.showToast("修改失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func createMember() async {
        let u = newMemberUsername.trimmingCharacters(in: .whitespacesAndNewlines)
        let d = newMemberDisplayName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !u.isEmpty, newMemberPassword.count >= 6 else { return }
        isCreatingMember = true
        defer { isCreatingMember = false }
        do {
            _ = try await appState.client.createAuthUser(
                username: u,
                displayName: d.isEmpty ? u : d,
                password: newMemberPassword,
                role: newMemberRole
            )
            newMemberUsername = ""
            newMemberDisplayName = ""
            newMemberPassword = ""
            newMemberRole = "member"
            showCreateMemberSheet = false
            appState.showToast("成员账号已创建")
            await loadAll()
        } catch {
            appState.showToast("创建失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func updateMember(
        _ member: AuthUser,
        role: String? = nil,
        disabled: Bool? = nil,
        password: String? = nil
    ) async {
        do {
            _ = try await appState.client.updateAuthUser(
                id: member.id,
                role: role,
                disabled: disabled,
                password: password
            )
            appState.showToast("成员「\(member.displayName)」已更新")
            await loadAll()
        } catch {
            appState.showToast("操作失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func deleteMember(_ member: AuthUser) async {
        do {
            try await appState.client.deleteAuthUser(id: member.id)
            appState.showToast("已删除成员「\(member.displayName)」")
            await loadAll()
        } catch {
            appState.showToast("删除失败：\(error.localizedDescription)", isError: true)
        }
    }
}
