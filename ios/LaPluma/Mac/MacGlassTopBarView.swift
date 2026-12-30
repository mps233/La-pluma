#if os(macOS)
import LaPlumaCore
import SwiftUI

struct MacGlassTopBarView: View {
    @Environment(AppState.self) private var appState
    @Environment(LocalBackendManager.self) private var backend

    let topBarHeight: CGFloat
    @Binding var showAccountSheet: Bool
    @State private var showLogoutConfirm = false

    var body: some View {
        let g = LaPlumaMetrics.sectionGap
        let trafficLightSpacerW: CGFloat = 52 + g // green button right edge (g+52) + g gap
        let titleLeadingGap: CGFloat = appState.isDesktopSidebarVisible ? (216 - 52 - topBarHeight) : g
        return HStack(spacing: 0) {
            // Reserve space for traffic lights + uniform gap g
            Color.clear
                .frame(width: trafficLightSpacerW, height: topBarHeight)

            // Sidebar toggle circle
            Button(
                appState.isDesktopSidebarVisible ? "隐藏侧边栏" : "显示侧边栏",
                systemImage: "sidebar.left",
                action: toggleSidebar
            )
            .labelStyle(.iconOnly)
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(.primary)
            .frame(width: topBarHeight, height: topBarHeight)
            .contentShape(.circle)
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: .circle)
            .help(appState.isDesktopSidebarVisible ? "隐藏侧边栏 (⌥⌘S)" : "显示侧边栏 (⌥⌘S)")

            // Page title badge + label: aligned with right cards' left edge (g + 216 + g)
            HStack(spacing: 8) {
                LaPlumaGlyphView(appState.activeDesktopNav.glyphName, size: 18)
                    .foregroundStyle(.primary)
                    .frame(width: topBarHeight, height: topBarHeight)
                    .glassEffect(.regular, in: .circle)
                    .accessibilityHidden(true)

                Text(appState.activeDesktopNav.title)
                    .font(.headline)
                    .bold()
                    .foregroundStyle(.primary)
            }
            .padding(.leading, titleLeadingGap)

            Spacer(minLength: 16)

            GlassEffectContainer(spacing: 10) {
                HStack(spacing: 10) {
                    MacThemeSegmentedCapsule(height: topBarHeight)

                    Menu {
                        Section(appState.currentUser?.displayName ?? appState.currentUser?.username ?? "已登录账号") {
                            if let uname = appState.currentUser?.username {
                                Text("@\(uname) · \(backend.connectionMode == .local ? "本机内嵌服务" : "远程服务器")")
                            } else {
                                Text(backend.connectionMode == .local ? "模式：本机内嵌服务" : "模式：远程服务器")
                            }
                            Text("地址：\(appState.serverURLString)")
                        }

                        Section("森空岛账号") {
                            if let accounts = appState.snapshot.skland.accounts, !accounts.isEmpty {
                                ForEach(accounts) { acc in
                                    Button {
                                        Task { await appState.switchSklandAccount(accountId: acc.id) }
                                    } label: {
                                        HStack {
                                            Text("\(acc.resolvedDisplayName)\(acc.channel.map { " · \($0)" } ?? "")")
                                            if acc.active == true || acc.id == appState.snapshot.skland.activeAccountId {
                                                Image(systemName: "checkmark")
                                            }
                                        }
                                    }
                                }
                            }
                            Button("同步森空岛数据", systemImage: "arrow.clockwise") {
                                Task { await appState.syncSkland() }
                            }
                            .disabled(appState.isSyncingSkland || !appState.snapshot.skland.configured)

                            Button(
                                appState.snapshot.skland.configured ? "管理 / 添加森空岛账号…" : "绑定森空岛账号…",
                                systemImage: "person.badge.plus"
                            ) {
                                appState.showSklandBindSheet = true
                            }
                        }

                        Divider()

                        Button("账号、安全与成员设置", systemImage: "shield.lefthalf.filled") {
                            appState.pendingConfigSection = "system"
                            appState.activeDesktopNav = .config
                        }

                        Button(
                            appState.appUpdateStatus?.hasUpdate == true ? "检查更新（有新版本）" : "检查应用更新…",
                            systemImage: "arrow.triangle.2.circlepath.circle"
                        ) {
                            appState.showUpdateSheet = true
                        }

                        Button("打开数据目录", systemImage: "folder", action: MacDesktopServices.openDataDirectory)
                        Button("打开日志目录", systemImage: "doc.text", action: MacDesktopServices.openLogsDirectory)

                        Button("连接与服务器详情…", systemImage: "network") {
                            showAccountSheet = true
                        }

                        Divider()

                        Button("退出登录", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                            showLogoutConfirm = true
                        }
                    } label: {
                        Color.clear
                            .frame(width: topBarHeight, height: topBarHeight)
                    }
                    .laPlumaCleanMenu()
                    .frame(width: topBarHeight, height: topBarHeight)
                    .overlay {
                        MacAccountAvatarTrigger(size: max(26, topBarHeight - 6))
                            .allowsHitTesting(false)
                    }
                    .contentShape(.circle)
                    .glassEffect(.regular.interactive(), in: .circle)
                    .help(accountTooltip)
                    .accessibilityLabel("\(accountDisplayName)（账号菜单）")
                }
            }
        }
        .frame(height: topBarHeight)
        .alert("确认退出登录？", isPresented: $showLogoutConfirm) {
            Button("取消", role: .cancel) {}
            Button("退出登录", role: .destructive) {
                Task { await appState.logout() }
            }
        } message: {
            Text("退出后需要重新登录或切换服务器连接。")
        }
    }

    private var accountDisplayName: String {
        let name = appState.currentUser?.displayName.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !name.isEmpty { return name }
        let uname = appState.currentUser?.username.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return uname.isEmpty ? "博士" : uname
    }

    private var accountTooltip: String {
        let roleLabel = appState.currentUser?.role == "admin" ? "管理员" : "成员"
        let skland = appState.snapshot.skland
        let sklandSuffix = (skland.configured && !(skland.nickname ?? "").isEmpty)
            ? " · 森空岛：\(skland.nickname!)"
            : ""
        if let uname = appState.currentUser?.username, !uname.isEmpty {
            return "\(accountDisplayName) (@\(uname)) · \(roleLabel)\(sklandSuffix)"
        }
        return "\(accountDisplayName)\(sklandSuffix)"
    }

    private func toggleSidebar() {
        withAnimation(.spring(duration: 0.3, bounce: 0.12)) {
            appState.isDesktopSidebarVisible.toggle()
        }
    }
}

