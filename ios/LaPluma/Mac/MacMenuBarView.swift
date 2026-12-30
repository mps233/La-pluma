#if os(macOS)
import LaPlumaCore
import SwiftUI

private struct MenuBarDropSummary: Identifiable {
    let name: String
    let count: Int
    var id: String { name }
}

struct MacMenuBarView: View {
    @Environment(AppState.self) private var appState
    @Environment(LocalBackendManager.self) private var backend
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            MacMenuBarHeaderSection(reopenMainWindow: reopenMainWindow)

            if appState.isAuthenticated {
                MacMenuBarSanitySection()
                MacMenuBarStatusActionSection()
                if !appState.snapshot.todayDrops.isEmpty {
                    MacMenuBarDropsSection(
                        drops: aggregatedDrops,
                        onOpenStatistics: openStatisticsWindow
                    )
                }
            } else {
                unauthenticatedCard
            }

            Divider()

            footerActions
        }
        .padding(14)
        .frame(width: 332)
    }

    private var aggregatedDrops: [MenuBarDropSummary] {
        var counts: [String: Int] = [:]
        for record in appState.snapshot.todayDrops {
            for item in record.resolvedItems {
                counts[item.name, default: 0] += item.count
            }
        }
        return counts
            .map { MenuBarDropSummary(name: $0.key, count: $0.value) }
            .sorted { $0.count == $1.count ? $0.name < $1.name : $0.count > $1.count }
    }

    private var unauthenticatedCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(backend.connectionMode == .local ? backend.state.statusText : "尚未登录服务器")
                .font(.callout.weight(.semibold))
            Text("打开主窗口完成连接与登录后即可在此查看实时理智与一键启动任务。")
                .font(.caption)
                .foregroundStyle(.secondary)
            Button("打开主窗口", action: reopenMainWindow)
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
        }
        .padding(11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.laPlumaQuaternaryFill, in: .rect(cornerRadius: 12))
    }

    private var footerActions: some View {
        VStack(spacing: 2) {
            menuRow(icon: "macwindow", title: "打开主窗口", action: reopenMainWindow)
            menuRow(icon: "folder", title: "打开数据目录", action: MacDesktopServices.openDataDirectory)
            menuRow(icon: "doc.text.magnifyingglass", title: "打开日志目录", action: MacDesktopServices.openLogsDirectory)
            Divider().padding(.vertical, 4)
            menuRow(icon: "power", title: "退出 La Pluma", destructive: true) {
                backend.stop()
                NSApp.terminate(nil)
            }
        }
    }

    private func menuRow(icon: String, title: String, destructive: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Label(title, systemImage: icon)
                    .font(.callout)
                Spacer()
            }
            .foregroundStyle(destructive ? Color.red : Color.primary)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    private func openStatisticsWindow() {
        appState.activeDesktopNav = .statistics
        reopenMainWindow()
    }

    private func reopenMainWindow() {
        openWindow(id: "main")
        NSApp.activate(ignoringOtherApps: true)
    }
}

private struct MacMenuBarHeaderSection: View {
    @Environment(AppState.self) private var appState
    @Environment(LocalBackendManager.self) private var backend
    @Environment(\.colorScheme) private var colorScheme
    let reopenMainWindow: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(.brandMark)
                .resizable()
                .scaledToFit()
                .frame(width: 28, height: 28)
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text(appState.snapshot.skland.nickname ?? "La Pluma")
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                    if let level = appState.snapshot.skland.profile?.level, level > 0 {
                        Text("Lv.\(level)")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                }

                HStack(spacing: 5) {
                    Circle()
                        .fill(statusDotColor)
                        .frame(width: 6, height: 6)
                    Text(connectionSubtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 4)

            if appState.isAuthenticated {
                Button("刷新状态并同步森空岛", systemImage: "arrow.clockwise") {
                    Task { await appState.refreshDashboard(forceSklandSync: true) }
                }
                .labelStyle(.iconOnly)
                .font(.caption.weight(.semibold))
                .frame(width: 26, height: 26)
                .buttonStyle(.borderless)
                .help("刷新状态并同步森空岛")
                .disabled(appState.isSyncingSkland || appState.isRefreshingDashboard)
            }

            Button("打开主窗口", systemImage: "macwindow", action: reopenMainWindow)
                .labelStyle(.iconOnly)
                .font(.caption.weight(.semibold))
                .frame(width: 26, height: 26)
                .buttonStyle(.borderless)
                .help("打开主窗口")
        }
    }

    private var statusDotColor: Color {
        if !appState.serviceOnline { .red }
        else if appState.isMasteryRunning { Color.laPlumaMasteryAccent(colorScheme) }
        else { .green }
    }

    private var connectionSubtitle: String {
        if backend.connectionMode == .local {
            backend.lanAccessEnabled ? "本机服务 · 局域网已开启" : "本机服务 · 仅本机"
        } else {
            "远程 · \(appState.baseURL.host ?? appState.serverURLString)"
        }
    }
}

