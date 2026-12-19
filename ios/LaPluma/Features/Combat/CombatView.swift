import Combine
import LaPlumaCore
import SwiftUI

struct CombatView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum Mode: String, CaseIterable, Identifiable {
        case copilot = "普通作业"
        case sss = "保全派驻"
        case paradox = "悖论模拟"
        var id: String { rawValue }
    }

    private enum PreviewPayload: Equatable {
        case single(SingleCopilotDetail)
        case set(CopilotSetPlan)

        var setId: String? {
            if case .set(let plan) = self { return plan.setId }
            return nil
        }
    }

    // Persisted server-synced combat-tasks config
    @State private var config = CombatUserConfig()
    @State private var configLoaded = false
    @State private var saveTask: Task<Void, Never>?

    // Mode & independent inputs
    @State private var mode: Mode = .copilot
    @State private var paradoxSearchQuery = ""

    // Preview, search & activity candidates
    @State private var preview: PreviewPayload?
    @State private var selectedSetIndexes: Set<Int> = []
    @State private var isLoadingPreview = false
    @State private var isSearchingCopilot = false
    @State private var copilotSearchResult: CopilotSearchResponse?
    @State private var isSearchingParadox = false
    @State private var paradoxSearchResult: ParadoxSearchResponse?
    @State private var activitySets: [ActivityCopilotCandidate] = []
    @State private var activityPreflight: ActivityPreflightInfo?
    @State private var activityPrefillSetId: String?
    @State private var activityFallbackReady = false

    // Execution, manual set & UI state
    @State private var isLaunching = false
    @State private var isResettingProgress = false
    @State private var showResetConfirm = false
    @State private var showSettingsSheet = false
    @State private var waitingManualRunId: String?
    @State private var waitingManualNextIndex: Int?
    @State private var localSetResults: [AgentRunTaskResult] = []
    @State private var liveClock = Date()
    @State private var hapticTrigger = false

    private let elapsedTimer = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    // MARK: - Computed Bindings & Derived Run State

    private var copilotInputBinding: Binding<String> {
        Binding(
            get: { config.taskInputs["copilot"] ?? "" },
            set: { newVal in
                config.taskInputs["copilot"] = newVal
                activityPrefillSetId = nil
                activityFallbackReady = false
                copilotSearchResult = nil
                preview = nil
                scheduleConfigSave()
            }
        )
    }

    private var sssInputBinding: Binding<String> {
        Binding(
            get: { config.taskInputs["ssscopilot"] ?? "" },
            set: { newVal in
                config.taskInputs["ssscopilot"] = newVal
                scheduleConfigSave()
            }
        )
    }

    private var paradoxInputBinding: Binding<String> {
        Binding(
            get: { config.taskInputs["paradoxcopilot"] ?? "" },
            set: { newVal in
                config.taskInputs["paradoxcopilot"] = newVal
                scheduleConfigSave()
            }
        )
    }

    private var currentRun: AgentRun? { appState.snapshot.currentRun.run }

    private var isManualWaiting: Bool {
        if waitingManualRunId != nil { return true }
        return currentRun?.operationId == "run_copilot_set_manual" && currentRun?.state == "waiting"
    }

    private var activeManualRunId: String? {
        waitingManualRunId ?? (currentRun?.operationId == "run_copilot_set_manual" ? currentRun?.runId : nil)
    }

    private var isCombatBusy: Bool {
        isLaunching || appState.isFlowRunning
    }

    private var runBelongsToPreviewSet: Bool {
        guard let run = currentRun, case .set(let plan) = preview else { return false }
        if let rSet = run.progress?.setId, rSet == plan.setId { return true }
        if run.progress?.setId == nil,
           run.operationId == "run_current_activity_copilots",
           activityPrefillSetId == plan.setId
        {
            return true
        }
        return false
    }

    // MARK: - Body

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    Picker("作业模式", selection: $mode) {
                        ForEach(Mode.allCases) { m in
                            Text(m.rawValue).tag(m)
                        }
                    }
                    .pickerStyle(.segmented)

                    if appState.isFlowRunning || isManualWaiting {
                        liveExecutionProgressCard
                    }

                    switch mode {
                    case .copilot:
                        copilotWorkspace
                    case .sss:
                        sssWorkspace
                    case .paradox:
                        paradoxWorkspace
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("作业")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showSettingsSheet = true
                    } label: {
                        Image(systemName: "slider.horizontal.3")
                            .font(.system(size: 15, weight: .medium))
                    }
                    .accessibilityLabel("执行设置")
                }
            }
            .sheet(isPresented: $showSettingsSheet) {
                CombatSettingsSheet(config: $config) {
                    scheduleConfigSave()
                    if case .set(let plan) = preview {
                        Task { await loadSetPreview(setId: plan.setId, preserveActivityFlag: true) }
                    }
                }
                .scrollIndicators(.hidden)
            }
            .confirmationDialog(
                "重置作业集进度？",
                isPresented: $showResetConfirm,
                titleVisibility: .visible
            ) {
                Button("确认重置", role: .destructive) {
                    Task { await resetCurrentSetProgress() }
                }
                Button("取消", role: .cancel) {}
            } message: {
                Text("已记录的通关进度会被清除，下次将从第一关重新开始。")
            }
            .task {
                await loadInitialData()
            }
            .onChange(of: appState.pendingCombatActivityPrefill) { _, shouldPrefill in
                if shouldPrefill {
                    appState.pendingCombatActivityPrefill = false
                    Task { await handleActivityPrefill() }
                }
            }
            .onChange(of: currentRun?.runId) { _, _ in
                syncManualWaitingFromRun()
            }
            .onChange(of: currentRun?.state) { _, _ in
                syncManualWaitingFromRun()
            }
            .onReceive(elapsedTimer) { now in
                if appState.isFlowRunning {
                    liveClock = now
                }
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    // MARK: - Live Execution Progress Card (Parity with Web CombatExecutionProgress)

    private var liveExecutionProgressCard: some View {
        let run = currentRun
        let prog = run?.progress
        let step = prog?.currentStep ?? appState.snapshot.execution.currentStep
        let total = prog?.totalSteps ?? appState.snapshot.execution.totalSteps
        let stage = prog?.currentStage?.trimmingCharacters(in: .whitespacesAndNewlines)
        let runMode = prog?.currentMode
        let isStopping = run?.state == "stopping"
        let elapsedText = formatElapsed(since: run?.startedAt)

        return LaPlumaCard(cornerRadius: 18, padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    Circle()
                        .fill(isManualWaiting ? Color.accentColor : (isStopping ? Color.orange : Color.green))
                        .frame(width: 8, height: 8)

                    VStack(alignment: .leading, spacing: 2) {
                        if isManualWaiting {
                            Text("手动作业集等待继续")
                                .font(.system(size: 14, weight: .bold))
                        } else if let step, step > 0 {
                            Text("\(isStopping ? "正在停止" : "正在执行") 第 \(step)\(total.map { " / \($0)" } ?? "") 项")
                                .font(.system(size: 14, weight: .bold).monospacedDigit())
                        } else {
                            Text(isStopping ? "正在停止" : appState.runningTaskTitle)
                                .font(.system(size: 14, weight: .bold))
                        }

                        if let elapsedText, !isManualWaiting {
                            Text("已用时 \(elapsedText)")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }

                    Spacer()

                    if appState.isFlowRunning && !isManualWaiting {
                        Button {
                            hapticTrigger.toggle()
                            Task { await appState.stopCurrentTask() }
                        } label: {
                            Label("停止", systemImage: "stop.fill")
                                .font(.system(size: 12.5, weight: .semibold))
                                .padding(.horizontal, 10)
                                .frame(height: 28)
                        }
                        .buttonStyle(.glassProminent)
                        .tint(.red)
                    }
                }

                if (stage?.isEmpty == false) || (runMode?.isEmpty == false) {
                    HStack(spacing: 7) {
                        if let stage, !stage.isEmpty {
                            Text("关卡 \(stage)")
                                .font(.system(size: 13.5, weight: .semibold))
                        }
                        if let runMode, !runMode.isEmpty {
                            let isRaid = runMode == "raid"
                            LaPlumaBadge(
                                text: isRaid ? "突袭模式" : "普通模式",
                                tint: isRaid ? .orange : .accentColor
                            )
                        }
                    }
                }

                if let msg = prog?.message,
                   !msg.isEmpty,
                   msg != "正在执行作业集",
                   msg != "准备执行"
                {
                    Text(msg)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }

                if isManualWaiting {
                    Divider()
                    VStack(alignment: .leading, spacing: 8) {
                        if let nextItem = currentManualNextItem {
                            HStack {
                                LaPlumaBadge(text: "下一关", tint: .accentColor)
                                Text(nextItem.name)
                                    .font(.system(size: 13.5, weight: .semibold))
                                Spacer()
                                Text(nextItem.uri)
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(.secondary)
                            }
                        }
                        Text("请在游戏中进入下一关界面后点击继续")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        HStack(spacing: 10) {
                            Button {
                                hapticTrigger.toggle()
                                Task { await continueManualSet() }
                            } label: {
                                Text(isLaunching ? "执行中…" : "开始下一关")
                                    .font(.system(size: 13, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 30)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(isLaunching || !appState.serviceOnline)

                            Button("取消") {
                                hapticTrigger.toggle()
                                Task { await cancelManualSet() }
                            }
                            .font(.system(size: 13, weight: .semibold))
                            .frame(height: 30)
                            .buttonStyle(.glass)
                            .disabled(isLaunching)
                        }
                    }
                }
            }
        }
    }

    private var currentManualNextItem: CopilotSetPlanItem? {
        guard case .set(let plan) = preview else { return nil }
        let idx = waitingManualNextIndex ?? currentRun?.progress?.nextItemIndex ?? selectedSetIndexes.sorted().first ?? 0
        guard idx >= 0, idx < plan.items.count else { return plan.items.first }
        return plan.items[idx]
    }

    // MARK: - 1. Normal Copilot Workspace

    private var copilotWorkspace: some View {
        VStack(spacing: 14) {
            copilotCommandCard

            if let results = copilotSearchResult, !results.copilots.isEmpty {
                copilotSearchResultsCard(results)
            } else if case .set(let plan) = preview {
                copilotSetCard(plan)
            } else if case .single(let detail) = preview {
                singleCopilotCard(detail)
            }

            if appState.snapshot.activity.isAvailable {
                currentActivityCard
            }

            if preview == nil && copilotSearchResult == nil {
                supportedInputFormatsCard
            }
        }
    }

    private var copilotCommandCard: some View {
        let rawInput = config.taskInputs["copilot"] ?? ""
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let isLink = CopilotInputHelper.isLinkOrPathInput(rawInput)
        let adv = config.advancedParams.copilot

        return LaPlumaSectionCard(
            icon: PrtsGlyph.combat.assetName,
            title: "自动战斗作业",
            subtitle: "支持神秘代码、作业集链接或关卡名",
            tint: .accentColor
        ) {
            LaPlumaBadge(
                text: "\(adv.raidMode.label) · \(adv.loopTimesInt)次",
                tint: adv.raidMode == .normal ? .accentColor : .orange
            )
        } bodyContent: {
            VStack(alignment: .leading, spacing: 11) {
                HStack(spacing: 8) {
                    Image(systemName: isLink ? "link" : "magnifyingglass")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(.secondary)
                    TextField("输入作业链接或关卡名（如 EX-8）", text: copilotInputBinding)
                        .font(.system(size: 14, design: isLink ? .monospaced : .default))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.search)
                        .onSubmit { Task { await handleCopilotSubmit() } }
                    if !rawInput.isEmpty {
                        Button {
                            copilotInputBinding.wrappedValue = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                )

                // Quick stage chips
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 7) {
                        let quickStages = appState.snapshot.openStages.map(\.stage) + ["1-7", "CE-6", "LS-6", "AP-5"]
                        ForEach(Array(NSOrderedSet(array: quickStages).compactMap { $0 as? String }.prefix(7)), id: \.self) { st in
                            Button(st) {
                                copilotInputBinding.wrappedValue = st
                                Task { await runCopilotSearch(query: st) }
                            }
                            .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                            .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                            .buttonStyle(.plain)
                        }
                    }
                }

                // Compact synced settings summary strip -> opens native Form sheet
                Button {
                    showSettingsSheet = true
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "slider.horizontal.3")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(Color.accentColor)
                        Text(settingsSummaryLine)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Text("设置")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Color.accentColor)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(.tertiary)
                    }
                    .padding(.horizontal, 11)
                    .padding(.vertical, 8.5)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                }
                .buttonStyle(.plain)

                if activityFallbackReady {
                    HStack(spacing: 8) {
                        Image(systemName: "info.circle.fill")
                            .foregroundStyle(.orange)
                        Text("当前活动没有匹配的作业集，点击“立即执行”将按活动关卡逐关运行。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.orange.opacity(0.11), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                HStack(spacing: 10) {
                    Button {
                        Task { await handleCopilotSubmit() }
                    } label: {
                        HStack(spacing: 6) {
                            if isLoadingPreview || isSearchingCopilot {
                                ProgressView().scaleEffect(0.75)
                            } else {
                                Image(systemName: isLink ? "eye" : "magnifyingglass")
                                    .font(.system(size: 13, weight: .semibold))
                            }
                            Text(isLink ? (isLoadingPreview ? "预览中…" : "预览") : (isSearchingCopilot ? "搜索中…" : "搜索"))
                                .font(.system(size: 13.5, weight: .semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 32)
                    }
                    .buttonStyle(.glass)
                    .disabled(trimmed.isEmpty || isLoadingPreview || isSearchingCopilot)

                    if appState.isFlowRunning && !isManualWaiting {
                        Button {
                            hapticTrigger.toggle()
                            Task { await appState.stopCurrentTask() }
                        } label: {
                            Label("终止执行", systemImage: "stop.fill")
                                .font(.system(size: 13.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 32)
                        }
                        .buttonStyle(.glassProminent)
                        .tint(.red)
                    } else {
                        Button {
                            hapticTrigger.toggle()
                            Task { await executeCurrentCopilot() }
                        } label: {
                            Label(isLaunching ? "启动中…" : "立即执行", systemImage: "play.fill")
                                .font(.system(size: 13.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 32)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled((trimmed.isEmpty && !activityFallbackReady) || isLaunching || isManualWaiting || !appState.serviceOnline)
                    }
                }
            }
        }
    }

    private var settingsSummaryLine: String {
        let adv = config.advancedParams.copilot
        var parts = [
            config.copilotFormationMode.label,
            adv.raidMode.label,
            config.setExecutionMode.label,
        ]
        if adv.supportUsageEnum != .none {
            parts.append(adv.supportName.isEmpty ? adv.supportUsageEnum.label : "助战:\(adv.supportName)")
        }
        if adv.useSanityPotion { parts.append("理智药") }
        return parts.joined(separator: " · ")
    }

    // MARK: - Search Results Card

    private func copilotSearchResultsCard(_ result: CopilotSearchResponse) -> some View {
        LaPlumaSectionCard(
            icon: "list.bullet",
            title: "搜索结果",
            subtitle: result.stage.map { "关卡 \($0) · 点击预览详情与干员" } ?? "点击作业预览详情",
            tint: .accentColor
        ) {
            Button("关闭") { copilotSearchResult = nil }
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(.secondary)
                .buttonStyle(.plain)
        } bodyContent: {
            VStack(spacing: 8) {
                ForEach(Array(result.copilots.enumerated()), id: \.element.id) { idx, entry in
                    let isRec = result.recommended?.uri == entry.uri || (result.recommended == nil && idx == 0)
                    HStack(spacing: 10) {
                        Button {
                            Task { await applyAndPreviewURI(entry.uri) }
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(entry.displayTitle)
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .foregroundStyle(.primary)
                                    .multilineTextAlignment(.leading)
                                    .lineLimit(2)
                                HStack(spacing: 6) {
                                    Text(entry.uri)
                                        .font(.system(size: 11, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                    LaPlumaBadge(
                                        text: entry.difficultyLabel,
                                        tint: entry.difficultyLabel.contains("突袭") ? .orange : .accentColor
                                    )
                                    if isRec {
                                        LaPlumaBadge(text: "推荐", tint: .green)
                                    }
                                    if let views = entry.views {
                                        Label("\(views)", systemImage: "eye")
                                            .font(.system(size: 10.5))
                                            .foregroundStyle(.secondary)
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.plain)

                        Button {
                            hapticTrigger.toggle()
                            Task { await executeSingleURI(entry.uri, title: entry.displayTitle) }
                        } label: {
                            Text("执行")
                                .font(.system(size: 12, weight: .semibold))
                                .padding(.horizontal, 10)
                                .frame(height: 28)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isCombatBusy || !appState.serviceOnline)
                    }
                    .padding(10)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            }
        }
    }

    // MARK: - Single Copilot Detail Preview Card

    private func singleCopilotCard(_ detail: SingleCopilotDetail) -> some View {
        LaPlumaSectionCard(
            icon: "doc.text",
            title: "单个作业",
            subtitle: detail.uri,
            tint: .accentColor
        ) {
            HStack(spacing: 8) {
                LaPlumaBadge(
                    text: detail.difficultyLabel,
                    tint: detail.difficultyLabel.contains("突袭") ? .orange : .accentColor
                )
                Button("清除") { preview = nil }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .buttonStyle(.plain)
            }
        } bodyContent: {
            VStack(alignment: .leading, spacing: 11) {
                Text(detail.title)
                    .font(.system(size: 15, weight: .bold))

                HStack(spacing: 12) {
                    if let stage = detail.stage, !stage.isEmpty {
                        metricPill(label: "关卡", value: stage)
                    }
                    metricPill(label: "干员", value: "\(detail.operators.count) 名")
                    metricPill(label: "编号", value: "#\(detail.id)")
                }

                if !detail.operators.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("所需干员")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        CombatFlowWrapLayout(horizontalSpacing: 6, verticalSpacing: 6) {
                            ForEach(Array(detail.operators.prefix(16).enumerated()), id: \.offset) { _, op in
                                Text(op)
                                    .font(.system(size: 11.5, weight: .medium))
                                    .padding(.horizontal, 8.5)
                                    .padding(.vertical, 4)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                    .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                            }
                            if detail.operators.count > 16 {
                                Text("+\(detail.operators.count - 16)")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                            }
                        }
                    }
                }

                if let notes = detail.details, !notes.isEmpty {
                    Text(notes)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(4)
                        .padding(9)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
            }
        }
    }

    // MARK: - Copilot Set Plan & Checklist Card (Full Web Parity)

    private func copilotSetCard(_ plan: CopilotSetPlan) -> some View {
        let total = plan.items.count
        let liveResults = runBelongsToPreviewSet ? (currentRun?.allTaskResults ?? []) : localSetResults
        let completedCount = total - selectedSetIndexes.count
        let failedCount = liveResults.filter { $0.status == "failed" }.count
        let pendingCount = selectedSetIndexes.count
        let percent = total > 0 ? Int((Double(completedCount) / Double(total) * 100).rounded()) : 0
        let sortedSelected = selectedSetIndexes.sorted()
        let navHint = setNavigationHint(plan: plan, selectedIndexes: sortedSelected)
        let activeItem = sortedSelected.first.flatMap { $0 < plan.items.count ? plan.items[$0] : nil } ?? plan.items.first

        return LaPlumaSectionCard(
            icon: "checklist",
            title: plan.name,
            subtitle: "prts://s\(plan.setId) · 已选 \(pendingCount)/\(total)",
            tint: .accentColor
        ) {
            HStack(spacing: 10) {
                Button(isResettingProgress ? "重置中" : "重置") {
                    showResetConfirm = true
                }
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.secondary)
                .disabled(isCombatBusy || isResettingProgress)
                .buttonStyle(.plain)

                Button(selectedSetIndexes.count == total ? "清空" : "全选") {
                    let next: Set<Int> = selectedSetIndexes.count == total ? [] : Set(0..<total)
                    applySetSelection(next, setId: plan.setId)
                }
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color.accentColor)
                .disabled(isCombatBusy)
                .buttonStyle(.plain)

                Button {
                    preview = nil
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
        } bodyContent: {
            VStack(alignment: .leading, spacing: 11) {
                // Progress summary & bar
                HStack(spacing: 7) {
                    LaPlumaBadge(text: "待 \(pendingCount)", tint: .accentColor)
                    LaPlumaBadge(text: "完成 \(completedCount)", tint: .green)
                    if failedCount > 0 {
                        LaPlumaBadge(text: "失败 \(failedCount)", tint: .red)
                    }
                    Spacer()
                    Text("\(percent)%")
                        .font(.caption.weight(.bold).monospacedDigit())
                        .foregroundStyle(.secondary)
                }

                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule()
                            .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                        Capsule()
                            .fill(Color.accentColor)
                            .frame(width: max(0, geo.size.width * (total > 0 ? CGFloat(completedCount) / CGFloat(total) : 0)))
                    }
                }
                .frame(height: 6)

                // Navigation / mode hint
                if let navHint {
                    HStack(spacing: 6) {
                        Image(systemName: navHint.icon)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(navHint.tint)
                        Text(navHint.text)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(navHint.tint.opacity(0.09), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                // Next stage operator chips preview
                if let activeItem, !activeItem.operators.isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("下一关干员（\(activeItem.name)）")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                        CombatFlowWrapLayout(horizontalSpacing: 5, verticalSpacing: 5) {
                            ForEach(Array(activeItem.operators.prefix(12).enumerated()), id: \.offset) { _, op in
                                Text(op)
                                    .font(.system(size: 11, weight: .medium))
                                    .padding(.horizontal, 7.5)
                                    .padding(.vertical, 3.5)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                            }
                            if activeItem.operators.count > 12 {
                                Text("+\(activeItem.operators.count - 12)")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 3.5)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                            }
                        }
                    }
                }

                // Stage checklist rows
                VStack(spacing: 0) {
                    ForEach(plan.items) { item in
                        setStageRow(item: item, plan: plan, liveResults: liveResults)
                        if item.index < plan.items.count - 1 {
                            Divider().padding(.leading, 38)
                        }
                    }
                }
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                )
            }
        }
    }

    private func setStageRow(
        item: CopilotSetPlanItem,
        plan: CopilotSetPlan,
        liveResults: [AgentRunTaskResult]
    ) -> some View {
        let isSelected = selectedSetIndexes.contains(item.index)
        let matching = liveResults.filter { $0.itemIndex == item.index }
        let isRunningItem = matching.contains { $0.status == "running" }
        let isFailedItem = !isRunningItem && matching.contains { $0.status == "failed" }
        let isSuccessItem = !isRunningItem && !isFailedItem && matching.contains { $0.status == "success" }
        let isRaidRunning = matching.first(where: { $0.status == "running" })?.mode == "raid"

        let statusText: String
        let statusTint: Color
        if isRunningItem {
            statusText = isRaidRunning ? "突袭中" : "执行中"
            statusTint = isRaidRunning ? .orange : .accentColor
        } else if isFailedItem {
            statusText = "待重试"
            statusTint = .red
        } else if isSuccessItem {
            statusText = "已完成"
            statusTint = .green
        } else if !isSelected {
            statusText = item.completedSummary != nil ? "已完成" : "已跳过"
            statusTint = item.completedSummary != nil ? .green : .secondary
        } else {
            statusText = "待执行"
            statusTint = .accentColor
        }

        return HStack(spacing: 10) {
            Button {
                guard !isCombatBusy else { return }
                var next = selectedSetIndexes
                if next.contains(item.index) { next.remove(item.index) } else { next.insert(item.index) }
                applySetSelection(next, setId: plan.setId)
            } label: {
                Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(isSelected ? Color.accentColor : Color.secondary.opacity(0.55))
            }
            .buttonStyle(.plain)
            .disabled(isCombatBusy)

            VStack(alignment: .leading, spacing: 2.5) {
                HStack(spacing: 6) {
                    Text(item.name)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(isSelected || isRunningItem ? .primary : .secondary)
                        .lineLimit(1)
                    if item.presetFormation {
                        LaPlumaBadge(text: "预设编队", tint: .accentColor)
                    }
                }
                HStack(spacing: 6) {
                    Text(item.uri)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                    if let diff = item.difficultyShortLabel {
                        Text("· \(diff)")
                            .font(.system(size: 10.5))
                            .foregroundStyle(.secondary)
                    }
                    if let doneText = item.completedSummary {
                        Text("· \(doneText)")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(.green)
                    }
                }
            }

            Spacer(minLength: 4)

            Text(statusText)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(statusTint)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 9.5)
        .background(isRunningItem ? statusTint.opacity(0.10) : Color.clear)
    }

    private func setNavigationHint(plan: CopilotSetPlan, selectedIndexes: [Int]) -> (icon: String, tint: Color, text: String)? {
        if config.setExecutionMode == .manual {
            return ("hand.tap", .accentColor, "手动逐关：每关完成后暂停，进入下一关后再点继续")
        }
        if !selectedIndexes.isEmpty {
            let hasUnsupported = selectedIndexes.contains { idx in
                guard idx >= 0, idx < plan.items.count else { return false }
                let specialOK = activityPreflight?.specialStages ?? false
                return !CopilotInputHelper.isAutoNavigableStage(plan.items[idx].stage) && !specialOK
            }
            if hasUnsupported {
                return ("exclamationmark.triangle.fill", .orange, "EX/特殊关卡无法自动进入，请先手动打开活动地图")
            }
            if let preflight = activityPreflight {
                let nav = preflight.canAutoNavigate(items: plan.items, selectedIndexes: selectedIndexes)
                if nav.autoNavigable {
                    let actName = preflight.name.map { "「\($0)」" } ?? ""
                    return ("checkmark.circle.fill", .green, "已匹配活动\(actName)，将自动重启并进入关卡")
                } else if nav.matched {
                    return ("info.circle.fill", .orange, preflight.reason ?? "无自动导航资源，执行前请先手动进入活动地图")
                }
            }
        }
        return ("sparkles", .accentColor, "作业集模式下“自动决定”将启用自动编队")
    }

    // MARK: - Current Activity Card

    private var currentActivityCard: some View {
        let activity = appState.snapshot.activity
        return LaPlumaSectionCard(
            icon: PrtsGlyph.target.assetName,
            title: activity.name ?? "当前活动",
            subtitle: DashboardFormatter.formatActivitySubtitle(activity),
            tint: .orange
        ) {
            if let code = activity.code, !code.isEmpty {
                LaPlumaBadge(text: code, tint: .orange)
            }
        } bodyContent: {
            VStack(alignment: .leading, spacing: 11) {
                if !activitySets.isEmpty {
                    VStack(spacing: 7) {
                        ForEach(activitySets.prefix(4)) { set in
                            let isLoaded = preview?.setId == set.id
                            HStack(spacing: 10) {
                                Button {
                                    Task { await loadActivityCandidate(set) }
                                } label: {
                                    VStack(alignment: .leading, spacing: 2.5) {
                                        HStack(spacing: 6) {
                                            Text(set.displayName)
                                                .font(.system(size: 13, weight: .semibold))
                                                .foregroundStyle(.primary)
                                                .lineLimit(1)
                                            if isLoaded {
                                                LaPlumaBadge(text: "已加载", tint: .accentColor)
                                            }
                                        }
                                        HStack(spacing: 8) {
                                            Text("prts://s\(set.id)")
                                                .font(.system(size: 10.5, design: .monospaced))
                                                .foregroundStyle(.secondary)
                                            if let sc = set.stageCount {
                                                Text("\(sc) 关").font(.caption2).foregroundStyle(.secondary)
                                            }
                                            if let views = set.views {
                                                Text("\(views) 浏览").font(.caption2).foregroundStyle(.secondary)
                                            }
                                        }
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .buttonStyle(.plain)

                                Button(isLoaded ? "展开" : "载入") {
                                    Task { await loadActivityCandidate(set) }
                                }
                                .font(.system(size: 12, weight: .semibold))
                                .padding(.horizontal, 11)
                                .frame(height: 26)
                                .buttonStyle(.glass)
                            }
                            .padding(.horizontal, 11)
                            .padding(.vertical, 8.5)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                    }
                } else {
                    Text("暂未检索到当前活动作业集，可点击下方按活动关卡逐关自动作战。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Button {
                    hapticTrigger.toggle()
                    Task { await runOneTapActivity() }
                } label: {
                    Label(isLaunching ? "启动中…" : "一键打当前活动", systemImage: "play.fill")
                        .font(.system(size: 13.5, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(isCombatBusy || !appState.serviceOnline)
            }
        }
    }

    private var supportedInputFormatsCard: some View {
        LaPlumaCard(cornerRadius: 16, padding: 14) {
            VStack(alignment: .leading, spacing: 8) {
                Text("支持的输入方式")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                VStack(spacing: 6) {
                    formatRow("单作业链接", "prts://1234 · maa://1234", mono: true)
                    formatRow("作业集链接", "prts://s56593 · 作业站链接", mono: true)
                    formatRow("关卡名搜索", "1-7 · EX-8 · CE-6", mono: false)
                    formatRow("本地 JSON", "填写绝对路径", mono: false)
                }
            }
        }
    }

    private func formatRow(_ title: String, _ desc: String, mono: Bool) -> some View {
        HStack {
            Text(title)
                .font(.system(size: 12.5, weight: .medium))
            Spacer()
            Text(desc)
                .font(mono ? .system(size: 11.5, design: .monospaced) : .system(size: 12))
                .foregroundStyle(.secondary)
        }
    }

    // MARK: - 2. SSS Copilot Workspace (保全派驻)

    private var sssWorkspace: some View {
        let uris = CopilotInputHelper.splitInputToArgs(config.taskInputs["ssscopilot"] ?? "")
        let loops = config.advancedParams.ssscopilot.loopTimesInt
        let statusText = uris.isEmpty ? "待填写" : (uris.count == 1 ? "已就绪" : "超出上限")
        let statusTint: Color = uris.isEmpty ? .secondary : (uris.count == 1 ? .green : .red)

        return VStack(spacing: 14) {
            // 2x2 Execution Overview (Parity with Web)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                overviewMetricCard(label: "作业数量", value: "\(uris.count) / 1", tint: uris.count > 1 ? .red : .primary)
                overviewMetricCard(label: "循环次数", value: "\(loops) 次", tint: .primary)
                overviewMetricCard(label: "当前状态", value: statusText, tint: statusTint)
                overviewMetricCard(label: "执行命令", value: "ssscopilot", tint: .accentColor, mono: true)
            }

            LaPlumaSectionCard(
                icon: PrtsGlyph.shieldCheck.assetName,
                title: "保全派驻作业",
                subtitle: "输入单个保全派驻神秘代码或本地 JSON 路径",
                tint: .purple
            ) {
                HStack(spacing: 8) {
                    if !uris.isEmpty {
                        Button("清空") { sssInputBinding.wrappedValue = "" }
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .buttonStyle(.plain)
                    }
                    LaPlumaBadge(text: "\(uris.count)/1 URI", tint: uris.count > 1 ? .red : .accentColor)
                }
            } bodyContent: {
                VStack(alignment: .leading, spacing: 12) {
                    TextField("prts://1234 或本地 JSON 路径", text: sssInputBinding, axis: .vertical)
                        .lineLimit(3...5)
                        .font(.system(size: 13.5, design: .monospaced))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(11)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                        )

                    if uris.count > 1 {
                        Text("保全派驻一次只能执行一个 SSS 作业 URI，请删除多余条目。")
                            .font(.caption)
                            .foregroundStyle(.red)
                    }

                    Stepper(
                        value: Binding(
                            get: { config.advancedParams.ssscopilot.loopTimesInt },
                            set: {
                                config.advancedParams.ssscopilot.loopTimesInt = $0
                                scheduleConfigSave()
                            }
                        ),
                        in: 1...30
                    ) {
                        HStack {
                            Text("循环次数")
                                .font(.system(size: 14, weight: .medium))
                            Spacer()
                            Text("\(loops) 次")
                                .font(.system(size: 14, weight: .semibold).monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }

                    Button {
                        hapticTrigger.toggle()
                        Task { await executeSSS(uris: uris) }
                    } label: {
                        Label(isLaunching ? "启动中…" : "执行保全派驻", systemImage: "play.fill")
                            .font(.system(size: 13.5, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 32)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(uris.count != 1 || isCombatBusy || !appState.serviceOnline)
                }
            }
        }
    }

    // MARK: - 3. Paradox Copilot Workspace (悖论模拟 — Independent Search + Multi-URI Queue)

    private var paradoxWorkspace: some View {
        let uris = CopilotInputHelper.splitInputToArgs(config.taskInputs["paradoxcopilot"] ?? "")

        return VStack(spacing: 14) {
            LaPlumaSectionCard(
                icon: PrtsGlyph.operatorDossier.assetName,
                title: "悖论模拟检索",
                subtitle: "按干员名搜索并一键加入下方执行队列",
                tint: .blue
            ) {
                if let count = paradoxSearchResult?.copilots.count {
                    LaPlumaBadge(text: "\(count) 个", tint: .accentColor)
                }
            } bodyContent: {
                VStack(spacing: 10) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                            .foregroundStyle(.secondary)
                        TextField("输入干员名（如古米、能天使、银灰）", text: $paradoxSearchQuery)
                            .font(.system(size: 14))
                            .autocorrectionDisabled()
                            .submitLabel(.search)
                            .onSubmit { Task { await runParadoxSearch() } }
                        if !paradoxSearchQuery.isEmpty {
                            Button { paradoxSearchQuery = "" } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                    )

                    Button {
                        Task { await runParadoxSearch() }
                    } label: {
                        HStack(spacing: 6) {
                            if isSearchingParadox { ProgressView().scaleEffect(0.75) }
                            Text(isSearchingParadox ? "搜索中…" : "搜索干员作业")
                                .font(.system(size: 13.5, weight: .semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                    }
                    .buttonStyle(.glass)
                    .disabled(paradoxSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isSearchingParadox)

                    if let res = paradoxSearchResult, !res.copilots.isEmpty {
                        VStack(spacing: 7) {
                            ForEach(Array(res.copilots.prefix(10).enumerated()), id: \.element.id) { idx, entry in
                                let inQueue = uris.contains(entry.uri)
                                HStack(spacing: 10) {
                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack(spacing: 6) {
                                            Text(entry.uri)
                                                .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                                                .foregroundStyle(Color.accentColor)
                                            if idx == 0 {
                                                LaPlumaBadge(text: "推荐", tint: .green)
                                            }
                                        }
                                        HStack(spacing: 8) {
                                            if let views = entry.views {
                                                Text("浏览 \(views)")
                                                    .font(.caption2)
                                                    .foregroundStyle(.secondary)
                                            }
                                            if let hot = entry.hotScore {
                                                let stars = min(5, max(1, Int(ceil(hot))))
                                                HStack(spacing: 1.5) {
                                                    ForEach(0..<stars, id: \.self) { _ in
                                                        Image(systemName: "star.fill")
                                                            .font(.system(size: 8.5))
                                                            .foregroundStyle(Color.accentColor)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    Spacer()
                                    Button(inQueue ? "已在队列" : "加入队列") {
                                        appendParadoxURI(entry.uri)
                                    }
                                    .font(.system(size: 12, weight: .semibold))
                                    .padding(.horizontal, 10)
                                    .frame(height: 26)
                                    .buttonStyle(.glass)
                                    .disabled(inQueue)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                            }
                        }
                    }
                }
            }

            // Paradox URI Input & Queue Card (Parity with Web)
            LaPlumaSectionCard(
                icon: "list.bullet.rectangle",
                title: "作业队列",
                subtitle: "支持多行输入，每行一个 prts:// 或本地路径",
                tint: .accentColor
            ) {
                HStack(spacing: 8) {
                    if !uris.isEmpty {
                        Button("清空") { paradoxInputBinding.wrappedValue = "" }
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .buttonStyle(.plain)
                    }
                    LaPlumaBadge(text: "\(uris.count) 项", tint: .accentColor)
                }
            } bodyContent: {
                VStack(alignment: .leading, spacing: 11) {
                    TextField("prts://1234\n支持多行批量执行", text: paradoxInputBinding, axis: .vertical)
                        .lineLimit(3...6)
                        .font(.system(size: 13, design: .monospaced))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(11)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                        )

                    if !uris.isEmpty {
                        VStack(spacing: 0) {
                            ForEach(Array(uris.enumerated()), id: \.offset) { idx, uri in
                                HStack(spacing: 10) {
                                    Text("#\(idx + 1)")
                                        .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                        .frame(width: 26, alignment: .leading)
                                    Text(uri)
                                        .font(.system(size: 12.5, design: .monospaced))
                                        .lineLimit(1)
                                    Spacer()
                                    Button {
                                        removeParadoxURI(at: idx, currentURIs: uris)
                                    } label: {
                                        Image(systemName: "xmark")
                                            .font(.system(size: 11, weight: .bold))
                                            .foregroundStyle(.secondary)
                                            .frame(width: 24, height: 24)
                                    }
                                    .buttonStyle(.plain)
                                }
                                .padding(.horizontal, 11)
                                .padding(.vertical, 8)
                                if idx < uris.count - 1 { Divider() }
                            }
                        }
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }

                    Button {
                        hapticTrigger.toggle()
                        Task { await executeParadox(uris: uris) }
                    } label: {
                        Label(isLaunching ? "启动中…" : "执行悖论模拟（\(uris.count) 项）", systemImage: "play.fill")
                            .font(.system(size: 13.5, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 32)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(uris.isEmpty || isCombatBusy || !appState.serviceOnline)
                }
            }
        }
    }

    // MARK: - Small UI Helpers

    private func metricPill(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
            Text(value)
                .font(.system(size: 13.5, weight: .semibold))
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func overviewMetricCard(label: String, value: String, tint: Color, mono: Bool = false) -> some View {
        LaPlumaCard(cornerRadius: 15, padding: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(label)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Text(value)
                    .font(mono ? .system(size: 14, weight: .bold, design: .monospaced) : .system(size: 16, weight: .bold))
                    .foregroundStyle(tint)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func formatElapsed(since iso: String?) -> String? {
        guard let iso, !iso.isEmpty else { return nil }
        let withFrac = ISO8601DateFormatter()
        withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        guard let start = withFrac.date(from: iso) ?? plain.date(from: iso) else { return nil }
        let secs = max(0, Int(liveClock.timeIntervalSince(start)))
        let h = secs / 3600
        let m = (secs % 3600) / 60
        let s = secs % 60
        if h > 0 { return String(format: "%02d:%02d:%02d", h, m, s) }
        return String(format: "%02d:%02d", m, s)
    }

    // MARK: - Data Loading & Config Sync

    private func loadInitialData() async {
        if !configLoaded {
            if let loaded = try? await appState.client.fetchCombatConfig() {
                config = loaded
            }
            configLoaded = true
        }
        async let candsTask = try? appState.client.fetchActivityCopilotCandidates()
        async let preflightTask = try? appState.client.fetchActivityPreflight()
        if let list = await candsTask { activitySets = list }
        if let pf = await preflightTask { activityPreflight = pf }

        syncManualWaitingFromRun()

        if appState.pendingCombatActivityPrefill {
            appState.pendingCombatActivityPrefill = false
            await handleActivityPrefill()
        } else if preview == nil,
                  let savedURI = config.taskInputs["copilot"],
                  CopilotInputHelper.parseURI(CopilotInputHelper.splitInputToArgs(savedURI).first ?? "") != nil
        {
            await previewInput(savedURI, silentError: true)
        }
    }

    private func scheduleConfigSave() {
        guard configLoaded else { return }
        let snapshot = config
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            try? await appState.client.saveCombatConfig(snapshot)
        }
    }

    private func applySetSelection(_ indexes: Set<Int>, setId: String) {
        selectedSetIndexes = indexes
        config.copilotSetSelections[setId] = indexes.sorted()
        scheduleConfigSave()
    }

    private func syncManualWaitingFromRun() {
        guard let run = currentRun,
              run.operationId == "run_copilot_set_manual",
              run.state == "waiting"
        else { return }
        waitingManualRunId = run.runId
        waitingManualNextIndex = run.progress?.nextItemIndex
        localSetResults = run.allTaskResults
        if let sid = run.progress?.setId, preview?.setId != sid {
            Task { await loadSetPreview(setId: sid, preserveActivityFlag: false) }
        }
    }

    // MARK: - Actions: Search & Preview

    private func handleCopilotSubmit() async {
        let raw = config.taskInputs["copilot"] ?? ""
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if CopilotInputHelper.isLinkOrPathInput(raw) {
            await previewInput(raw, silentError: false)
        } else {
            await runCopilotSearch(query: trimmed)
        }
    }

    private func runCopilotSearch(query: String) async {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !isSearchingCopilot else { return }
        isSearchingCopilot = true
        defer { isSearchingCopilot = false }
        do {
            let res = try await appState.client.searchCopilot(stage: q)
            copilotSearchResult = res
            if res.copilots.isEmpty {
                appState.showToast("未找到「\(q)」相关作业", isError: true)
            }
        } catch {
            appState.showToast("搜索失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func applyAndPreviewURI(_ uri: String) async {
        let norm = CopilotInputHelper.normalizeSingleToken(uri)
        config.taskInputs["copilot"] = norm
        copilotSearchResult = nil
        activityPrefillSetId = nil
        activityFallbackReady = false
        scheduleConfigSave()
        await previewInput(norm, silentError: false)
    }

    private func previewInput(_ raw: String, silentError: Bool) async {
        let first = CopilotInputHelper.splitInputToArgs(raw).first ?? ""
        guard let parsed = CopilotInputHelper.parseURI(first) else {
            if !silentError {
                appState.showToast("请输入有效的作业链接（如 prts://26766 或 prts://s56593）", isError: true)
            }
            return
        }
        if parsed.isSet {
            await loadSetPreview(setId: parsed.id, preserveActivityFlag: false, silentError: silentError)
        } else {
            isLoadingPreview = true
            defer { isLoadingPreview = false }
            do {
                let detail = try await appState.client.fetchSingleCopilotDetail(id: parsed.id)
                copilotSearchResult = nil
                preview = .single(detail)
            } catch {
                if !silentError {
                    appState.showToast("加载作业失败：\(error.localizedDescription)", isError: true)
                }
            }
        }
    }

    private func loadSetPreview(setId: String, preserveActivityFlag: Bool, silentError: Bool = false) async {
        isLoadingPreview = true
        defer { isLoadingPreview = false }
        do {
            let raid = config.advancedParams.copilot.raidMode
            let plan = try await appState.client.fetchCopilotSetPlan(setId: setId, raid: raid.rawValue)
            copilotSearchResult = nil
            preview = .set(plan)
            if !preserveActivityFlag {
                // Keep activityPrefillSetId if matching
                if activityPrefillSetId != setId { activityPrefillSetId = nil }
            }
            let pending = plan.items.compactMap { item -> Int? in
                item.isCompleted(for: raid) ? nil : item.index
            }
            if let saved = config.copilotSetSelections[setId] {
                let filtered = saved.filter { pending.contains($0) }
                selectedSetIndexes = Set(filtered)
            } else {
                selectedSetIndexes = Set(pending)
            }
            config.copilotSetSelections[setId] = selectedSetIndexes.sorted()
            scheduleConfigSave()
            if activityPreflight == nil {
                activityPreflight = try? await appState.client.fetchActivityPreflight()
            }
        } catch {
            if !silentError {
                appState.showToast("加载作业集失败：\(error.localizedDescription)", isError: true)
            }
        }
    }

    private func loadActivityCandidate(_ set: ActivityCopilotCandidate) async {
        mode = .copilot
        activityPrefillSetId = set.id
        activityFallbackReady = false
        config.taskInputs["copilot"] = "prts://s\(set.id)"
        scheduleConfigSave()
        await loadSetPreview(setId: set.id, preserveActivityFlag: true)
    }

    private func handleActivityPrefill() async {
        mode = .copilot
        if activitySets.isEmpty {
            activitySets = (try? await appState.client.fetchActivityCopilotCandidates()) ?? []
        }
        if let first = activitySets.first {
            await loadActivityCandidate(first)
        } else {
            activityFallbackReady = true
            activityPrefillSetId = nil
            preview = nil
            appState.showToast("未找到活动作业集，已切换逐关模式")
        }
    }

    private func resetCurrentSetProgress() async {
        guard case .set(let plan) = preview, !isResettingProgress else { return }
        isResettingProgress = true
        defer { isResettingProgress = false }
        do {
            try await appState.client.resetCopilotSetProgress(setId: plan.setId)
            localSetResults = []
            var updatedPlan = plan
            for i in updatedPlan.items.indices {
                updatedPlan.items[i].completedModes = []
            }
            preview = .set(updatedPlan)
            applySetSelection(Set(0..<updatedPlan.items.count), setId: plan.setId)
            appState.showToast("已重置作业集进度，将从第一关开始")
        } catch {
            appState.showToast("重置失败：\(error.localizedDescription)", isError: true)
        }
    }

    // MARK: - Actions: Execute

    private func executeCurrentCopilot() async {
        if activityFallbackReady {
            await runActivityFallback()
            return
        }
        let raw = config.taskInputs["copilot"] ?? ""
        let args = CopilotInputHelper.splitInputToArgs(raw)
        guard let first = args.first else {
            appState.showToast("请输入作业链接", isError: true)
            return
        }
        if preview == nil, let parsed = CopilotInputHelper.parseURI(first), parsed.isSet {
            await loadSetPreview(setId: parsed.id, preserveActivityFlag: false)
            appState.showToast("已加载作业集，请确认关卡后再次执行")
            return
        }
        if case .set(let plan) = preview {
            await executeCopilotSet(plan: plan)
            return
        }
        await executeSingleURI(first, title: (preview.flatMap { if case .single(let d) = $0 { return d.title } else { return nil } }) ?? first, extraURIs: Array(args.dropFirst()))
    }

    private func executeSingleURI(_ uri: String, title: String, extraURIs: [String] = []) async {
        isLaunching = true
        defer { isLaunching = false }
        let args = config.buildSingleCopilotArgs(uris: [uri] + extraURIs)
        do {
            try await appState.client.runPredefinedTask(
                command: "copilot",
                args: args,
                taskName: title,
                taskType: "combat"
            )
            appState.showToast("已开始执行作业")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("执行失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func executeCopilotSet(plan: CopilotSetPlan) async {
        let selected = selectedSetIndexes.sorted()
        guard !selected.isEmpty else {
            appState.showToast("请至少选择一个关卡", isError: true)
            return
        }
        let raid = config.advancedParams.copilot.raidMode.rawValue
        let isActivityPrefilled = activityPrefillSetId == plan.setId
        let nav = activityPreflight?.canAutoNavigate(items: plan.items, selectedIndexes: selected)
        let stagesAutoNav = selected.allSatisfy { idx in
            guard idx >= 0, idx < plan.items.count else { return false }
            return CopilotInputHelper.isAutoNavigableStage(plan.items[idx].stage) || (activityPreflight?.specialStages ?? false)
        }
        let useActivityNav = (isActivityPrefilled && stagesAutoNav) || (nav?.autoNavigable ?? false)

        if config.setExecutionMode == .manual {
            await startManualSet(plan: plan, raid: raid, selected: selected, isActivityPrefilled: isActivityPrefilled)
            return
        }

        isLaunching = true
        localSetResults = []
        appState.showToast("已启动作业集连续执行")
        let options = config.buildExecutionOptions(
            forceSanityPotion: useActivityNav,
            nativeDelegation: useActivityNav ? false : nil
        )
        Task {
            defer { isLaunching = false }
            do {
                let res: CopilotSetExecutionResult
                if useActivityNav {
                    res = try await appState.client.runActivityBattle(
                        setId: plan.setId,
                        raid: raid,
                        selectedIndexes: selected,
                        options: options
                    )
                } else {
                    res = try await appState.client.executeCopilotSetPlan(
                        setId: plan.setId,
                        raid: raid,
                        selectedIndexes: selected,
                        options: options
                    )
                }
                applySetSelection(Set(res.pendingIndexes), setId: plan.setId)
                if res.skippedCount > 0 {
                    appState.showToast("作业集完成，\(res.skippedCount) 关无兼容作业已跳过")
                } else if res.substitutionsCount > 0 {
                    appState.showToast("作业集完成，已自动替换 \(res.substitutionsCount) 关")
                } else if res.pendingIndexes.isEmpty {
                    appState.showToast("作业集执行完成")
                } else {
                    appState.showToast("已完成部分关卡，剩余 \(res.pendingIndexes.count) 关")
                }
                await loadSetPreview(setId: plan.setId, preserveActivityFlag: true, silentError: true)
                await appState.refreshDashboard(forceSklandSync: true)
            } catch {
                appState.showToast("作业集执行失败：\(error.localizedDescription)", isError: true)
                await appState.refreshDashboard()
            }
        }
    }

    private func startManualSet(plan: CopilotSetPlan, raid: String, selected: [Int], isActivityPrefilled: Bool) async {
        isLaunching = true
        localSetResults = []
        waitingManualRunId = nil
        appState.showToast("已启动手动作业集")
        let options = config.buildExecutionOptions(forceSanityPotion: isActivityPrefilled)
        Task {
            defer { isLaunching = false }
            do {
                let res = try await appState.client.startManualCopilotSet(
                    setId: plan.setId,
                    raid: raid,
                    selectedIndexes: selected,
                    options: options
                )
                handleManualSetResult(res, setId: plan.setId)
                await appState.refreshDashboard(forceSklandSync: true)
            } catch {
                appState.showToast("手动作业集失败：\(error.localizedDescription)", isError: true)
                await appState.refreshDashboard()
            }
        }
    }

    private func continueManualSet() async {
        guard let runId = activeManualRunId else { return }
        isLaunching = true
        let setId = preview?.setId ?? currentRun?.progress?.setId
        let options = config.buildExecutionOptions(forceSanityPotion: activityPrefillSetId != nil && activityPrefillSetId == setId)
        Task {
            defer { isLaunching = false }
            do {
                let res = try await appState.client.continueManualCopilotSet(runId: runId, options: options)
                handleManualSetResult(res, setId: setId)
                await appState.refreshDashboard(forceSklandSync: true)
            } catch {
                appState.showToast("继续失败：\(error.localizedDescription)", isError: true)
                await appState.refreshDashboard()
            }
        }
    }

    private func cancelManualSet() async {
        if let runId = activeManualRunId {
            try? await appState.client.stopTask(runId: runId)
        }
        waitingManualRunId = nil
        waitingManualNextIndex = nil
        appState.showToast("已取消手动作业集")
        await appState.refreshDashboard()
    }

    private func handleManualSetResult(_ res: ManualCopilotSetResult, setId: String?) {
        localSetResults = res.taskResults
        let succeeded = Set(res.taskResults.filter { $0.status == "success" }.compactMap(\.itemIndex))
        if let setId, !succeeded.isEmpty {
            let rem = selectedSetIndexes.subtracting(succeeded)
            applySetSelection(rem, setId: setId)
        }
        if res.finished {
            waitingManualRunId = nil
            waitingManualNextIndex = nil
            appState.showToast(res.message ?? "作业集执行完成")
            if let setId {
                Task { await loadSetPreview(setId: setId, preserveActivityFlag: true, silentError: true) }
            }
        } else if res.waitingForNext {
            waitingManualRunId = res.runId
            waitingManualNextIndex = res.nextItemIndex
            appState.showToast("请切到下一关界面后点“开始下一关”")
        }
    }

    private func runOneTapActivity() async {
        if case .set(let plan) = preview, activitySets.contains(where: { $0.id == plan.setId }) {
            await executeCopilotSet(plan: plan)
            return
        }
        if let first = activitySets.first {
            await loadActivityCandidate(first)
            if case .set(let plan) = preview {
                await executeCopilotSet(plan: plan)
            }
        } else {
            await runActivityFallback()
        }
    }

    private func runActivityFallback() async {
        isLaunching = true
        appState.showToast("已启动当前活动逐关作业")
        let options = config.buildExecutionOptions(forceSanityPotion: true)
        Task {
            defer { isLaunching = false }
            do {
                _ = try await appState.client.runActivityBattle(
                    setId: nil,
                    raid: config.advancedParams.copilot.raidMode.rawValue,
                    selectedIndexes: [],
                    options: options
                )
                appState.showToast("当前活动逐关作业执行完成")
                await appState.refreshDashboard(forceSklandSync: true)
            } catch {
                appState.showToast("活动作业失败：\(error.localizedDescription)", isError: true)
                await appState.refreshDashboard()
            }
        }
    }

    private func executeSSS(uris: [String]) async {
        guard let uri = uris.first, uris.count == 1 else {
            appState.showToast("保全派驻一次只能执行一个作业 URI", isError: true)
            return
        }
        isLaunching = true
        defer { isLaunching = false }
        let args = config.buildSSSArgs(uri: uri)
        do {
            try await appState.client.runPredefinedTask(
                command: "ssscopilot",
                args: args,
                taskName: "保全派驻",
                taskType: "combat"
            )
            appState.showToast("已启动保全派驻")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func runParadoxSearch() async {
        let q = paradoxSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !isSearchingParadox else { return }
        isSearchingParadox = true
        defer { isSearchingParadox = false }
        do {
            let res = try await appState.client.searchParadox(operatorName: q)
            paradoxSearchResult = res
            if res.copilots.isEmpty {
                appState.showToast("未找到「\(q)」悖论作业", isError: true)
            } else if (config.taskInputs["paradoxcopilot"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      let rec = res.recommended?.uri
            {
                config.taskInputs["paradoxcopilot"] = rec
                scheduleConfigSave()
            }
        } catch {
            appState.showToast("搜索失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func appendParadoxURI(_ uri: String) {
        var list = CopilotInputHelper.splitInputToArgs(config.taskInputs["paradoxcopilot"] ?? "")
        guard !list.contains(uri) else { return }
        list.append(uri)
        config.taskInputs["paradoxcopilot"] = list.joined(separator: "\n")
        scheduleConfigSave()
        appState.showToast("已加入队列")
    }

    private func removeParadoxURI(at index: Int, currentURIs: [String]) {
        var next = currentURIs
        guard index >= 0, index < next.count else { return }
        next.remove(at: index)
        config.taskInputs["paradoxcopilot"] = next.joined(separator: "\n")
        scheduleConfigSave()
    }

    private func executeParadox(uris: [String]) async {
        guard !uris.isEmpty else { return }
        isLaunching = true
        defer { isLaunching = false }
        do {
            try await appState.client.runPredefinedTask(
                command: "paradoxcopilot",
                args: uris,
                taskName: "悖论模拟",
                taskType: "combat"
            )
            appState.showToast("已启动悖论模拟（\(uris.count) 项）")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }
}

// MARK: - Native iOS Execution Settings Bottom Sheet (100% Web Parity)

private struct CombatSettingsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var config: CombatUserConfig
    var onChanged: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section("策略与编队") {
                    Picker("编队策略", selection: $config.copilotFormationMode) {
                        ForEach(CombatFormationMode.allCases) { m in
                            Text(m.label).tag(m)
                        }
                    }

                    Picker("作战模式", selection: $config.advancedParams.copilot.raidMode) {
                        ForEach(CombatRaidMode.allCases) { r in
                            Text(r.fullLabel).tag(r)
                        }
                    }

                    Picker("作业集方式", selection: $config.setExecutionMode) {
                        ForEach(CopilotSetExecutionMode.allCases) { m in
                            Text(m.label).tag(m)
                        }
                    }

                    Stepper(value: $config.advancedParams.copilot.loopTimesInt, in: 1...30) {
                        HStack {
                            Text("循环次数")
                            Spacer()
                            Text("\(config.advancedParams.copilot.loopTimesInt) 次")
                                .foregroundStyle(.secondary)
                                .monospacedDigit()
                        }
                    }

                    Picker("编队选择", selection: $config.advancedParams.copilot.formationIndex) {
                        Text("当前编队").tag("")
                        ForEach(["1", "2", "3", "4"], id: \.self) { idx in
                            Text("编队 \(idx)").tag(idx)
                        }
                    }
                }

                Section {
                    Picker("助战使用模式", selection: $config.advancedParams.copilot.supportUsageEnum) {
                        ForEach(CombatSupportUsage.allCases) { u in
                            Text(u.label).tag(u)
                        }
                    }

                    if config.advancedParams.copilot.supportUsageEnum != .none {
                        HStack {
                            Text("助战干员")
                            TextField("输入干员名称", text: $config.advancedParams.copilot.supportName)
                                .multilineTextAlignment(.trailing)
                                .autocorrectionDisabled()
                        }
                    }

                    HStack {
                        Text("追加干员")
                        TextField("干员名:技能，逗号分隔", text: $config.advancedParams.copilot.userAdditional)
                            .multilineTextAlignment(.trailing)
                            .autocorrectionDisabled()
                    }
                } header: {
                    Text("助战与追加干员")
                } footer: {
                    Text("追加干员仅在自动编队时生效，技能填 1-3，留空使用默认技能。")
                }

                Section {
                    Toggle("忽略等级/技能要求", isOn: $config.advancedParams.copilot.ignoreRequirements)
                    Toggle("按信赖值填充空位", isOn: $config.advancedParams.copilot.addTrust)
                    Toggle("理智不足时使用理智药", isOn: $config.advancedParams.copilot.useSanityPotion)
                    Toggle("缺 1 名干员时允许助战补位", isOn: $config.advancedParams.copilot.allowOneMissingOperator)
                } header: {
                    Text("运行开关")
                } footer: {
                    Text("所有设置会自动同步到服务器，与 Web 端保持一致。忽略练度时仍会校验精英化阶段。")
                }
            }
            .tint(Color.accentColor)
            .scrollIndicators(.hidden)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .navigationTitle("执行设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") {
                        onChanged()
                        dismiss()
                    }
                }
            }
            .onChange(of: config) { _, _ in
                onChanged()
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }
}

// MARK: - Operator Chips Flow Layout

private struct CombatFlowWrapLayout: Layout {
    var horizontalSpacing: CGFloat = 6
    var verticalSpacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxW = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowH: CGFloat = 0
        var maxX: CGFloat = 0
        for sub in subviews {
            let sz = sub.sizeThatFits(.unspecified)
            if x > 0 && x + sz.width > maxW {
                x = 0
                y += rowH + verticalSpacing
                rowH = 0
            }
            maxX = max(maxX, x + sz.width)
            rowH = max(rowH, sz.height)
            x += sz.width + horizontalSpacing
        }
        return CGSize(width: maxW.isFinite ? maxW : maxX, height: y + rowH)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowH: CGFloat = 0
        for sub in subviews {
            let sz = sub.sizeThatFits(.unspecified)
            if x > bounds.minX && x + sz.width > bounds.maxX {
                x = bounds.minX
                y += rowH + verticalSpacing
                rowH = 0
            }
            sub.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(sz))
            rowH = max(rowH, sz.height)
            x += sz.width + horizontalSpacing
        }
    }
}
