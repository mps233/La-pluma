#if os(macOS)
import LaPlumaCore
import SwiftUI

/// Native macOS 26 Liquid Glass Dynamic Island replacing the static top-bar status pill
/// and separate floating toast banner. Zero third-party dependencies.
struct MacDynamicIslandView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let topBarHeight: CGFloat
    @Binding var isExpanded: Bool

    private enum ActivityKind: String, Hashable, Identifiable {
        case toast
        case offline
        case run
        case mastery
        case sanity
        case ready
        var id: String { rawValue }
    }

    @Namespace private var islandNS
    @State private var pinnedPrimary: ActivityKind?

    private var activeActivities: [ActivityKind] {
        if let msg = appState.toastMessage, !msg.isEmpty {
            return [.toast]
        }
        if !appState.serviceOnline {
            return [.offline]
        }
        var list: [ActivityKind] = []
        if appState.isFlowRunning {
            list.append(.run)
        }
        if appState.isMasteryRunning {
            list.append(.mastery)
        }
        if list.isEmpty {
            if appState.liveSanity != nil {
                list.append(.sanity)
            } else {
                list.append(.ready)
            }
        }
        return list
    }

    private var primaryActivity: ActivityKind {
        let active = activeActivities
        if let pinnedPrimary, active.contains(pinnedPrimary) {
            return pinnedPrimary
        }
        return active.first ?? .ready
    }

    private var secondaryActivity: ActivityKind? {
        let active = activeActivities
        guard active.count > 1 else { return nil }
        return active.first(where: { $0 != primaryActivity })
    }

    private var islandSpring: Animation {
        reduceMotion
            ? .easeInOut(duration: 0.16)
            : .spring(duration: 0.36, bounce: 0.22)
    }

    var body: some View {
        GlassEffectContainer(spacing: 10) {
            if isExpanded && primaryActivity != .toast {
                expandedCard(for: primaryActivity)
                    .glassEffect(.regular, in: .rect(cornerRadius: 24))
                    .glassEffectID("island-main", in: islandNS)
                    .shadow(
                        color: Color.black.opacity(colorScheme == .dark ? 0.42 : 0.16),
                        radius: 22,
                        y: 10
                    )
            } else {
                HStack(spacing: 8) {
                    compactPill(for: primaryActivity)
                        .glassEffect(.regular.interactive(), in: .capsule)
                        .glassEffectID("island-main", in: islandNS)

                    if let secondary = secondaryActivity {
                        secondaryBubble(for: secondary)
                            .glassEffect(.regular.interactive(), in: .circle)
                            .glassEffectID("island-secondary", in: islandNS)
                    }
                }
            }
        }
        .buttonBorderShape(.capsule)
        .animation(islandSpring, value: isExpanded)
        .animation(islandSpring, value: primaryActivity)
        .animation(islandSpring, value: secondaryActivity)
        .animation(islandSpring, value: appState.toastMessage)
        .onChange(of: appState.activeDesktopNav) { _, _ in
            if isExpanded {
                withAnimation(islandSpring) { isExpanded = false }
            }
        }
        .onChange(of: appState.toastMessage) { _, msg in
            if msg != nil && isExpanded {
                withAnimation(islandSpring) { isExpanded = false }
            }
        }
    }

    // MARK: - Compact Pill (36pt height matching top bar controls)

    @ViewBuilder
    private func compactPill(for kind: ActivityKind) -> some View {
        Button {
            guard kind != .toast else { return }
            withAnimation(islandSpring) {
                isExpanded.toggle()
            }
        } label: {
            Group {
                switch kind {
                case .toast:
                    toastCompactContent
                case .offline:
                    offlineCompactContent
                case .run:
                    runCompactContent
                case .mastery:
                    masteryCompactContent
                case .sanity:
                    sanityCompactContent
                case .ready:
                    readyCompactContent
                }
            }
            .frame(height: topBarHeight)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityTitle(for: kind))
        .help(kind == .toast ? "系统提示" : "点击展开灵动岛详情")
    }

    private var toastCompactContent: some View {
        let isErr = appState.toastIsError
        let tint: Color = isErr ? .red : .green
        return MaxWidthCapLayout(maxWidth: 320) {
            HStack(spacing: 7) {
                IslandDotGlyph(pattern: isErr ? .cross : .check, color: tint, size: 16)
                Text(appState.toastMessage ?? "")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            .padding(.horizontal, 13)
        }
    }

    private var offlineCompactContent: some View {
        HStack(spacing: 7) {
            IslandDotGlyph(pattern: .cross, color: .red, size: 16)
            Text("服务离线")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.red)
        }
        .padding(.horizontal, 13)
    }

    private var runCompactContent: some View {
        let progress = currentRunFraction
        let progressText = appState.runningStepProgress
        return MaxWidthCapLayout(maxWidth: 290) {
            HStack(spacing: 8) {
                IslandDotGlyph(pattern: .radar, color: .accentColor, size: 24)
                Text(appState.runningTaskTitle)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .truncationMode(.tail)
                if !progressText.isEmpty {
                    Text(progressText)
                        .font(.caption2.weight(.medium))
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                IslandDotRing(progress: progress, color: .accentColor, size: 24)
            }
            .padding(.horizontal, 10)
        }
    }

    private var masteryCompactContent: some View {
        let accent = Color.laPlumaMasteryAccent(colorScheme)
        let active = appState.snapshot.mastery?.activeItem
        let label: String = {
            if let active {
                let lvl = active.startedLevel ?? (active.confirmedLevel + 1)
                return "\(active.operatorName) 专\(lvl)"
            }
            return "自动专精中"
        }()
        return MaxWidthCapLayout(maxWidth: 260) {
            HStack(spacing: 8) {
                IslandDotGlyph(pattern: .breathe, color: accent, size: 24)
                Text(label)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .truncationMode(.tail)
                IslandDotRing(progress: masteryProgress.fraction, color: accent, size: 24)
            }
            .padding(.horizontal, 10)
        }
    }

    private var sanityCompactContent: some View {
        let sanity = appState.liveSanity
        let isFull = sanity?.isFull ?? false
        let current = sanity?.current ?? 0
        let fraction = sanity?.percent ?? 0
        let tint: Color = isFull ? .green : .accentColor
        return HStack(spacing: 8) {
            Text(isFull ? "已回满" : "恢复中")
                .font(.caption.weight(.semibold))
                .foregroundStyle(isFull ? .green : .secondary)

            HStack(spacing: 5) {
                Text("\(current)")
                    .font(.caption.bold())
                    .monospacedDigit()
                    .contentTransition(.numericText())
                    .foregroundStyle(.primary)
                IslandDotBattery(level: fraction, color: tint, width: 28, height: 12)
            }
        }
        .padding(.horizontal, 13)
    }

    private var readyCompactContent: some View {
        HStack(spacing: 7) {
            Circle()
                .fill(.secondary.opacity(0.7))
                .frame(width: 6, height: 6)
            Text("准备就绪")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 14)
    }

    // MARK: - Secondary Detached Bubble (Dual Active Tasks)

    private func secondaryBubble(for kind: ActivityKind) -> some View {
        let accent: Color = kind == .mastery ? Color.laPlumaMasteryAccent(colorScheme) : .accentColor
        let pattern: IslandDotGlyph.Pattern = kind == .mastery ? .breathe : .radar
        return Button {
            withAnimation(islandSpring) {
                pinnedPrimary = kind
            }
        } label: {
            IslandDotGlyph(pattern: pattern, color: accent, size: 18)
                .frame(width: topBarHeight, height: topBarHeight)
                .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .help(kind == .mastery ? "切换到自动专精" : "切换到当前运行任务")
        .accessibilityLabel(kind == .mastery ? "切换到自动专精" : "切换到当前运行任务")
    }

    // MARK: - Expanded Dynamic Island Card

    @ViewBuilder
    private func expandedCard(for kind: ActivityKind) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            switch kind {
            case .run:
                runExpandedContent
            case .mastery:
                masteryExpandedContent
            case .sanity:
                sanityExpandedContent
            case .offline:
                offlineExpandedContent
            case .ready, .toast:
                readyExpandedContent
            }

            if let secondary = secondaryActivity {
                Rectangle()
                    .fill(LaPlumaPalette.divider(colorScheme))
                    .frame(height: 1)

                Button {
                    withAnimation(islandSpring) {
                        pinnedPrimary = secondary
                    }
                } label: {
                    HStack(spacing: 8) {
                        IslandDotGlyph(
                            pattern: secondary == .mastery ? .breathe : .radar,
                            color: secondary == .mastery ? Color.laPlumaMasteryAccent(colorScheme) : .accentColor,
                            size: 14
                        )
                        Text(secondary == .mastery ? "同时进行中：自动专精" : "同时进行中：\(appState.runningTaskTitle)")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Spacer()
                        Text("切换")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(Color.accentColor)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .frame(width: 348)
    }

    private var runExpandedContent: some View {
        let progress = currentRunFraction
        let pct = Int((progress * 100).rounded())
        let stepText = appState.runningStepProgress
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                IslandDotGlyph(pattern: .radar, color: .accentColor, size: 36)
                    .frame(width: 50, height: 50)
                    .background(Color.accentColor.opacity(0.14), in: Circle())

                VStack(alignment: .leading, spacing: 2) {
                    Text("自动化任务执行中")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Text(appState.runningTaskTitle)
                        .font(.subheadline.bold())
                        .lineLimit(1)
                    if !stepText.isEmpty {
                        Text(stepText)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 4)

                ZStack {
                    IslandDotRing(progress: progress, color: .accentColor, size: 48)
                    Text("\(pct)")
                        .font(.system(size: 14, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .contentTransition(.numericText())
                }
            }

            HStack(spacing: 8) {
                Button {
                    withAnimation(islandSpring) { isExpanded = false }
                    appState.activeDesktopNav = .logs
                } label: {
                    Label("查看日志", systemImage: "doc.text")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                }
                .buttonStyle(.glass)

                Button {
                    withAnimation(islandSpring) { isExpanded = false }
                    Task { await appState.stopCurrentTask() }
                } label: {
                    Label("停止任务", systemImage: "stop.fill")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                }
                .buttonStyle(.glassProminent)
                .tint(.red)
            }
        }
    }

    private var masteryExpandedContent: some View {
        let accent = Color.laPlumaMasteryAccent(colorScheme)
        let active = appState.snapshot.mastery?.activeItem
        let mp = masteryProgress
        let skillLine: String = {
            if let active {
                let s = active.skillName.isEmpty ? "技能 \(active.skillIndex)" : active.skillName
                return "\(active.operatorName) · \(s)"
            }
            return "技能专精托管"
        }()
        let nextCheck: String = {
            if let raw = active?.nextProbeAt, let label = formatProbeTime(raw) {
                return "下次检查 \(label)"
            }
            return "训练室后台托管中"
        }()

        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                IslandDotGlyph(pattern: .breathe, color: accent, size: 36)
                    .frame(width: 50, height: 50)
                    .background(accent.opacity(0.14), in: Circle())

                VStack(alignment: .leading, spacing: 2) {
                    Text(skillLine)
                        .font(.subheadline.bold())
                        .lineLimit(1)
                    Text("已确认 \(mp.done)/\(mp.total) 级 · \(nextCheck)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                ZStack {
                    IslandDotRing(progress: mp.fraction, color: accent, size: 48)
                    Text("\(Int((mp.fraction * 100).rounded()))")
                        .font(.system(size: 14, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .contentTransition(.numericText())
                }
            }

            Button {
                withAnimation(islandSpring) { isExpanded = false }
                appState.openTraining(mode: "mastery")
            } label: {
                Label("前往干员养成查看专精队列", systemImage: "arrow.right.circle")
                    .font(.caption.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 28)
            }
            .buttonStyle(.glass)
        }
    }

    private var sanityExpandedContent: some View {
        let sanity = appState.liveSanity
        let isFull = sanity?.isFull ?? false
        let current = sanity?.current ?? 0
        let maxVal = sanity?.max ?? 135
        let fraction = sanity?.percent ?? 0
        let tint: Color = isFull ? .green : .accentColor
        let detail: String = {
            if isFull { return "理智已回满，上限 \(maxVal)" }
            if let label = sanity?.fullAtLabel, !label.isEmpty {
                return "预计 \(label) 回满"
            }
            return "正在按 6 分钟 / 点自动恢复"
        }()

        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(isFull ? "理智已满" : "理智恢复中")
                        .font(.subheadline.bold())
                        .foregroundStyle(isFull ? .green : .primary)
                    Text(detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                HStack(alignment: .center, spacing: 8) {
                    HStack(alignment: .firstTextBaseline, spacing: 2) {
                        Text("\(current)")
                            .font(.title3.bold())
                            .monospacedDigit()
                            .contentTransition(.numericText())
                        Text("/\(maxVal)")
                            .font(.caption.weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                    }
                    IslandDotBattery(level: fraction, color: tint, width: 40, height: 16)
                }
            }

            HStack(spacing: 8) {
                Button {
                    Task { await appState.syncSkland() }
                } label: {
                    Label(appState.isSyncingSkland ? "同步中…" : "立即同步", systemImage: "arrow.clockwise")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                }
                .buttonStyle(.glass)
                .disabled(appState.isSyncingSkland)

                Button {
                    withAnimation(islandSpring) { isExpanded = false }
                    appState.activeDesktopNav = .dashboard
                } label: {
                    Label("控制台", systemImage: "square.grid.2x2")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                }
                .buttonStyle(.glass)
            }
        }
    }

    private var offlineExpandedContent: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                IslandDotGlyph(pattern: .cross, color: .red, size: 28)
                    .frame(width: 36, height: 36)
                    .background(Color.red.opacity(0.14), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("后端服务连接中断")
                        .font(.subheadline.bold())
                        .foregroundStyle(.red)
                    Text("无法访问 \(appState.serverURLString)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            Button {
                withAnimation(islandSpring) { isExpanded = false }
                Task { await appState.refreshDashboard(forceSklandSync: false) }
            } label: {
                Label("重新连接", systemImage: "arrow.clockwise")
                    .font(.caption.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 28)
            }
            .buttonStyle(.glassProminent)
        }
    }

    private var readyExpandedContent: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "checkmark.seal.fill")
                    .font(.title3)
                    .foregroundStyle(Color.accentColor)
                VStack(alignment: .leading, spacing: 2) {
                    Text("La Pluma 准备就绪")
                        .font(.subheadline.bold())
                    Text("绑定森空岛后空闲状态将自动展示实时理智电量")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            HStack(spacing: 8) {
                Button {
                    withAnimation(islandSpring) { isExpanded = false }
                    appState.showSklandBindSheet = true
                } label: {
                    Text("绑定森空岛")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                }
                .buttonStyle(.glassProminent)

                Button {
                    withAnimation(islandSpring) { isExpanded = false }
                    appState.activeDesktopNav = .automation
                } label: {
                    Text("自动化流程")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                }
                .buttonStyle(.glass)
            }
        }
    }

    // MARK: - Derived Progress & Helpers

    private var currentRunFraction: Double {
        let prog = appState.snapshot.currentRun.run?.progress
        if let s = prog?.currentStep, let t = prog?.totalSteps, t > 0 {
            return min(1, max(0.08, Double(s) / Double(t)))
        }
        if let es = appState.snapshot.execution.currentStep, let et = appState.snapshot.execution.totalSteps, et > 0 {
            return min(1, max(0.08, Double(es + 1) / Double(et)))
        }
        return 0.25
    }

    private var masteryProgress: (done: Int, total: Int, fraction: Double) {
        let items = appState.snapshot.mastery?.items ?? []
        let active = items.filter { $0.enabled && $0.phase != "skipped" }
        let total = active.reduce(0) { $0 + max(1, $1.targetLevel - $1.declaredLevel) }
        let done = active.reduce(0) { $0 + max(0, $1.confirmedLevel - $1.declaredLevel) }
        guard total > 0 else { return (0, 1, 0.2) }
        return (done, total, min(1, max(0.08, Double(done) / Double(total))))
    }

    private func formatProbeTime(_ raw: String) -> String? {
        if let date = try? Date(raw, strategy: .iso8601) {
            return date.formatted(date: .omitted, time: .shortened)
        }
        if let tIdx = raw.firstIndex(of: "T") {
            let after = raw[raw.index(after: tIdx)...]
            return String(after.prefix(5))
        }
        return nil
    }

    private func accessibilityTitle(for kind: ActivityKind) -> String {
        switch kind {
        case .toast: return appState.toastMessage ?? "提示"
        case .offline: return "服务离线"
        case .run: return "任务执行中：\(appState.runningTaskTitle)"
        case .mastery: return "自动专精中"
        case .sanity:
            if let s = appState.liveSanity {
                return "理智 \(s.current) / \(s.max)"
            }
            return "理智状态"
        case .ready: return "准备就绪"
        }
    }
}

// MARK: - Shrink-Wrap Max-Width Layout (Never Stretches Short Pills)

private struct MaxWidthCapLayout: Layout {
    let maxWidth: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let cappedWidth = min(proposal.width ?? maxWidth, maxWidth)
        return child.sizeThatFits(ProposedViewSize(width: cappedWidth, height: proposal.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}

// MARK: - Pure SwiftUI Canvas Dot-Matrix Primitives (1:1 Port of Web DotMatrix SDF + 3-Layer Micro-LED Look)

private enum DotMatrixMath {
    static let squareFill: CGFloat = 0.78
    static let squareCorner: CGFloat = 0.28
    static let coreThreshold: Double = 0.62

    static func clamp01(_ value: Double) -> Double {
        min(1.0, max(0.0, value))
    }

    static func wrap(_ value: Double, _ period: Double) -> Double {
        guard period != 0 else { return 0 }
        let rem = value.truncatingRemainder(dividingBy: period)
        return rem < 0 ? rem + period : rem
    }

    /// Clockwise angle from 12 o'clock (0 at top, increasing clockwise), matching Web `dot-matrix-sdf.ts`.
    static func angleOf(u: Double, v: Double) -> Double {
        atan2(u, -v)
    }

    /// Signed distance to a circular arc centered at `start` with total angular `sweep`.
    static func sdArc(u: Double, v: Double, radius: Double, start: Double, sweep: Double) -> Double {
        let half = min(abs(sweep), .pi * 2.0) / 2.0
        let angle = wrap(angleOf(u: u, v: v) - start + .pi, .pi * 2.0) - .pi
        if abs(angle) <= half {
            return abs(hypot(u, v) - radius)
        }
        let end = start + (angle >= 0 ? 1.0 : -1.0) * half
        return hypot(u - sin(end) * radius, v + cos(end) * radius)
    }

    /// 3-layer OLED micro-LED cell painter: dim floor → dual-halo bloom light → bright specular core.
    static func drawSquareDot(
        in context: inout GraphicsContext,
        center: CGPoint,
        pitch: CGFloat,
        level: Double,
        color: Color,
        glow: Double,
        isDark: Bool,
        fillRatio: CGFloat = squareFill
    ) {
        let dotSide = pitch * fillRatio
        let corner = dotSide * squareCorner
        let rect = CGRect(x: center.x - dotSide / 2, y: center.y - dotSide / 2, width: dotSide, height: dotSide)
        let path = Path(roundedRect: rect, cornerRadius: corner)

        let small = pitch < 5
        let floorAlpha: Double = isDark ? (small ? 0.24 : 0.22) : (small ? 0.20 : 0.18)
        context.fill(path, with: .color(color.opacity(floorAlpha)))

        let lit = clamp01(level)
        guard lit > 0.015 else { return }

        if glow > 0 {
            let wideBlur = pitch * 1.1 * CGFloat(glow)
            let wideAlpha = (isDark ? 0.55 : 0.15) * glow * lit
            let tightBlur = pitch * 0.35 * CGFloat(glow)
            let tightAlpha = (isDark ? 0.90 : 0.30) * glow * lit

            context.drawLayer { layer in
                layer.addFilter(.shadow(color: color.opacity(wideAlpha), radius: wideBlur))
                layer.addFilter(.shadow(color: color.opacity(tightAlpha), radius: tightBlur))
                layer.fill(path, with: .color(color.opacity(lit)))
            }
        } else {
            context.fill(path, with: .color(color.opacity(lit)))
        }

        if lit > coreThreshold {
            let core = (lit - coreThreshold) / (1.0 - coreThreshold)
            if isDark {
                context.fill(path, with: .color(Color.white.opacity(core * 0.72)))
            } else {
                context.fill(path, with: .color(Color.black.opacity(core * 0.18)))
            }
        }
    }
}

private struct IslandDotGlyph: View {
    enum Pattern {
        case radar
        case breathe
        case check
        case cross
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    let pattern: Pattern
    let color: Color
    let size: CGFloat

    private var isAnimated: Bool {
        !reduceMotion && (pattern == .radar || pattern == .breathe)
    }

    var body: some View {
        let grid = size <= 24 ? 5 : (size <= 36 ? 7 : 9)
        let isDark = colorScheme == .dark
        return TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !isAnimated)) { timeline in
            let now = isAnimated ? timeline.date.timeIntervalSinceReferenceDate : 0.0
            Canvas { context, canvasSize in
                let side = min(canvasSize.width, canvasSize.height)
                let pitch = side / CGFloat(grid)
                let unit = 2.0 / Double(max(grid - 1, 1))
                let centerIndex = Double(grid - 1) / 2.0
                let maskRadius = 1.0 + unit * 0.5

                for r in 0..<grid {
                    for c in 0..<grid {
                        let u = (Double(c) - centerIndex) * unit
                        let v = (Double(r) - centerIndex) * unit
                        guard hypot(u, v) <= maskRadius else { continue }

                        let level = sampleLevel(u: u, v: v, unit: unit, row: r, col: c, grid: grid, time: now)
                        let pt = CGPoint(x: (CGFloat(c) + 0.5) * pitch, y: (CGFloat(r) + 0.5) * pitch)
                        DotMatrixMath.drawSquareDot(
                            in: &context,
                            center: pt,
                            pitch: pitch,
                            level: level,
                            color: color,
                            glow: 0.24,
                            isDark: isDark
                        )
                    }
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private func sampleLevel(u: Double, v: Double, unit: Double, row: Int, col: Int, grid: Int, time: Double) -> Double {
        switch pattern {
        case .breathe:
            let phase = DotMatrixMath.wrap(time / 2.4, 1.0)
            let p = 0.5 - 0.5 * cos(phase * .pi * 2.0)
            let radius = 0.22 + (0.62 - 0.22) * p
            let d = (hypot(u, v) - radius) / unit - 0.25
            let fill = DotMatrixMath.clamp01(0.5 - d)
            let halo = d > 0 ? exp(-d / 1.2) * 0.45 : 0.0
            return max(fill, halo) * (0.45 + 0.55 * p)

        case .radar:
            let r = hypot(u, v)
            let phase = DotMatrixMath.wrap(time / 2.0, 1.0)
            let angle = DotMatrixMath.angleOf(u: u, v: v)
            let behind = DotMatrixMath.wrap(phase * .pi * 2.0 - angle, .pi * 2.0)
            let edge = DotMatrixMath.clamp01(0.5 + (0.95 - r) / unit)
            let beamDist = min(behind, .pi * 2.0 - behind) * r
            let beam = DotMatrixMath.clamp01(0.75 - beamDist / unit)
            let tail = 0.7 * pow(DotMatrixMath.clamp01(1.0 - behind / (.pi * 0.9)), 3.0)
            return edge * max(beam, tail)

        case .check:
            let pts: [(Int, Int)] = grid == 5
                ? [(2, 0), (3, 1), (4, 2), (3, 3), (2, 4), (1, 4)]
                : [(3, 1), (4, 2), (5, 3), (4, 4), (3, 5), (2, 5)]
            return pts.contains(where: { $0.0 == row && $0.1 == col }) ? 0.96 : 0.0

        case .cross:
            let onDiag = (row == col) || (row + col == grid - 1)
            return onDiag ? 0.96 : 0.0
        }
    }
}

/// 1:1 port of Web `DotMatrix(pattern: "progressRing", lattice: "ring", dot: "square")`
/// with continuous `sdArc` anti-aliasing, two-beat breathing luminance, dual-halo bloom, and hot micro-LED core.
private struct IslandDotRing: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    let progress: Double
    let color: Color
    let size: CGFloat

    var body: some View {
        let clamped = DotMatrixMath.clamp01(progress)
        if clamped >= 1.0 {
            IslandDotGlyph(pattern: .check, color: color, size: size)
        } else {
            let large = size > 30
            let grid = large ? 9 : 5
            let visualValue = max(0.12, clamped)
            let isDark = colorScheme == .dark

            TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: reduceMotion)) { timeline in
                let now = reduceMotion ? 0.0 : timeline.date.timeIntervalSinceReferenceDate
                let phase = DotMatrixMath.wrap(now * 0.9 / 1.6, 1.0)
                let beat = reduceMotion ? 0.85 : (0.5 - 0.5 * cos(phase * .pi * 2.0 * 2.0))
                let lightGain = 0.75 + 0.25 * beat

                Canvas { context, canvasSize in
                    let side = min(canvasSize.width, canvasSize.height)
                    let pitch = side / CGFloat(grid)
                    let unit = 2.0 / Double(grid - 1)
                    let centerIndex = Double(grid - 1) / 2.0
                    let outerRadius = 1.0 + unit * 0.5
                    let innerRadius = outerRadius * 0.5
                    let arcStart = visualValue * .pi
                    let arcSweep = visualValue * .pi * 2.0

                    for r in 0..<grid {
                        for c in 0..<grid {
                            let u = (Double(c) - centerIndex) * unit
                            let v = (Double(r) - centerIndex) * unit
                            let dist = hypot(u, v)
                            guard dist <= outerRadius && dist >= innerRadius else { continue }

                            let sd = DotMatrixMath.sdArc(u: u, v: v, radius: 0.66, start: arcStart, sweep: arcSweep) - 0.24 / 2.0
                            let d = sd / unit - 0.25
                            let fill = DotMatrixMath.clamp01(0.5 - d)
                            let level = fill * lightGain

                            let pt = CGPoint(x: (CGFloat(c) + 0.5) * pitch, y: (CGFloat(r) + 0.5) * pitch)
                            DotMatrixMath.drawSquareDot(
                                in: &context,
                                center: pt,
                                pitch: pitch,
                                level: level,
                                color: color,
                                glow: 0.22,
                                isDark: isDark
                            )
                        }
                    }
                }
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
        }
    }
}

private struct IslandDotBattery: View {
    let level: Double
    let color: Color
    let width: CGFloat
    let height: CGFloat

    var body: some View {
        HStack(spacing: 1.5) {
            GeometryReader { geo in
                let clamped = min(1.0, max(0.0, level))
                let cols = 6
                let rows = 3
                let gap: CGFloat = 1.2
                let innerW = max(4, geo.size.width - 4)
                let innerH = max(4, geo.size.height - 4)
                let dotW = (innerW - gap * CGFloat(cols - 1)) / CGFloat(cols)
                let dotH = (innerH - gap * CGFloat(rows - 1)) / CGFloat(rows)
                let litCols = Int((clamped * Double(cols)).rounded(.up))

                Canvas { context, _ in
                    for c in 0..<cols {
                        let lit = c < litCols && clamped > 0
                        for r in 0..<rows {
                            let x = 2 + CGFloat(c) * (dotW + gap)
                            let y = 2 + CGFloat(r) * (dotH + gap)
                            let rect = CGRect(x: x, y: y, width: dotW, height: dotH)
                            context.fill(
                                Path(roundedRect: rect, cornerRadius: 0.8),
                                with: .color(color.opacity(lit ? 0.95 : 0.18))
                            )
                        }
                    }
                }
            }
            .frame(width: width - 3, height: height)
            .overlay {
                RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                    .strokeBorder(color.opacity(0.45), lineWidth: 1)
            }

            RoundedRectangle(cornerRadius: 1, style: .continuous)
                .fill(color.opacity(0.5))
                .frame(width: 2, height: height * 0.44)
        }
        .frame(width: width, height: height)
        .accessibilityHidden(true)
    }
}
#endif
