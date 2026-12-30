import LaPlumaCore
import SwiftUI

struct DashboardView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @State private var showAccountSheet = false
    @State private var triggerHaptic = false

    #if os(macOS)
    private let gap: CGFloat = LaPlumaMetrics.sectionGap
    private let topHeight: CGFloat = 164
    #else
    private let gap: CGFloat = 10
    private let topHeight: CGFloat = 136
    #endif

    private var bottomHeight: CGFloat {
        let count = appState.snapshot.openStages.count
        let estimatedRows = max(1, (count + 2) / 3)
        #if os(macOS)
        switch estimatedRows {
        case ...2: return 184
        case 3: return 204
        default: return 204 + CGFloat(estimatedRows - 3) * 24
        }
        #else
        switch estimatedRows {
        case ...2: return 146
        case 3: return 172
        default: return 172 + CGFloat(estimatedRows - 3) * 24
        }
        #endif
    }

    var body: some View {
        LaPlumaTabNavigationContainer {
            Group {
                #if os(macOS)
                macResponsiveDashboard
                #else
                ScrollView {
                    VStack(spacing: 14) {
                        interlockingBentoSection(topH: topHeight, bottomH: bottomHeight)

                        EmulatorPreviewCard()

                        if let stats = appState.snapshot.deviceStats {
                            DeviceTelemetryGrid(stats: stats)
                        }

                        summariesSection
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 28)
                }
                .scrollEdgeEffectStyle(.soft, for: .all)
                .refreshable {
                    await appState.refreshDashboard(forceSklandSync: true)
                }
                #endif
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("控制台")
            .laPlumaInlineNavigationTitle()
            #if os(iOS)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Image(.brandMark)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 28, height: 28)
                        .accessibilityHidden(true)
                }
                .sharedBackgroundVisibility(.hidden)
                ToolbarItem(placement: .topBarTrailing) {
                    Menu("切换外观", systemImage: activeThemeToolbarSymbol) {
                        Picker("外观模式", selection: Bindable(appState).themePreference) {
                            ForEach(AppThemePreference.allCases) { pref in
                                Label(pref.label, systemImage: pref.iconName).tag(pref)
                            }
                        }
                    }
                    .contentTransition(.symbolEffect(.replace))
                }
                ToolbarSpacer(.fixed, placement: .topBarTrailing)
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showAccountSheet = true
                    } label: {
                        toolbarAccountAvatar
                    }
                    .accessibilityLabel("连接与账号")
                }
            }
            #endif
            .sheet(isPresented: $showAccountSheet) {
                AccountConnectionSheet()
                    .scrollIndicators(.never)
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: triggerHaptic)
        }
    }

    private var activeThemeToolbarSymbol: String {
        switch appState.themePreference {
        case .light: return "sun.max"
        case .dark: return "moon"
        case .system: return colorScheme == .dark ? "moon" : "sun.max"
        }
    }

    // MARK: - macOS Zero-Scroll Full-Viewport Responsive Dashboard (1:1 with Web flex geometry)

    #if os(macOS)
    private var macResponsiveDashboard: some View {
        GeometryReader { geo in
            let g = LaPlumaMetrics.sectionGap // 16pt everywhere: outer edges + every card gap
            let hasStats = appState.snapshot.deviceStats != nil
            let innerW = max(640, geo.size.width - g * 2)
            let innerH = max(560, geo.size.height - g * 2)

            let rowGaps: CGFloat = hasStats ? g * 2 : g
            let usableH = max(480, innerH - rowGaps)

            // Exact proportional flex matching original Web Dashboard (1.55 / 0.45 / 0.90)
            let row2H: CGFloat = hasStats
                ? floor(min(126, max(96, usableH * (0.45 / 2.90))))
                : 0
            let remainingForTopAndBottom = usableH - row2H
            let row1H: CGFloat = floor(remainingForTopAndBottom * (1.55 / 2.45))
            let row3H: CGFloat = max(132, remainingForTopAndBottom - row1H)

            // Exact Bento top/bottom split matching Web (1.05 / 1.00) so topH + g + bottomH == row1H
            let bentoTopH: CGFloat = floor((row1H - g) * (1.05 / 2.05))
            let bentoBottomH: CGFloat = row1H - g - bentoTopH

            // Dynamic 16:9 preview width computed from row1H (mirrors Web useDashboardFlowLayout.ts)
            let previewChromeH: CGFloat = 104
            let targetVideoH = max(150, row1H - previewChromeH)
            let desiredPreviewW = targetVideoH * (16.0 / 9.0) + 20
            let availRow1W = innerW - g
            let minPreviewW = min(availRow1W * 0.46, 360)
            let minLeftW = min(560, max(440, availRow1W * 0.48))
            let maxPreviewW = max(minPreviewW, availRow1W - minLeftW)
            let previewW = floor(min(max(desiredPreviewW, minPreviewW), maxPreviewW))
            let bentoW = availRow1W - previewW

            VStack(spacing: g) {
                // Row 1: Interlocking Bento (left) + Emulator Preview (right), pixel-identical height row1H
                HStack(alignment: .top, spacing: g) {
                    interlockingBentoSection(topH: bentoTopH, bottomH: bentoBottomH)
                        .frame(width: bentoW, height: row1H)

                    EmulatorPreviewCard(fillHeight: true)
                        .frame(width: previewW, height: row1H)
                }
                .frame(width: innerW, height: row1H)

                // Row 2: Device Telemetry (4 equal columns filling row2H)
                if let stats = appState.snapshot.deviceStats {
                    DeviceTelemetryGrid(stats: stats, fillHeight: true)
                        .frame(width: innerW, height: row2H)
                }

                // Row 3: Training Summary + Today Unified Activity Feed (2 equal columns filling row3H)
                HStack(alignment: .top, spacing: g) {
                    trainingSummaryCard
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    todayFeedCard
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
                .frame(width: innerW, height: row3H)
            }
            .padding(g)
            .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
        }
    }
    #endif

    // MARK: - Interlocking Bento (Sanity + Activity + Continuous Inverted-L Status/Launch Card)

    private func interlockingBentoSection(topH: CGFloat, bottomH: CGFloat) -> some View {
        GeometryReader { geo in
            let totalW = geo.size.width
            let totalH = topH + gap + bottomH
            let sanityW = floor((totalW - gap) * 0.65)
            let statusW = totalW - gap - sanityW
            let activityW = floor((totalW - gap) * 0.44)
            let launchW = totalW - gap - activityW
            let lNotchW = (sanityW + gap) - (activityW + gap)
            let lNotchH = topH + gap

            ZStack(alignment: .topLeading) {
                // 1. Continuous Inverted-L Fused Card (Status Arm + Open Stages & Launch Deck)
                invertedLCard(
                    width: launchW,
                    height: totalH,
                    topH: topH,
                    bottomH: bottomH,
                    statusWidth: statusW,
                    notchWidth: lNotchW,
                    notchHeight: lNotchH
                )
                .frame(width: launchW, height: totalH)
                .offset(x: activityW + gap, y: 0)

                // 2. Top-Left: Live Liquid Sanity Hero Tile
                SanityHeroCard(
                    skland: appState.snapshot.skland,
                    liveSanity: appState.liveSanity,
                    baseURL: appState.baseURL,
                    isSyncing: appState.isSyncingSkland,
                    onSync: {
                        triggerHaptic.toggle()
                        Task { await appState.syncSkland() }
                    },
                    onBindTap: {
                        #if os(macOS)
                        appState.showSklandBindSheet = true
                        #else
                        appState.selectedTab = .config
                        #endif
                    },
                    onSelectAccount: { accountId in
                        Task { await appState.switchSklandAccount(accountId: accountId) }
                    },
                    onSelectUID: { uid in
                        Task { await appState.switchSklandUID(uid: uid) }
                    }
                )
                .frame(width: sanityW, height: topH)
                .offset(x: 0, y: 0)

                // 3. Bottom-Left: Current Activity Tile
                activityTile(width: activityW, height: bottomH)
                    .offset(x: 0, y: topH + gap)
            }
        }
        .frame(height: topH + gap + bottomH)
    }

    private func invertedLCard(
        width: CGFloat,
        height: CGFloat,
        topH: CGFloat,
        bottomH: CGFloat,
        statusWidth: CGFloat,
        notchWidth: CGFloat,
        notchHeight: CGFloat
    ) -> some View {
        let shape = InvertedLCardShape(
            notchWidth: notchWidth,
            notchHeight: notchHeight,
            cornerRadius: 18
        )
        let tintColor: Color = !appState.serviceOnline
            ? .red
            : (appState.isFlowRunning ? .green : (appState.isMasteryRunning ? Color.laPlumaMasteryAccent(colorScheme) : .accentColor))

        return ZStack(alignment: .topLeading) {
            shape
                .fill(LaPlumaPalette.cardFill(colorScheme))
                .overlay(
                    shape.fill(
                        RadialGradient(
                            colors: [tintColor.opacity(colorScheme == .dark ? 0.12 : 0.08), .clear],
                            center: UnitPoint(x: 0.78, y: 0.05),
                            startRadius: 4,
                            endRadius: 130
                        )
                    )
                )
                .overlay(
                    shape.stroke(
                        colorScheme == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.04),
                        lineWidth: 1
                    )
                )
                .shadow(
                    color: Color.black.opacity(colorScheme == .dark ? 0.28 : 0.06),
                    radius: 12,
                    y: 5
                )

            // Upper-Right Arm: Live Task Status
            VStack(alignment: .leading, spacing: 6) {
                statusHeaderRow
                Spacer(minLength: 0)
                VStack(alignment: .leading, spacing: 3) {
                    Text(statusTitle)
                        .font(.system(size: 17, weight: .bold))
                        .tracking(-0.4)
                        .lineLimit(1)
                    if let sub = statusSubtitle, !sub.isEmpty {
                        Text(sub)
                            .font(.system(size: 11, weight: .medium))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
            }
            .padding(.horizontal, 11)
            .padding(.top, 12)
            .padding(.bottom, 10)
            .frame(width: statusWidth, height: topH, alignment: .topLeading)
            .offset(x: notchWidth, y: 0)

            // Lower-Right Deck: Open Today Stages + Start Today Flow CTA
            VStack(alignment: .leading, spacing: 7) {
                HStack(spacing: 5) {
                    Circle()
                        .fill(Color.accentColor)
                        .frame(width: 6, height: 6)
                    Text("今日开放")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                }

                if appState.snapshot.openStages.isEmpty {
                    Text("暂无开放关卡")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    FlowPillWrap(items: appState.snapshot.openStages) { item in
                        Text(item.stage)
                            .font(.system(size: 10, weight: .semibold, design: .rounded))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2.5)
                            .background(Color.laPlumaTertiaryFill, in: Capsule())
                    }
                }

                Spacer(minLength: 4)

                HStack(spacing: 6) {
                    #if os(macOS)
                    launchShortcutButton(glyph: .automation, help: "自动化") {
                        appState.activeDesktopNav = .automation
                    }
                    launchShortcutButton(glyph: .combat, help: "作业") {
                        appState.activeDesktopNav = .combat
                    }
                    launchShortcutButton(glyph: .training, help: "养成") {
                        appState.activeDesktopNav = .training
                    }
                    #endif

                    if appState.isFlowRunning {
                        Button {
                            triggerHaptic.toggle()
                            Task { await appState.stopCurrentTask() }
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: "stop.fill")
                                    .font(.system(size: 10, weight: .bold))
                                Text("停止运行")
                                    .font(.system(size: 13, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 26)
                        }
                        .buttonStyle(.glassProminent)
                        .tint(.red)
                    } else {
                        Button {
                            triggerHaptic.toggle()
                            Task { await appState.startTodayFlow() }
                        } label: {
                            HStack(spacing: 5) {
                                if appState.isStartingFlow {
                                    ProgressView().tint(.white).scaleEffect(0.75)
                                }
                                Text(appState.isStartingFlow ? "启动中" : "开始今日流程")
                                    .font(.system(size: 13, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 26)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(appState.isStartingFlow || !appState.serviceOnline)
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 10)
            .padding(.bottom, 12)
            .frame(width: width, height: bottomH, alignment: .topLeading)
            .offset(x: 0, y: notchHeight)
        }
    }

    @ViewBuilder
    private var statusHeaderRow: some View {
        let offline = !appState.serviceOnline
        let flowRunning = appState.serviceOnline && appState.isFlowRunning
        let masteryRunning = appState.serviceOnline && !flowRunning && appState.isMasteryRunning
        let masteryColor = Color.laPlumaMasteryAccent(colorScheme)
        let running = flowRunning || masteryRunning
        let pillLabel = offline ? "离线" : (flowRunning ? "执行中" : (masteryRunning ? "专精中" : "待命"))
        let statusTint: Color = offline ? .red : (flowRunning ? .green : (masteryRunning ? masteryColor : .secondary))

        HStack(spacing: 6) {
            if offline {
                Image(systemName: "wifi.slash")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.red)
            } else if flowRunning {
                LaPlumaGlyphView(.protocol, size: 15)
                    .foregroundStyle(.green)
            } else if masteryRunning {
                LaPlumaGlyphView(.mastery, size: 15)
                    .foregroundStyle(masteryColor)
            } else {
                Image(systemName: "play.fill")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
            }

            Spacer(minLength: 0)

            HStack(spacing: 5) {
                Circle()
                    .fill(statusTint)
                    .frame(width: 6, height: 6)
                Text(pillLabel)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(statusTint)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(
                (running || offline ? statusTint : Color.laPlumaTertiaryFill)
                    .opacity(running || offline ? 0.14 : 1),
                in: Capsule()
            )
        }
    }

    private var statusTitle: String {
        if !appState.serviceOnline { return "服务离线" }
        if appState.isFlowRunning { return appState.runningTaskTitle }
        if appState.isStartingFlow { return "启动流程中" }
        if appState.isMasteryRunning { return "自动专精中" }
        return "准备就绪"
    }

    private var statusSubtitle: String? {
        if !appState.serviceOnline { return "请检查服务" }
        if appState.isFlowRunning {
            let p = appState.runningStepProgress
            return p.isEmpty ? nil : p
        }
        if appState.isMasteryRunning, let item = appState.snapshot.mastery?.activeItem {
            let lvl = item.startedLevel ?? (item.confirmedLevel + 1)
            return "\(item.operatorName) · M\(lvl)"
        }
        return "更新于 \(appState.lastSnapshotUpdatedAt.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits)))"
    }

    // MARK: - Bottom-Left Activity Tile

    private func activityTint(for tone: ActivityCardTone) -> Color {
        switch tone {
        case .active: return .accentColor
        case .urgent, .stale: return .orange
        case .completed: return .green
        case .idle: return .secondary
        }
    }

    private func activityWatermarkGlyph(for tone: ActivityCardTone) -> PrtsGlyph {
        switch tone {
        case .completed: return .shieldCheck
        case .idle: return .compass
        case .active, .urgent, .stale: return .target
        }
    }

    private func activityTile(width: CGFloat, height: CGFloat) -> some View {
        let activity = appState.snapshot.activity
        let tone = DashboardFormatter.activityTone(activity)
        let tint = activityTint(for: tone)
        let badgeText = DashboardFormatter.formatActivityCompactBadge(activity)
        let progress = DashboardFormatter.activityProgressFraction(activity)
        let completed = activity.completion?.complete == true
        let bannerURL: URL? = activity.isAvailable
            ? LaPlumaClient.activityBannerURL(baseURL: appState.baseURL, code: activity.code, name: activity.name)
            : nil
        let logoURL: URL? = activity.isAvailable
            ? LaPlumaClient.activityLogoURL(baseURL: appState.baseURL, code: activity.code, name: activity.name)
            : nil
        let metaTag: String? = {
            if activity.status == "stale" { return "待刷新" }
            if let endDate = DashboardFormatter.formatActivityEndDate(activity) { return endDate }
            if activity.isAvailable, let code = activity.code?.trimmingCharacters(in: .whitespacesAndNewlines),
               !code.isEmpty, code.count <= 6, code.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }) {
                return code.uppercased()
            }
            return nil
        }()

        return ZStack(alignment: .topTrailing) {
            // Subtle PRTS geometric tactical watermark peeking from upper-right
            LaPlumaGlyphView(activityWatermarkGlyph(for: tone), size: 74)
                .foregroundStyle(tint)
                .opacity(colorScheme == .dark ? (tone == .idle ? 0.08 : 0.11) : (tone == .idle ? 0.05 : 0.065))
                .rotationEffect(.degrees(tone == .idle ? -8 : 10))
                .offset(x: 16, y: -12)
                .allowsHitTesting(false)

            VStack(alignment: .leading, spacing: 0) {
                // Eyebrow Status Pill + Optional End Date
                HStack(spacing: 5) {
                    HStack(spacing: 4.5) {
                        Circle()
                            .fill(tint)
                            .frame(width: 5.5, height: 5.5)
                            .shadow(color: tone == .idle ? .clear : tint.opacity(0.55), radius: 2.5)
                        Text(badgeText)
                            .font(.system(size: 10.5, weight: .semibold))
                            .monospacedDigit()
                            .lineLimit(1)
                    }
                    .foregroundStyle(tone == .idle ? Color.secondary : tint)
                    .padding(.horizontal, 7.5)
                    .padding(.vertical, 3.5)
                    .background(
                        (tone == .idle ? Color.secondary.opacity(colorScheme == .dark ? 0.16 : 0.1) : tint.opacity(colorScheme == .dark ? 0.18 : 0.12)),
                        in: Capsule()
                    )
                    .overlay(
                        Capsule()
                            .strokeBorder(
                                tone == .idle ? LaPlumaPalette.cardBorder(colorScheme) : tint.opacity(colorScheme == .dark ? 0.28 : 0.2),
                                lineWidth: 0.75
                            )
                    )
                    .layoutPriority(1)

                    Spacer(minLength: 2)

                    if let metaTag {
                        Text(metaTag)
                            .font(.system(size: 10, weight: .semibold))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 4)

                // Hero Title / Official Event Logo + Luminous Edge-Lit Progress Rail
                VStack(alignment: .leading, spacing: 6) {
                    let titleFallback = Text(activity.isAvailable ? (activity.name ?? activity.code ?? "进行中") : "暂无活动")
                        .font(.system(size: 16.5, weight: .bold))
                        .tracking(-0.35)
                        .foregroundStyle(activity.isAvailable ? .primary : .secondary)
                        .lineLimit(2)
                        .minimumScaleFactor(0.84)

                    if let logoURL {
                        AsyncImage(url: logoURL) { phase in
                            if case .success(let image) = phase {
                                image
                                    .resizable()
                                    .scaledToFit()
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .frame(height: 36, alignment: .leading)
                                    .shadow(
                                        color: Color.black.opacity(colorScheme == .dark ? 0.55 : 0.32),
                                        radius: colorScheme == .dark ? 5 : 2.5,
                                        y: 1
                                    )
                                    .shadow(
                                        color: colorScheme == .dark ? Color.white.opacity(0.14) : Color.clear,
                                        radius: 1.5
                                    )
                                    .accessibilityLabel(activity.name ?? activity.code ?? "当前活动")
                                    .transition(.opacity.animation(.easeOut(duration: 0.3)))
                            } else {
                                titleFallback
                            }
                        }
                    } else {
                        titleFallback
                    }

                    if let progress {
                        GeometryReader { geo in
                            let fillWidth = max(10, geo.size.width * progress)
                            ZStack(alignment: .leading) {
                                Capsule()
                                    .fill(colorScheme == .dark ? Color.white.opacity(0.095) : Color.black.opacity(0.075))
                                Capsule()
                                    .fill(
                                        LinearGradient(
                                            colors: [tint.opacity(0.42), tint],
                                            startPoint: .leading,
                                            endPoint: .trailing
                                        )
                                    )
                                    .frame(width: fillWidth)
                                    .overlay(alignment: .trailing) {
                                        Capsule()
                                            .fill(Color.white.opacity(colorScheme == .dark ? 0.75 : 0.85))
                                            .frame(width: 6, height: 4.5)
                                            .shadow(color: tint.opacity(0.8), radius: 3)
                                    }
                            }
                        }
                        .frame(height: 5)
                    } else if !activity.isAvailable {
                        Text(activity.status == "unavailable" ? "请检查活动数据" : "长草期可刷取常规材料")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 4)

                // Bottom Action Anchor
                if activity.isAvailable {
                    Button {
                        appState.pendingCombatActivityPrefill = true
                        appState.selectedTab = .combat
                    } label: {
                        HStack(spacing: 5) {
                            if completed {
                                Image(systemName: "checkmark.circle")
                                    .font(.system(size: 12.5, weight: .semibold))
                            } else {
                                LaPlumaGlyphView(.target, size: 13.5)
                            }
                            Text(completed ? "活动已通关" : "打当前活动")
                                .lineLimit(1)
                        }
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(tint)
                        .frame(maxWidth: .infinity)
                        .frame(height: 26)
                    }
                    .buttonStyle(.glass)
                    .tint(tint)
                } else {
                    Button {
                        appState.selectedTab = .combat
                    } label: {
                        HStack(spacing: 5) {
                            LaPlumaGlyphView(.combat, size: 13)
                            Text("前往作业")
                                .lineLimit(1)
                        }
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 26)
                    }
                    .buttonStyle(.glass)
                }
            }
            .padding(12)
        }
        .frame(width: width, height: height, alignment: .topLeading)
        .background {
            let cardBase = LaPlumaPalette.cardFill(colorScheme)
            ZStack {
                cardBase
                if let bannerURL {
                    Color.clear
                        .overlay(alignment: .topTrailing) {
                            AsyncImage(url: bannerURL) { phase in
                                if case .success(let image) = phase {
                                    ZStack {
                                        image
                                            .resizable()
                                            .scaledToFill()
                                            .frame(width: width, height: height, alignment: .topTrailing)
                                            .scaleEffect(1.22, anchor: .topTrailing)
                                            .saturation(colorScheme == .dark ? 1.12 : 1.08)
                                            .opacity(colorScheme == .dark ? 0.24 : 0.16)
                                        LinearGradient(
                                            colors: [
                                                cardBase.opacity(colorScheme == .dark ? 0.42 : 0.48),
                                                cardBase.opacity(colorScheme == .dark ? 0.56 : 0.62),
                                                cardBase.opacity(colorScheme == .dark ? 0.92 : 0.94)
                                            ],
                                            startPoint: .topTrailing,
                                            endPoint: .bottomLeading
                                        )
                                    }
                                    .transition(.opacity.animation(.easeOut(duration: 0.35)))
                                }
                            }
                        }
                        .clipped()
                        .allowsHitTesting(false)
                }
                if tone != .idle {
                    RadialGradient(
                        colors: [tint.opacity(colorScheme == .dark ? 0.16 : 0.10), .clear],
                        center: .topLeading,
                        startRadius: 2,
                        endRadius: 150
                    )
                    RadialGradient(
                        colors: [tint.opacity(colorScheme == .dark ? 0.08 : 0.05), .clear],
                        center: .bottomTrailing,
                        startRadius: 2,
                        endRadius: 110
                    )
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(
                    tone == .idle ? LaPlumaPalette.cardBorder(colorScheme) : tint.opacity(colorScheme == .dark ? 0.18 : 0.14),
                    lineWidth: 1
                )
        )
        .shadow(
            color: Color.black.opacity(colorScheme == .dark ? 0.28 : 0.06),
            radius: 12,
            y: 5
        )
    }

    // MARK: - Training & Drops Summaries

    private var summariesSection: some View {
        #if os(macOS)
        HStack(alignment: .top, spacing: LaPlumaMetrics.sectionGap) {
            trainingSummaryCard
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            dropsSummaryCard
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .fixedSize(horizontal: false, vertical: true)
        #else
        VStack(spacing: 12) {
            trainingSummaryCard
            dropsSummaryCard
        }
        #endif
    }

    private var trainingSummaryCard: some View {
        summaryCard(
            title: "养成摘要",
            icon: PrtsGlyph.target.assetName,
            tint: .accentColor,
            count: appState.snapshot.trainingQueue.count,
            unit: "培养目标",
            onTap: { appState.openMore(.training) }
        ) {
            if appState.snapshot.trainingQueue.isEmpty {
                Text("暂无目标")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                GeometryReader { geo in
                    let totalContentWidth = CGFloat(appState.snapshot.trainingQueue.count) * 54 - 10
                    let overflows = totalContentWidth > geo.size.width + 2
                    HStack(spacing: 10) {
                        ForEach(appState.snapshot.trainingQueue) { item in
                            VStack(spacing: 4) {
                                operatorAvatar(item.resolvedOperatorID, fallback: item.resolvedName)
                                Text(item.resolvedName)
                                    .font(.system(size: 10, weight: .medium))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            .frame(width: 44)
                        }
                    }
                    .frame(width: geo.size.width, height: 62, alignment: .leading)
                    .clipped()
                    .mask {
                        if overflows {
                            LinearGradient(
                                stops: [
                                    .init(color: .black, location: 0),
                                    .init(color: .black, location: 0.84),
                                    .init(color: .clear, location: 1),
                                ],
                                startPoint: .leading,
                                endPoint: .trailing
                            )
                        } else {
                            Color.black
                        }
                    }
                }
                .frame(maxWidth: .infinity)
                .frame(height: 62)
                .clipped()
            }
        }
    }

    #if os(macOS)
    private func launchShortcutButton(glyph: PrtsGlyph, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            LaPlumaGlyphView(glyph, size: 13.5)
                .foregroundStyle(.secondary)
                .frame(width: 28, height: 28)
                .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .circle)
        .overlay { Circle().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1) }
        .help(help)
        .accessibilityLabel(help)
    }

    private struct DashboardFeedItem: Identifiable {
        let id: String
        let category: String
        let tone: Color
        let headline: String
        let meta: String?
        let timeLabel: String
        let isLive: Bool
        let stage: String?
        let drops: [DropItemSummary]
        let destination: DesktopNavItem
    }

    private var dashboardFeedItems: [DashboardFeedItem] {
        var list: [DashboardFeedItem] = []

        if appState.isFlowRunning {
            let p = appState.runningStepProgress
            list.append(DashboardFeedItem(
                id: "live-run",
                category: "执行中",
                tone: .green,
                headline: appState.runningTaskTitle,
                meta: p.isEmpty ? "正在执行任务" : "进度 \(p)",
                timeLabel: "实时",
                isLive: true,
                stage: nil,
                drops: [],
                destination: .logs
            ))
        }

        if appState.isMasteryRunning, let active = appState.snapshot.mastery?.activeItem {
            let lvl = active.startedLevel ?? (active.confirmedLevel + 1)
            list.append(DashboardFeedItem(
                id: "live-mastery",
                category: "自动专精",
                tone: Color.laPlumaMasteryAccent(colorScheme),
                headline: "\(active.operatorName) 专精 \(lvl)",
                meta: active.skillName.isEmpty ? "训练室托管中" : active.skillName,
                timeLabel: "实时",
                isLive: true,
                stage: nil,
                drops: [],
                destination: .training
            ))
        }

        let sched = appState.snapshot.execution
        if !sched.isRunning, let lastMsg = sched.lastMessage, !lastMsg.isEmpty {
            list.append(DashboardFeedItem(
                id: "sched-last",
                category: "自动化",
                tone: .accentColor,
                headline: sched.lastTaskName ?? "最近自动流程",
                meta: lastMsg,
                timeLabel: shortTimeLabel(sched.completedAt),
                isLive: false,
                stage: nil,
                drops: [],
                destination: .automation
            ))
        }

        for record in appState.snapshot.todayDrops.reversed().prefix(16) {
            list.append(DashboardFeedItem(
                id: "drop-\(record.id)",
                category: "掉落",
                tone: .blue,
                headline: record.resolvedStage,
                meta: record.resolvedItems.isEmpty ? "完成作战" : nil,
                timeLabel: "今日",
                isLive: false,
                stage: record.resolvedStage,
                drops: Array(record.resolvedItems.prefix(4)),
                destination: .statistics
            ))
        }

        return list
    }

    private func shortTimeLabel(_ raw: String?) -> String {
        guard let raw, !raw.isEmpty else { return "今日" }
        if let tIdx = raw.firstIndex(of: "T") {
            let after = raw[raw.index(after: tIdx)...]
            return String(after.prefix(5))
        }
        if raw.count >= 16, raw[raw.index(raw.startIndex, offsetBy: 10)] == " " {
            let start = raw.index(raw.startIndex, offsetBy: 11)
            return String(raw[start..<raw.index(start, offsetBy: 5)])
        }
        return String(raw.prefix(5))
    }

    private var todayFeedCard: some View {
        let items = dashboardFeedItems
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                LaPlumaGlyphView(.packageOpen, size: 16)
                    .foregroundStyle(.blue)
                    .frame(width: 28, height: 28)
                    .background(Color.blue.opacity(0.14), in: Circle())
                Text("今日动态")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.primary)
                if !items.isEmpty {
                    Text("\(items.count) 条")
                        .font(.system(size: 10.5, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Color.laPlumaTertiaryFill, in: Capsule())
                }
                Spacer()
                Button {
                    appState.activeDesktopNav = .statistics
                } label: {
                    HStack(spacing: 3) {
                        Text("查看全部")
                            .font(.caption.weight(.medium))
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10, weight: .semibold))
                    }
                    .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }

            if items.isEmpty {
                Spacer(minLength: 0)
                HStack(spacing: 8) {
                    Text("0")
                        .font(.system(size: 28, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(.blue)
                    Text("今日暂无运行或掉落动态")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            } else {
                ScrollView {
                    VStack(spacing: 6) {
                        ForEach(items) { item in
                            Button {
                                appState.activeDesktopNav = item.destination
                            } label: {
                                HStack(spacing: 8) {
                                    HStack(spacing: 4) {
                                        if item.isLive {
                                            Circle()
                                                .fill(item.tone)
                                                .frame(width: 6, height: 6)
                                        }
                                        Text(item.timeLabel)
                                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                                            .foregroundStyle(item.isLive ? item.tone : .secondary)
                                    }
                                    .frame(width: 44, alignment: .leading)

                                    Text(item.category)
                                        .font(.system(size: 10, weight: .semibold))
                                        .foregroundStyle(item.tone)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(item.tone.opacity(0.14), in: Capsule())

                                    if let stage = item.stage {
                                        Text(stage)
                                            .font(.system(size: 11, weight: .bold, design: .rounded))
                                            .foregroundStyle(.primary)
                                            .lineLimit(1)
                                        if !item.drops.isEmpty {
                                            HStack(spacing: 4) {
                                                ForEach(item.drops) { drop in
                                                    dropIcon(drop)
                                                }
                                            }
                                        } else if let meta = item.meta {
                                            Text(meta)
                                                .font(.caption2)
                                                .foregroundStyle(.secondary)
                                                .lineLimit(1)
                                        }
                                    } else {
                                        Text(item.headline)
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(.primary)
                                            .lineLimit(1)
                                        if let meta = item.meta, !meta.isEmpty {
                                            Text(meta)
                                                .font(.caption2)
                                                .foregroundStyle(.secondary)
                                                .lineLimit(1)
                                        }
                                    }

                                    Spacer(minLength: 0)

                                    Image(systemName: "chevron.right")
                                        .font(.system(size: 10, weight: .semibold))
                                        .foregroundStyle(.tertiary)
                                }
                                .padding(.horizontal, 9)
                                .padding(.vertical, 5.5)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.55), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .scrollIndicators(.never)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
        .shadow(
            color: Color.black.opacity(colorScheme == .dark ? 0.28 : 0.06),
            radius: 12,
            y: 5
        )
    }
    #endif

    private var dropsSummaryCard: some View {
        summaryCard(
            title: "今日掉落摘要",
            icon: PrtsGlyph.packageOpen.assetName,
            tint: .blue,
            count: appState.snapshot.todayDrops.count,
            unit: "掉落记录",
            onTap: { appState.openMore(.statistics) }
        ) {
            let recentDrops = Array(appState.snapshot.todayDrops.reversed().prefix(3))
            if recentDrops.isEmpty {
                Text("暂无掉落")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(recentDrops) { record in
                        HStack(alignment: .center, spacing: 6) {
                            Text(record.resolvedStage)
                                .font(.system(size: 10.5, weight: .bold, design: .rounded))
                                .foregroundStyle(Color.accentColor)
                                .lineLimit(1)
                                .truncationMode(.tail)
                                .frame(width: 56, alignment: .center)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 2.5)
                                .background(Color.accentColor.opacity(0.12), in: Capsule())
                            if record.resolvedItems.isEmpty {
                                Text("暂无材料明细")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            } else {
                                HStack(alignment: .center, spacing: 5) {
                                    ForEach(Array(record.resolvedItems.prefix(4))) { drop in
                                        dropIcon(drop)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func summaryCard<Content: View>(
        title: String,
        icon: String,
        tint: Color,
        count: Int,
        unit: String,
        onTap: @escaping () -> Void,
        @ViewBuilder content: () -> Content
    ) -> some View {
        Button(action: onTap) {
            #if os(macOS)
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 16 : 13, weight: .semibold)
                        .foregroundStyle(tint)
                        .frame(width: 28, height: 28)
                        .background(tint.opacity(0.14), in: Circle())
                    Text(title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.primary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.tertiary)
                }

                Spacer(minLength: 6)

                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(verbatim: "\(count)")
                            .font(.system(size: 26, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(tint)
                        Text(unit)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    .fixedSize(horizontal: true, vertical: false)
                    content()
                    Spacer(minLength: 0)
                }

                Spacer(minLength: 6)
            }
            .padding(.horizontal, LaPlumaMetrics.cardPadding)
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: LaPlumaMetrics.cardCornerRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: LaPlumaMetrics.cardCornerRadius, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
            )
            #else
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 16 : 13, weight: .semibold)
                        .foregroundStyle(tint)
                        .frame(width: 28, height: 28)
                        .background(tint.opacity(0.14), in: Circle())
                    Text(title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.primary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.tertiary)
                }

                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(verbatim: "\(count)")
                            .font(.system(size: 26, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(tint)
                        Text(unit)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    .fixedSize(horizontal: true, vertical: false)
                    content()
                    Spacer(minLength: 0)
                }
            }
            .padding(LaPlumaMetrics.cardPadding)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: LaPlumaMetrics.cardCornerRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: LaPlumaMetrics.cardCornerRadius, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
            )
            #endif
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var toolbarAccountAvatar: some View {
        ZStack(alignment: .bottomTrailing) {
            if let charID = appState.snapshot.skland.profile?.resolvedAvatarCharID,
               let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: charID) {
                AsyncImage(url: url) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    } else {
                        Image(systemName: "person.crop.circle.fill")
                            .foregroundStyle(Color.accentColor)
                    }
                }
                .frame(width: 28, height: 28)
                .clipShape(Circle())
            } else {
                Image(systemName: "person.crop.circle.fill")
                    .font(.system(size: 20))
                    .foregroundStyle(appState.serviceOnline ? Color.accentColor : Color.orange)
            }
            Circle()
                .fill(appState.serviceOnline ? Color.green : Color.orange)
                .frame(width: 8, height: 8)
                .overlay(Circle().stroke(Color.laPlumaSystemBackground, lineWidth: 1.5))
                .offset(x: 1, y: 1)
        }
    }

    @ViewBuilder
    private func operatorAvatar(_ id: String?, fallback: String) -> some View {
        if let id, let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: id) {
            AsyncImage(url: url) { phase in
                if let img = phase.image {
                    img.resizable().scaledToFill()
                } else {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(Color.laPlumaTertiaryFill)
                        .overlay(Text(String(fallback.prefix(1))).font(.caption.bold()))
                }
            }
            .frame(width: 44, height: 44)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else {
            RoundedRectangle(cornerRadius: 12)
                .fill(Color.laPlumaTertiaryFill)
                .frame(width: 44, height: 44)
                .overlay { Text(String(fallback.prefix(1))).font(.caption.bold()) }
        }
    }

    private func formatDropBadgeCount(_ count: Int) -> String {
        if count >= 10_000 {
            let wan = Double(count) / 10_000.0
            return wan.truncatingRemainder(dividingBy: 1) < 0.05
                ? "×\(Int(wan))w"
                : "×\(wan.formatted(.number.precision(.fractionLength(1))))w"
        }
        return "×\(count)"
    }

    @ViewBuilder
    private func dropFallbackView(for name: String) -> some View {
        let lower = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if lower == "furni" || lower == "furn" || lower == "furniture" || name == "家具" {
            Image(systemName: "sofa.fill")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(.secondary)
        } else {
            let label = lower == "furn_part" ? "零件" : String(name.prefix(2))
            Text(label)
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    private func dropIcon(_ drop: DropItemSummary) -> some View {
        RoundedRectangle(cornerRadius: 11, style: .continuous)
            .fill(LaPlumaPalette.cardMutedFill(colorScheme))
            .overlay {
                if let iconId = drop.iconId, let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconId) {
                    AsyncImage(url: url) { phase in
                        if let img = phase.image {
                            img.resizable().scaledToFit()
                        } else {
                            dropFallbackView(for: drop.name)
                        }
                    }
                    .padding(3)
                } else {
                    dropFallbackView(for: drop.name)
                }
            }
            .overlay {
                RoundedRectangle(cornerRadius: 11)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 0.75)
            }
            .overlay(alignment: .bottomTrailing) {
                Text(verbatim: formatDropBadgeCount(drop.count))
                    .font(.system(size: 8.5, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .lineLimit(1)
                    .fixedSize()
                    .foregroundStyle(.white)
                    .padding(.horizontal, 3.5)
                    .padding(.vertical, 1)
                    .background(Color.black.opacity(0.78), in: .rect(cornerRadius: 5))
                    .padding(2)
            }
            .frame(width: 40, height: 40)
            .accessibilityLabel("\(drop.name) 数量 \(drop.count)")
    }
}