private struct MacMenuBarSanitySection: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        if let live = appState.liveSanity {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    HStack(spacing: 5) {
                        LaPlumaGlyphView(.sanity, size: 14)
                            .foregroundStyle(Color.accentColor)
                        Text("\(live.current)")
                            .font(.title.bold())
                            .monospacedDigit()
                        Text("/ \(live.max)")
                            .font(.callout.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                    Spacer()
                    Label(live.fullAtLabel ?? (live.isFull ? "理智已满" : "恢复中"), systemImage: "clock")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(live.isFull ? Color.orange : Color.secondary)
                }

                ProgressView(value: min(100, max(0, live.percent)), total: 100)
                    .progressViewStyle(.linear)
                    .tint(live.isFull ? .orange : .accentColor)

                HStack(spacing: 10) {
                    if let routine = appState.snapshot.skland.routine {
                        if routine.dailyTotal > 0 {
                            Label("日常 \(routine.dailyCurrent)/\(routine.dailyTotal)", systemImage: "checkmark.circle")
                        }
                        if routine.weeklyTotal > 0 {
                            Label("周常 \(routine.weeklyCurrent)/\(routine.weeklyTotal)", systemImage: "calendar")
                        }
                    }
                    if let campaign = appState.snapshot.skland.campaign, campaign.total > 0 {
                        Label("\(campaign.current)/\(campaign.total)", systemImage: "flame")
                    }
                }
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            }
            .padding(11)
            .background(Color.laPlumaQuaternaryFill, in: .rect(cornerRadius: 12))
        }
    }
}

private struct MacMenuBarStatusActionSection: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(activeStatusColor)
                .frame(width: 7, height: 7)
            VStack(alignment: .leading, spacing: 1) {
                Text(activeStatusTitle)
                    .font(.callout.weight(.semibold))
                    .lineLimit(1)
                if let sub = activeStatusSubtitle {
                    Text(sub)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            Spacer()
            if appState.isFlowRunning {
                Button("停止", systemImage: "stop.fill") {
                    Task { await appState.stopCurrentTask() }
                }
                .buttonStyle(.borderedProminent)
                .tint(.red)
                .controlSize(.small)
            } else {
                Button(appState.isStartingFlow ? "启动中" : "今日流程", systemImage: "play.fill") {
                    Task { await appState.startTodayFlow() }
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(appState.isStartingFlow || !appState.serviceOnline)
            }
        }
        .padding(10)
        .background(
            appState.isMasteryRunning ? Color.laPlumaMasteryAccent(colorScheme).opacity(0.10) : Color.laPlumaQuaternaryFill,
            in: .rect(cornerRadius: 12)
        )
    }

    private var activeStatusColor: Color {
        if !appState.serviceOnline { .red }
        else if appState.isFlowRunning { .green }
        else if appState.isMasteryRunning { Color.laPlumaMasteryAccent(colorScheme) }
        else { .secondary }
    }

    private var activeStatusTitle: String {
        if !appState.serviceOnline { "服务离线" }
        else if appState.isFlowRunning { appState.runningTaskTitle }
        else if appState.isStartingFlow { "正在启动流程…" }
        else if appState.isMasteryRunning { "自动专精中" }
        else { "准备就绪" }
    }

    private var activeStatusSubtitle: String? {
        if appState.isFlowRunning {
            let step = appState.runningStepProgress
            return step.isEmpty ? "正在执行任务" : step
        }
        if appState.isMasteryRunning, let item = appState.snapshot.mastery?.activeItem {
            let lvl = item.startedLevel ?? (item.confirmedLevel + 1)
            return "\(item.operatorName) · 专\(lvl)"
        }
        return nil
    }
}

private struct MacMenuBarDropsSection: View {
    let drops: [MenuBarDropSummary]
    let onOpenStatistics: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("今日掉落")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Button("查看统计", action: onOpenStatistics)
                    .buttonStyle(.plain)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Color.accentColor)
            }

            HStack(spacing: 6) {
                ForEach(drops.prefix(4)) { drop in
                    HStack(spacing: 4) {
                        Text(drop.name)
                            .font(.caption)
                            .lineLimit(1)
                        Text("×\(drop.count)")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3.5)
                    .background(Color.laPlumaQuaternaryFill, in: .capsule)
                }
            }
        }
    }
}
#endif