private struct MacAccountAvatarTrigger: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    let size: CGFloat

    private var skland: SklandStatus { appState.snapshot.skland }

    private var accountCount: Int {
        let count = skland.accounts?.count ?? 0
        return count > 0 ? count : (skland.configured ? 1 : 0)
    }

    private var initialLetter: String {
        let raw = appState.currentUser?.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidate = (raw?.isEmpty == false ? raw : nil) ?? appState.currentUser?.username ?? "博"
        return String(candidate.prefix(1)).uppercased()
    }

    private var avatarURL: URL? {
        guard skland.configured,
              let charID = skland.profile?.resolvedAvatarCharID
        else { return nil }
        return LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: charID)
    }

    private var ringColor: Color {
        colorScheme == .dark ? Color(red: 0.13, green: 0.15, blue: 0.19) : Color(red: 0.96, green: 0.97, blue: 0.99)
    }

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Group {
                if let url = avatarURL {
                    AsyncImage(url: url) { phase in
                        if let img = phase.image {
                            img.resizable().scaledToFill()
                        } else {
                            fallbackInitial
                        }
                    }
                    .frame(width: size, height: size)
                    .clipShape(.circle)
                    .overlay {
                        Circle()
                            .strokeBorder(Color.primary.opacity(colorScheme == .dark ? 0.14 : 0.10), lineWidth: 0.75)
                    }
                } else {
                    fallbackInitial
                }
            }

            if skland.configured {
                if accountCount > 1 {
                    Text("\(accountCount)")
                        .font(.system(size: 9, weight: .bold).monospacedDigit())
                        .foregroundStyle(.white)
                        .frame(minWidth: 14, minHeight: 14)
                        .padding(.horizontal, accountCount > 9 ? 3 : 0)
                        .background(Color.accentColor, in: .capsule)
                        .overlay {
                            Capsule().stroke(ringColor, lineWidth: 1.5)
                        }
                        .offset(x: 2, y: 2)
                } else {
                    Circle()
                        .fill(statusDotColor)
                        .frame(width: 8.5, height: 8.5)
                        .overlay {
                            Circle().stroke(ringColor, lineWidth: 1.5)
                        }
                        .offset(x: 1, y: 1)
                }
            }
        }
        .frame(width: size, height: size)
    }

    private var statusDotColor: Color {
        if !appState.serviceOnline { return .orange }
        if appState.isSyncingSkland { return .accentColor }
        return .green
    }

    private var fallbackInitial: some View {
        Circle()
            .fill(Color.accentColor.opacity(colorScheme == .dark ? 0.24 : 0.16))
            .frame(width: size, height: size)
            .overlay {
                Text(initialLetter)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Color.accentColor)
            }
    }
}

private struct MacThemeSegmentedCapsule: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let height: CGFloat

    @Namespace private var thumbNamespace
    @State private var hoveredPref: AppThemePreference?

    private let inset: CGFloat = 3
    private let segmentWidth: CGFloat = 34
    private let segmentSpacing: CGFloat = 2

    private var thumbHeight: CGFloat {
        max(24, height - inset * 2)
    }

    var body: some View {
        let isDark = colorScheme == .dark
        HStack(spacing: segmentSpacing) {
            ForEach(AppThemePreference.allCases) { pref in
                let isActive = appState.themePreference == pref
                let isHovered = hoveredPref == pref

                Button {
                    guard appState.themePreference != pref else { return }
                    withAnimation(reduceMotion ? .easeInOut(duration: 0.16) : .spring(duration: 0.30, bounce: 0.16)) {
                        appState.themePreference = pref
                    }
                } label: {
                    Image(systemName: pref.iconName)
                        .font(.system(size: 13, weight: isActive ? .semibold : .medium))
                        .symbolVariant(isActive ? .fill : .none)
                        .symbolRenderingMode(.monochrome)
                        .foregroundStyle(iconColor(isActive: isActive, isHovered: isHovered, isDark: isDark))
                        .frame(width: segmentWidth, height: thumbHeight)
                        .background {
                            if isActive {
                                activeGlassThumb(isDark: isDark)
                                    .matchedGeometryEffect(id: "themeActiveThumb", in: thumbNamespace)
                            }
                        }
                        .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .onHover { hovering in
                    withAnimation(.easeOut(duration: 0.14)) {
                        if hovering {
                            hoveredPref = pref
                        } else if hoveredPref == pref {
                            hoveredPref = nil
                        }
                    }
                }
                .accessibilityLabel(pref.label)
                .accessibilityAddTraits(isActive ? .isSelected : [])
                .help(pref.label)
            }
        }
        .padding(inset)
        .frame(height: height)
        .glassEffect(.regular, in: .capsule)
    }

    private func iconColor(isActive: Bool, isHovered: Bool, isDark: Bool) -> Color {
        if isActive {
            return .primary
        }
        if isHovered {
            return Color.primary.opacity(isDark ? 0.90 : 0.86)
        }
        return Color.primary.opacity(isDark ? 0.46 : 0.48)
    }

    @ViewBuilder
    private func activeGlassThumb(isDark: Bool) -> some View {
        Capsule()
            .fill(
                LinearGradient(
                    colors: isDark
                        ? [Color.white.opacity(0.22), Color.white.opacity(0.11)]
                        : [Color.white.opacity(0.96), Color.white.opacity(0.80)],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
            .overlay {
                Capsule()
                    .strokeBorder(
                        LinearGradient(
                            colors: isDark
                                ? [Color.white.opacity(0.36), Color.white.opacity(0.08), Color.white.opacity(0.16)]
                                : [Color.white.opacity(1.0), Color.black.opacity(0.07)],
                            startPoint: .top,
                            endPoint: .bottom
                        ),
                        lineWidth: 0.75
                    )
            }
            .shadow(
                color: Color.black.opacity(isDark ? 0.30 : 0.10),
                radius: isDark ? 4 : 3,
                x: 0,
                y: isDark ? 1.5 : 1
            )
    }
}
#endif
