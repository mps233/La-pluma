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
        var icon: String {
            switch self {
            case .copilot: return PrtsGlyph.combat.assetName
            case .sss: return PrtsGlyph.shieldCheck.assetName
            case .paradox: return PrtsGlyph.operatorDossier.assetName
            }
        }
    }

    private enum PreviewPayload: Equatable {
        case single(SingleCopilotDetail)
        case set(CopilotSetPlan)

        var setId: String? {
            if case .set(let plan) = self { return plan.setId }
            return nil
        }
    }

    private struct OperatorBoxCheck {
        let owned: [String]
        let missing: [String]
        let roles: [String]
        let hasBoxData: Bool
    }

    // Persisted server-synced combat-tasks config
    @State private var config = CombatUserConfig()
    @State private var configLoaded = false
    @State private var saveTask: Task<Void, Never>?
    @State private var autoPreviewTask: Task<Void, Never>?

    // Mode & independent inputs
    @State private var mode: Mode = .copilot
    @State private var paradoxInput = ""

    // Preview, search, Box & activity candidates
    @State private var preview: PreviewPayload?
    @State private var hydratedRunSetKey: String?
    @State private var selectedSetIndexes: Set<Int> = []
    @State private var expandedStageIndex: Int?
    @State private var showCompletedStages = false
    @State private var isLoadingPreview = false
    @State private var isSearchingCopilot = false
    @State private var copilotSearchResult: CopilotSearchResponse?
    @State private var isSearchingParadox = false
    @State private var paradoxSearchResult: ParadoxSearchResponse?
    @State private var activitySets: [ActivityCopilotCandidate] = []
    @State private var activityPreflight: ActivityPreflightInfo?
    @State private var activityPrefillSetId: String?
    @State private var activityFallbackReady = false
    @State private var ownedOperatorNames: Set<String> = []
    @State private var boxLoaded = false
    @State private var lastAutoRaidTargetKey: String?

    // Execution, manual set & UI state
    @State private var isLaunching = false
    @State private var isResettingProgress = false
    @State private var showResetConfirm = false
    @State private var showSettingsSheet = false
    @State private var waitingManualRunId: String?
    @State private var waitingManualNextIndex: Int?
    @State private var localSetResults: [AgentRunTaskResult] = []
    @State private var hapticTrigger = false

    // MARK: - Computed Bindings & Derived State

    private var copilotInputBinding: Binding<String> {
        Binding(
            get: { config.taskInputs["copilot"] ?? "" },
            set: { newVal in
                let oldVal = config.taskInputs["copilot"] ?? ""
                config.taskInputs["copilot"] = newVal
                guard newVal != oldVal else { return }
                activityPrefillSetId = nil
                activityFallbackReady = false
                copilotSearchResult = nil
                if newVal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    preview = nil
                    lastAutoRaidTargetKey = nil
                }
                scheduleConfigSave()
                scheduleAutoPreviewIfURI(newVal)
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

    private var currentRun: AgentRun? { appState.snapshot.currentRun.run }

    private var isManualWaiting: Bool {
        if waitingManualRunId != nil { return true }
        return currentRun?.operationId == "run_copilot_set_manual" && currentRun?.state == "waiting"
    }

    private var activeManualRunId: String? {
        waitingManualRunId ?? (currentRun?.operationId == "run_copilot_set_manual" ? currentRun?.runId : nil)
    }

    private var isRunningOrWaiting: Bool {
        appState.isFlowRunning || isManualWaiting
    }

    private var isCombatBusy: Bool {
        isLaunching || appState.isFlowRunning
    }

    private var hasAdvancedOverrides: Bool {
        let adv = config.advancedParams.copilot
        return adv.loopTimesInt > 1
            || config.copilotFormationMode != .auto
            || !adv.formationIndex.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !adv.userAdditional.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || adv.supportUsageEnum != .none
            || config.setExecutionMode == .manual
            || !adv.ignoreRequirements
    }

    private var runBelongsToPreviewSet: Bool {
        guard let run = currentRun, case .set(let plan) = preview else { return false }
        if let rSet = run.effectiveSetId, rSet == plan.setId { return true }
        if run.effectiveSetId == nil,
           run.operationId == "run_current_activity_copilots",
           activityPrefillSetId == plan.setId
        {
            return true
        }
        return false
    }

    // MARK: - Body

    var body: some View {
        LaPlumaTabNavigationContainer {
            Group {
                #if os(macOS)
                macCombatWorkspace
                #else
                ScrollView {
                    VStack(spacing: LaPlumaMetrics.sectionGap) {
                        LaPlumaSegmentedBar(
                            options: Mode.allCases,
                            selection: $mode,
                            label: { $0.rawValue },
                            icon: { $0.icon }
                        )

                        if isRunningOrWaiting {
                            liveExecutionHeroCard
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
                    .laPlumaDesktopReadable()
                }
                .scrollIndicators(.never)
                .scrollEdgeEffectStyle(.soft, for: .all)
                #endif
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("作业")
            .laPlumaInlineNavigationTitle()
            #if os(iOS)
            .toolbar {
                ToolbarItem(placement: .laPlumaTrailing) {
                    Button("高级执行设置", systemImage: "slider.horizontal.3") {
                        showSettingsSheet = true
                    }
                    .symbolVariant(hasAdvancedOverrides ? .circle.fill : .none)
                }
            }
            #endif
            .sheet(isPresented: $showSettingsSheet) {
                CombatSettingsSheet(config: $config) {
                    scheduleConfigSave()
                    if case .set(let plan) = preview {
                        Task { await loadSetPreview(setId: plan.setId, preserveActivityFlag: true, autoDetectRaid: false) }
                    }
                }
                .scrollIndicators(.never)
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
                syncActiveCopilotSetFromRun()
            }
            .onChange(of: currentRun?.state) { _, _ in
                syncManualWaitingFromRun()
                syncActiveCopilotSetFromRun()
            }
            .onChange(of: currentRun?.effectiveSetId) { _, _ in
                syncActiveCopilotSetFromRun()
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    // MARK: - macOS Single-Screen Desktop Combat Workspace (1:1 with Web CombatTasks.tsx)

    #if os(macOS)
    private var macCombatWorkspace: some View {
        let g = LaPlumaMetrics.sectionGap
        return VStack(alignment: .leading, spacing: g) {
            HStack(spacing: 12) {
                LaPlumaSegmentedBar(
                    options: Mode.allCases,
                    selection: $mode,
                    label: { $0.rawValue },
                    icon: { $0.icon }
                )

                if mode == .copilot {
                    activityQuickPills
                }
            }

            macCombatCommandBar

            if isRunningOrWaiting {
                liveExecutionHeroCard
            }

            GeometryReader { geo in
                let leftW = floor(min(max(geo.size.width * 0.36, 290), 390))
                let rightW = max(320, geo.size.width - g - leftW)
                HStack(alignment: .top, spacing: g) {
                    switch mode {
                    case .copilot:
                        macCopilotLeftRail
                            .frame(width: leftW, height: geo.size.height)
                        macCopilotRightWorkspace
                            .frame(width: rightW, height: geo.size.height)
                    case .sss:
                        macSSSLeftOverview
                            .frame(width: leftW, height: geo.size.height)
                        macSSSRightEditor
                            .frame(width: rightW, height: geo.size.height)
                    case .paradox:
                        macParadoxLeftSearch
                            .frame(width: leftW, height: geo.size.height)
                        macParadoxRightWorkspace
                            .frame(width: rightW, height: geo.size.height)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(g)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var macCombatCommandBar: some View {
        let sssURIs = CopilotInputHelper.splitInputToArgs(config.taskInputs["ssscopilot"] ?? "")
        let paradoxURIs = CopilotInputHelper.splitInputToArgs(config.taskInputs["paradoxcopilot"] ?? "")
        let copilotRaw = config.taskInputs["copilot"] ?? ""
        let copilotTrimmed = copilotRaw.trimmingCharacters(in: .whitespacesAndNewlines)
        let copilotIsLink = CopilotInputHelper.isLinkOrPathInput(copilotRaw)
        let canExecute: Bool = switch mode {
        case .copilot:
            !copilotTrimmed.isEmpty && appState.serviceOnline && !isCombatBusy
        case .sss:
            sssURIs.count == 1 && appState.serviceOnline && !isCombatBusy
        case .paradox:
            !paradoxURIs.isEmpty && appState.serviceOnline && !isCombatBusy
        }

        return LaPlumaCard(cornerRadius: LaPlumaMetrics.cardCornerRadius, padding: 12) {
            HStack(spacing: 10) {
                LaPlumaGlyphView(mode.icon, size: 16)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 30, height: 30)
                    .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 9, style: .continuous))

                Text(mode.rawValue)
                    .font(.subheadline.bold())
                    .fixedSize()

                HStack(spacing: 8) {
                    if mode == .copilot {
                        Image(systemName: copilotIsLink ? "link" : "magnifyingglass")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(copilotIsLink ? Color.accentColor : .secondary)
                        TextField("粘贴 prts:// 单作业或 prts://s 作业集，或搜索关卡（如 EX-8）", text: copilotInputBinding)
                            .textFieldStyle(.plain)
                            .font(.subheadline.monospaced())
                            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                            .onSubmit { Task { await handleCopilotSubmit() } }
                        if !copilotRaw.isEmpty {
                            Button { copilotInputBinding.wrappedValue = "" } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                            }
                            .buttonStyle(.plain)
                        }
                    } else if mode == .sss {
                        Image(systemName: "link")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                        TextField("粘贴保全派驻 prts:// 神秘代码或本地作业路径", text: sssInputBinding)
                            .textFieldStyle(.plain)
                            .font(.subheadline.monospaced())
                            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                        if !(config.taskInputs["ssscopilot"] ?? "").isEmpty {
                            Button { sssInputBinding.wrappedValue = "" } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                            }
                            .buttonStyle(.plain)
                        }
                    } else {
                        Image(systemName: "magnifyingglass")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                        TextField("搜干员名（如古米、银灰）或粘贴 prts:// 加入队列", text: $paradoxInput)
                            .textFieldStyle(.plain)
                            .font(.subheadline)
                            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                            .onSubmit { Task { await handleParadoxInputSubmit() } }
                        if !paradoxInput.isEmpty {
                            Button { paradoxInput = "" } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .frame(height: 32)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                }

                if mode == .copilot {
                    Button {
                        Task { await handleCopilotSubmit() }
                    } label: {
                        HStack(spacing: 5) {
                            if isLoadingPreview || isSearchingCopilot {
                                ProgressView().controlSize(.mini)
                            }
                            Text(copilotIsLink ? "预览" : "搜索")
                                .font(.system(size: 12.5, weight: .semibold))
                        }
                        .padding(.horizontal, 10)
                        .frame(height: 30)
                    }
                    .buttonStyle(.glass)
                    .disabled(copilotTrimmed.isEmpty || isLoadingPreview || isSearchingCopilot)
                } else if mode == .paradox {
                    let isLink = CopilotInputHelper.isLinkOrPathInput(paradoxInput.trimmingCharacters(in: .whitespacesAndNewlines))
                    Button {
                        Task { await handleParadoxInputSubmit() }
                    } label: {
                        HStack(spacing: 5) {
                            if isSearchingParadox { ProgressView().controlSize(.mini) }
                            Text(isLink ? "加入队列" : "搜索干员")
                                .font(.system(size: 12.5, weight: .semibold))
                        }
                        .padding(.horizontal, 10)
                        .frame(height: 30)
                    }
                    .buttonStyle(.glass)
                    .disabled(paradoxInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isSearchingParadox)
                }

                if isRunningOrWaiting {
                    Button {
                        hapticTrigger.toggle()
                        Task { await appState.stopCurrentTask() }
                    } label: {
                        Label("终止执行", systemImage: "stop.fill")
                            .font(.system(size: 12.5, weight: .semibold))
                            .padding(.horizontal, 12)
                            .frame(height: 30)
                    }
                    .buttonStyle(.glassProminent)
                    .tint(.red)
                } else {
                    Button {
                        hapticTrigger.toggle()
                        Task {
                            switch mode {
                            case .copilot: await executeCurrentCopilot()
                            case .sss: await executeSSS(uris: sssURIs)
                            case .paradox: await executeParadox(uris: paradoxURIs)
                            }
                        }
                    } label: {
                        Label(isLaunching ? "启动中…" : "立即执行", systemImage: "play.fill")
                            .font(.system(size: 12.5, weight: .semibold))
                            .padding(.horizontal, 12)
                            .frame(height: 30)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(!canExecute)
                }
            }
        }
    }

    private var macCopilotLeftRail: some View {
        let title: String = if copilotSearchResult != nil {
            "搜索结果"
        } else if case .set = preview {
            "作业列表"
        } else if case .single = preview {
            "单个作业"
        } else {
            "支持格式与作业列表"
        }
        let subtitle: String = if let res = copilotSearchResult {
            "找到 \(res.copilots.count) 份作业，点选加载"
        } else if case .set(let plan) = preview {
            "\(plan.name) · \(plan.items.count) 关"
        } else if case .single(let detail) = preview {
            detail.stage ?? detail.uri
        } else {
            "输入链接或关卡名后在此展示"
        }

        return LaPlumaSectionCard(
            icon: PrtsGlyph.combat.assetName,
            title: title,
            subtitle: subtitle,
            tint: .accentColor
        ) {
            if case .set = preview {
                Button("重置进度") {
                    showResetConfirm = true
                }
                .font(.caption.weight(.semibold))
                .buttonStyle(.glass)
            }
        } bodyContent: {
            ScrollView {
                VStack(spacing: 12) {
                    if let results = copilotSearchResult, !results.copilots.isEmpty {
                        copilotSearchResultsCard(results, embedded: true)
                    } else if case .set(let plan) = preview {
                        copilotSetQueueCard(plan, embedded: true)
                    } else if case .single(let detail) = preview {
                        singleCopilotHeroCard(detail)
                    } else if activityFallbackReady {
                        activityFallbackHeroCard
                    } else {
                        macEmptyFormatGuide
                    }
                }
                .environment(\.laPlumaSurfaceStyle, .sheet)
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macEmptyFormatGuide: some View {
        let rows: [(label: String, sample: String, desc: String)] = [
            ("单作业链接", "prts://123456", "自动解析关卡与干员编队"),
            ("作业集链接", "prts://s12345", "批量多关连续执行与进度记录"),
            ("关卡名搜索", "EX-8 / 12-17", "按关卡名检索 PRTS 高赞作业"),
            ("本地作业", "/path/to/copilot.json", "直接加载本机 JSON 作业文件"),
        ]
        return VStack(alignment: .leading, spacing: 8) {
            ForEach(rows, id: \.label) { row in
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(row.label)
                            .font(.caption.bold())
                            .foregroundStyle(.primary)
                        Spacer()
                        Text(row.sample)
                            .font(.caption2.monospaced())
                            .foregroundStyle(Color.accentColor)
                    }
                    Text(row.desc)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                .padding(10)
                .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
    }

    private var macCopilotRightWorkspace: some View {
        VStack(spacing: LaPlumaMetrics.sectionGap) {
            macCopilotInfoCard
            macCopilotInlineSettingsCard
                .frame(maxHeight: .infinity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private var macCopilotInfoCard: some View {
        let copilot = config.advancedParams.copilot
        let metrics: [(String, String, Color)] = {
            if case .set(let plan) = preview {
                let doneCount = plan.items.count(where: { !$0.completedModes.isEmpty })
                let currentStage = plan.items.first(where: { $0.completedModes.isEmpty })?.stage ?? "全部完成"
                return [
                    ("作业数", "\(plan.items.count)", .accentColor),
                    ("已选", "\(selectedSetIndexes.count)", .blue),
                    ("已完成", "\(doneCount)", .green),
                    ("当前关卡", currentStage, .purple),
                ]
            } else if case .single(let detail) = preview {
                return [
                    ("关卡", detail.stage ?? "--", .accentColor),
                    ("作业 ID", detail.id, .blue),
                    ("干员数", "\(detail.operators.count)", .green),
                    ("循环次数", "\(copilot.loopTimesInt) 次", .purple),
                ]
            } else {
                return [
                    ("编队策略", config.copilotFormationMode.label, .accentColor),
                    ("作战模式", copilot.raidMode.label, .blue),
                    ("循环次数", "\(copilot.loopTimesInt) 次", .green),
                    ("助战策略", copilot.supportUsageEnum.label, .purple),
                ]
            }
        }()

        return LaPlumaSectionCard(
            icon: "info.circle.fill",
            title: "作业信息",
            subtitle: {
                if case .set(let plan) = preview { return plan.name }
                if case .single(let detail) = preview { return detail.title }
                return "当前默认执行参数概览"
            }(),
            tint: .blue
        ) {
            if preview != nil {
                Button("清除预览") {
                    preview = nil
                    copilotSearchResult = nil
                    copilotInputBinding.wrappedValue = ""
                }
                .font(.caption.weight(.semibold))
                .buttonStyle(.glass)
            }
        } bodyContent: {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    ForEach(metrics, id: \.0) { label, value, tint in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(label)
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(.secondary)
                            Text(value)
                                .font(.subheadline.bold())
                                .foregroundStyle(tint)
                                .lineLimit(1)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }

                if case .single(let detail) = preview, !detail.operators.isEmpty {
                    FlowWrapLayout() {
                        ForEach(Array(detail.operators.prefix(12)), id: \.self) { opName in
                            let owned = !boxLoaded || ownedOperatorNames.contains(opName)
                            Text(opName)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(owned ? Color.primary : Color.orange)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(
                                    (owned ? LaPlumaPalette.cardMutedFill(colorScheme) : Color.orange.opacity(0.16)),
                                    in: Capsule()
                                )
                        }
                    }
                }
            }
        }
    }

    private var macCopilotInlineSettingsCard: some View {
        let onChange = {
            scheduleConfigSave()
            if case .set(let plan) = preview {
                Task { await loadSetPreview(setId: plan.setId, preserveActivityFlag: true, autoDetectRaid: false) }
            }
        }

        return LaPlumaSectionCard(
            icon: "slider.horizontal.3",
            title: "执行设置",
            subtitle: "所有选项实时保存并作用于普通作业与作业集",
            tint: .indigo
        ) {
            EmptyView()
        } bodyContent: {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    LazyVGrid(columns: [
                        GridItem(.flexible(), spacing: 10),
                        GridItem(.flexible(), spacing: 10),
                        GridItem(.flexible(), spacing: 10),
                    ], spacing: 10) {
                        macSettingPicker("编队策略", selection: Binding(
                            get: { config.copilotFormationMode },
                            set: { config.copilotFormationMode = $0; onChange() }
                        )) {
                            ForEach(CombatFormationMode.allCases) { m in Text(m.label).tag(m) }
                        }

                        macSettingPicker("作战模式", selection: Binding(
                            get: { config.advancedParams.copilot.raidMode },
                            set: { config.advancedParams.copilot.raidMode = $0; onChange() }
                        )) {
                            ForEach(CombatRaidMode.allCases) { r in Text(r.fullLabel).tag(r) }
                        }

                        macSettingPicker("作业集模式", selection: Binding(
                            get: { config.setExecutionMode },
                            set: { config.setExecutionMode = $0; onChange() }
                        )) {
                            ForEach(CopilotSetExecutionMode.allCases) { m in Text(m.label).tag(m) }
                        }

                        VStack(alignment: .leading, spacing: 4) {
                            Text("循环次数")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                            HStack {
                                Text("\(config.advancedParams.copilot.loopTimesInt) 次")
                                    .font(.subheadline.bold())
                                    .monospacedDigit()
                                Spacer()
                                Stepper("", value: Binding(
                                    get: { config.advancedParams.copilot.loopTimesInt },
                                    set: { config.advancedParams.copilot.loopTimesInt = $0; onChange() }
                                ), in: 1...30)
                                .labelsHidden()
                            }
                            .padding(.horizontal, 10)
                            .frame(height: 32)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }

                        macSettingPicker("编队槽位", selection: Binding(
                            get: { config.advancedParams.copilot.formationIndex },
                            set: { config.advancedParams.copilot.formationIndex = $0; onChange() }
                        )) {
                            Text("当前编队").tag("")
                            ForEach(["1", "2", "3", "4"], id: \.self) { idx in Text("编队 \(idx)").tag(idx) }
                        }

                        macSettingPicker("助战使用模式", selection: Binding(
                            get: { config.advancedParams.copilot.supportUsageEnum },
                            set: { config.advancedParams.copilot.supportUsageEnum = $0; onChange() }
                        )) {
                            ForEach(CombatSupportUsage.allCases) { u in Text(u.label).tag(u) }
                        }
                    }

                    HStack(spacing: 10) {
                        LaPlumaTextField(
                            label: "指定助战干员名称",
                            placeholder: "留空自动匹配缺失干员",
                            text: Binding(
                                get: { config.advancedParams.copilot.supportName },
                                set: { config.advancedParams.copilot.supportName = $0; onChange() }
                            )
                        )
                        LaPlumaTextField(
                            label: "追加干员",
                            placeholder: "干员名:技能，逗号分隔",
                            text: Binding(
                                get: { config.advancedParams.copilot.userAdditional },
                                set: { config.advancedParams.copilot.userAdditional = $0; onChange() }
                            )
                        )
                    }

                    LazyVGrid(columns: [
                        GridItem(.flexible(), spacing: 10),
                        GridItem(.flexible(), spacing: 10),
                    ], spacing: 8) {
                        macSettingToggle("忽略等级/技能要求", isOn: Binding(
                            get: { config.advancedParams.copilot.ignoreRequirements },
                            set: { config.advancedParams.copilot.ignoreRequirements = $0; onChange() }
                        ))
                        macSettingToggle("理智不足时使用理智药", isOn: Binding(
                            get: { config.advancedParams.copilot.useSanityPotion },
                            set: { config.advancedParams.copilot.useSanityPotion = $0; onChange() }
                        ))
                        macSettingToggle("按信赖值填充空位", isOn: Binding(
                            get: { config.advancedParams.copilot.addTrust },
                            set: { config.advancedParams.copilot.addTrust = $0; onChange() }
                        ))
                        macSettingToggle("缺 1 名干员时允许助战补位", isOn: Binding(
                            get: { config.advancedParams.copilot.allowOneMissingOperator },
                            set: { config.advancedParams.copilot.allowOneMissingOperator = $0; onChange() }
                        ))
                    }
                }
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func macSettingPicker<T: Hashable, Content: View>(
        _ label: String,
        selection: Binding<T>,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Picker(label, selection: selection, content: content)
                .labelsHidden()
                .frame(maxWidth: .infinity, alignment: .leading)
                .frame(height: 32)
        }
    }

    private func macSettingToggle(_ title: String, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            Text(title)
                .font(.caption.weight(.medium))
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .tint(Color.accentColor)
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.55), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private var macSSSLeftOverview: some View {
        let uris = CopilotInputHelper.splitInputToArgs(config.taskInputs["ssscopilot"] ?? "")
        let loops = config.advancedParams.ssscopilot.loopTimesInt
        let tiles: [(String, String, Color)] = [
            ("作业数量", "\(uris.count)/1", uris.count == 1 ? .green : (uris.count > 1 ? .red : .secondary)),
            ("循环次数", "\(loops) 次", .purple),
            ("当前状态", isRunningOrWaiting ? "运行中" : (uris.count == 1 ? "就绪" : "待输入"), isRunningOrWaiting ? .green : .accentColor),
            ("执行命令", "ssscopilot", .blue),
        ]
        return LaPlumaSectionCard(
            icon: PrtsGlyph.shieldCheck.assetName,
            title: "执行概览",
            subtitle: "保全派驻单作业循环执行",
            tint: .purple
        ) {
            EmptyView()
        } bodyContent: {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                ForEach(tiles, id: \.0) { label, val, tint in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(label).font(.caption2).foregroundStyle(.secondary)
                        Text(val).font(.subheadline.bold()).foregroundStyle(tint).lineLimit(1)
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macSSSRightEditor: some View {
        let uris = CopilotInputHelper.splitInputToArgs(config.taskInputs["ssscopilot"] ?? "")
        let loops = config.advancedParams.ssscopilot.loopTimesInt
        return LaPlumaSectionCard(
            icon: "doc.text.fill",
            title: "作业输入",
            subtitle: "仅支持填写单个保全派驻 prts:// 神秘代码或本地路径",
            tint: .purple
        ) {
            HStack(spacing: 8) {
                LaPlumaBadge(text: "\(uris.count)/1 URI", tint: uris.count == 1 ? .green : .secondary)
                if !(config.taskInputs["ssscopilot"] ?? "").isEmpty {
                    Button("清空") { sssInputBinding.wrappedValue = "" }
                        .font(.caption.weight(.semibold))
                        .buttonStyle(.glass)
                }
            }
        } bodyContent: {
            VStack(alignment: .leading, spacing: 12) {
                TextField("粘贴保全派驻 prts:// 链接或本地作业路径", text: sssInputBinding, axis: .vertical)
                    .lineLimit(4...10)
                    .textFieldStyle(.plain)
                    .font(.callout.monospaced())
                    .frame(minWidth: 0, maxWidth: .infinity, alignment: .topLeading)
                    .padding(12)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                    }

                Spacer(minLength: 0)

                HStack {
                    Text("循环次数")
                        .font(.subheadline.weight(.semibold))
                    Spacer()
                    Text("\(loops) 次")
                        .font(.subheadline.bold())
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                    Stepper("", value: Binding(
                        get: { config.advancedParams.ssscopilot.loopTimesInt },
                        set: { config.advancedParams.ssscopilot.loopTimesInt = $0; scheduleConfigSave() }
                    ), in: 1...30)
                    .labelsHidden()
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macParadoxLeftSearch: some View {
        let uris = CopilotInputHelper.splitInputToArgs(config.taskInputs["paradoxcopilot"] ?? "")
        return LaPlumaSectionCard(
            icon: PrtsGlyph.operatorDossier.assetName,
            title: "干员搜索结果",
            subtitle: paradoxSearchResult.map { "找到 \($0.copilots.count) 份悖论模拟作业" } ?? "在顶部输入干员名搜索作业",
            tint: .accentColor
        ) {
            if paradoxSearchResult != nil {
                Button("清空结果") { paradoxSearchResult = nil }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.glass)
            }
        } bodyContent: {
            ScrollView {
                if let res = paradoxSearchResult, !res.copilots.isEmpty {
                    VStack(spacing: 6) {
                        ForEach(Array(res.copilots.prefix(14).enumerated()), id: \.element.id) { idx, entry in
                            let inQueue = uris.contains(entry.uri)
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 6) {
                                        Text(entry.uri)
                                            .font(.caption.monospaced().bold())
                                            .foregroundStyle(Color.accentColor)
                                        if idx == 0 {
                                            LaPlumaBadge(text: "推荐", tint: .green)
                                        }
                                    }
                                    if let views = entry.views {
                                        Text("浏览 \(views)")
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                Spacer()
                                Button(inQueue ? "已在队列" : "加入") {
                                    guard !inQueue else { return }
                                    let existing = config.taskInputs["paradoxcopilot"] ?? ""
                                    config.taskInputs["paradoxcopilot"] = existing.isEmpty ? entry.uri : "\(existing)\n\(entry.uri)"
                                    scheduleConfigSave()
                                }
                                .font(.caption.weight(.semibold))
                                .buttonStyle(.glass)
                                .disabled(inQueue)
                            }
                            .padding(9)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                } else {
                    VStack(spacing: 8) {
                        LaPlumaGlyphView(.operatorDossier, size: 26)
                            .foregroundStyle(.tertiary)
                        Text("在上方输入干员名（如古米、银灰）搜索高赞悖论作业")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 36)
                }
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macParadoxRightWorkspace: some View {
        let uris = CopilotInputHelper.splitInputToArgs(config.taskInputs["paradoxcopilot"] ?? "")
        let rawBinding = Binding<String>(
            get: { config.taskInputs["paradoxcopilot"] ?? "" },
            set: { config.taskInputs["paradoxcopilot"] = $0; scheduleConfigSave() }
        )

        return VStack(spacing: LaPlumaMetrics.sectionGap) {
            LaPlumaSectionCard(
                icon: "text.alignleft",
                title: "多行 URI 编辑器",
                subtitle: "每行一条 prts:// 神秘代码，支持批量粘贴",
                tint: .blue
            ) {
                if !uris.isEmpty {
                    Button("清空") {
                        config.taskInputs["paradoxcopilot"] = ""
                        scheduleConfigSave()
                    }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.glass)
                }
            } bodyContent: {
                TextField("prts://123456\nprts://234567", text: rawBinding, axis: .vertical)
                    .lineLimit(3...6)
                    .textFieldStyle(.plain)
                    .font(.callout.monospaced())
                    .frame(minWidth: 0, maxWidth: .infinity, alignment: .topLeading)
                    .padding(10)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                    }
            }

            LaPlumaSectionCard(
                icon: "list.number",
                title: "已识别队列",
                subtitle: "共 \(uris.count) 项悖论模拟待执行",
                tint: .accentColor
            ) {
                LaPlumaBadge(text: "\(uris.count) 项", tint: .accentColor)
            } bodyContent: {
                ScrollView {
                    if uris.isEmpty {
                        Text("队列为空，请从左侧搜索加入或在上方粘贴 URI")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 24)
                    } else {
                        VStack(spacing: 6) {
                            ForEach(uris.enumerated(), id: \.element) { idx, uri in
                                HStack(spacing: 8) {
                                    Text("\(idx + 1)")
                                        .font(.caption.bold())
                                        .monospacedDigit()
                                        .foregroundStyle(.tertiary)
                                        .frame(width: 22, alignment: .leading)
                                    Text(uri)
                                        .font(.callout.monospaced())
                                        .lineLimit(1)
                                    Spacer()
                                    Button("移除 \(uri)", systemImage: "xmark") {
                                        removeParadoxURI(at: idx, currentURIs: uris)
                                    }
                                    .labelStyle(.iconOnly)
                                    .font(.caption.bold())
                                    .foregroundStyle(.secondary)
                                    .buttonStyle(.plain)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                        }
                    }
                }
                .scrollIndicators(.never)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .frame(maxHeight: .infinity, alignment: .top)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    #endif

    // MARK: - iOS 27 Hero Running Spotlight (Sole Stop Surface)

    private var liveExecutionHeroCard: some View {
        let run = currentRun
        let prog = run?.progress
        let step = prog?.currentStep ?? appState.snapshot.execution.currentStep
        let total = prog?.totalSteps ?? appState.snapshot.execution.totalSteps
        let stage = prog?.currentStage?.trimmingCharacters(in: .whitespacesAndNewlines)
        let runMode = prog?.currentMode
        let isStopping = run?.state == "stopping"
        let tint: Color = isManualWaiting ? .accentColor : (isStopping ? .orange : .green)

        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 12) {
                ZStack {
                    Circle()
                        .fill(tint.opacity(colorScheme == .dark ? 0.22 : 0.14))
                        .frame(width: 40, height: 40)
                    Image(systemName: isManualWaiting ? "hand.tap.fill" : (isStopping ? "stop.circle.fill" : "play.fill"))
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(tint)
                }

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        if isManualWaiting {
                            Text("等待进入下一关")
                                .font(.system(size: 16, weight: .bold))
                        } else if let stage, !stage.isEmpty {
                            Text("\(isStopping ? "正在停止" : "正在打") \(stage)")
                                .font(.system(size: 16, weight: .bold))
                        } else if let step, step > 0 {
                            Text("\(isStopping ? "正在停止" : "正在执行") 第 \(step)\(total.map { "/\($0)" } ?? "") 关")
                                .font(.system(size: 16, weight: .bold).monospacedDigit())
                        } else {
                            Text(isStopping ? "正在停止" : appState.runningTaskTitle)
                                .font(.system(size: 16, weight: .bold))
                        }

                        if let runMode, !runMode.isEmpty {
                            let isRaid = runMode == "raid"
                            LaPlumaBadge(text: isRaid ? "突袭" : "普通", tint: isRaid ? .orange : .accentColor)
                        }
                    }

                    HStack(spacing: 6) {
                        if let step, step > 0, let total, total > 0 {
                            Text("第 \(step)/\(total) 项")
                                .monospacedDigit()
                        }
                        if let startedAt = run?.startedAt, !startedAt.isEmpty, !isManualWaiting {
                            if step != nil && (total ?? 0) > 0 { Text("·").foregroundStyle(.tertiary) }
                            HStack(spacing: 3) {
                                Text("已用时")
                                CombatElapsedTimerView(startedAtISO: startedAt)
                            }
                        }
                    }
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 12)

            if let msg = prog?.message,
               !msg.isEmpty,
               msg != "正在执行作业集",
               msg != "准备执行"
            {
                Text(msg)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 12)
            }

            if isManualWaiting {
                hairlineDivider
                VStack(alignment: .leading, spacing: 10) {
                    if let nextItem = currentManualNextItem {
                        HStack {
                            Text("下一关 · \(nextItem.name)")
                                .font(.system(size: 14, weight: .semibold))
                            Spacer()
                            Text(nextItem.uri)
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(.secondary)
                        }
                    }
                    Text("请在模拟器切入下一关准备界面后点击继续")
                        .font(.caption)
                        .foregroundStyle(.secondary)

                    GlassEffectContainer(spacing: 10) {
                        HStack(spacing: 10) {
                            Button {
                                hapticTrigger.toggle()
                                Task { await continueManualSet() }
                            } label: {
                                Label(isLaunching ? "执行中…" : "开始下一关", systemImage: "play.fill")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 30)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(isLaunching || !appState.serviceOnline)

                            Button {
                                hapticTrigger.toggle()
                                Task { await cancelManualSet() }
                            } label: {
                                Text("取消")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .padding(.horizontal, 14)
                                    .frame(height: 40)
                                    .glassEffect(.regular.interactive(), in: Capsule())
                            }
                            .buttonStyle(.plain)
                            .disabled(isLaunching)
                        }
                    }
                }
                .padding(16)
            } else if appState.isFlowRunning {
                GlassEffectContainer(spacing: 10) {
                    HStack(spacing: 10) {
                        Button {
                            appState.selectedTab = .dashboard
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: "tv")
                                    .font(.system(size: 12.5, weight: .semibold))
                                Text("看画面")
                                    .font(.system(size: 13, weight: .semibold))
                            }
                            .foregroundStyle(.primary)
                            .padding(.horizontal, 14)
                            .frame(height: 40)
                            .glassEffect(.regular.interactive(), in: Capsule())
                        }
                        .buttonStyle(.plain)

                        Button {
                            hapticTrigger.toggle()
                            Task { await appState.stopCurrentTask() }
                        } label: {
                            Label(isStopping ? "停止中…" : "停止执行", systemImage: "stop.fill")
                                .font(.system(size: 13.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .tint(.red)
                        .disabled(isStopping)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 2)
                .padding(.bottom, 16)
            }
        }
        .background { heroSurfaceBackground(tint: tint) }
        .overlay { heroSurfaceStroke(tint: tint) }
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 16, y: 8)
    }

    private var currentManualNextItem: CopilotSetPlanItem? {
        guard case .set(let plan) = preview else { return nil }
        let idx = waitingManualNextIndex ?? currentRun?.progress?.nextItemIndex ?? selectedSetIndexes.sorted().first ?? 0
        guard idx >= 0, idx < plan.items.count else { return plan.items.first }
        return plan.items[idx]
    }

    // MARK: - 1. Normal Copilot Workspace (iOS 27 Liquid Glass + Clean Inset-Divider List)

    private var copilotWorkspace: some View {
        VStack(spacing: 14) {
            if !isRunningOrWaiting {
                floatingSearchCapsule
                activityQuickPills
            }

            if let results = copilotSearchResult, !results.copilots.isEmpty {
                copilotSearchResultsCard(results)
            } else if case .set(let plan) = preview {
                copilotSetHeroCard(plan)
                copilotSetQueueCard(plan)
            } else if case .single(let detail) = preview {
                singleCopilotHeroCard(detail)
            } else if activityFallbackReady {
                activityFallbackHeroCard
            } else if !isRunningOrWaiting {
                copilotEmptyHeroCard
            }
        }
    }

    /// Clean floating glass capsule input — zero heavy outer box!
    private var floatingSearchCapsule: some View {
        let rawInput = config.taskInputs["copilot"] ?? ""
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let isLink = CopilotInputHelper.isLinkOrPathInput(rawInput)

        return HStack(spacing: 9) {
            Image(systemName: isLink ? "link" : "magnifyingglass")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(isLink ? Color.accentColor : Color.secondary)

            TextField("粘贴 prts:// 链接，或搜索关卡（如 EX-8）", text: copilotInputBinding)
                .font(.system(size: 14.5, design: isLink ? .monospaced : .default))
                .laPlumaAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { Task { await handleCopilotSubmit() } }

            if isLoadingPreview || isSearchingCopilot {
                ProgressView()
                    .controlSize(.small)
            } else if !rawInput.isEmpty {
                if !isLink {
                    Button("搜索") {
                        Task { await runCopilotSearch(query: trimmed) }
                    }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
                    .buttonStyle(.plain)
                }
                Button {
                    copilotInputBinding.wrappedValue = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 15)
        .frame(height: 44)
        .background(LaPlumaPalette.cardFill(colorScheme), in: Capsule())
        .overlay(
            Capsule()
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 10, y: 4)
    }

    /// Lightweight horizontal liquid-glass pills for the current event (hidden when already loaded & no alternatives)
    @ViewBuilder
    private var activityQuickPills: some View {
        let activity = appState.snapshot.activity
        if activity.isAvailable && (!activitySets.isEmpty || preview == nil) {
            ScrollView(.horizontal) {
                GlassEffectContainer(spacing: 8) {
                    HStack(spacing: 8) {
                        if !activitySets.isEmpty {
                            ForEach(activitySets.prefix(4).enumerated(), id: \.element.id) { idx, set in
                                let isLoaded = preview?.setId == set.id
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await loadActivityCandidate(set) }
                                } label: {
                                    HStack(spacing: 5) {
                                        Image(systemName: isLoaded ? "checkmark.circle.fill" : (idx == 0 ? "sparkles" : "list.bullet"))
                                            .font(.system(size: 11, weight: .semibold))
                                        Text(set.displayName)
                                            .font(.system(size: 12.5, weight: .semibold))
                                            .lineLimit(1)
                                        if let sc = set.stageCount {
                                            Text("\(sc)关")
                                                .font(.system(size: 11, weight: .medium).monospacedDigit())
                                                .foregroundStyle(.secondary)
                                        }
                                    }
                                    .foregroundStyle(isLoaded ? Color.accentColor : Color.primary)
                                    .padding(.horizontal, 12)
                                    .frame(height: 32)
                                    .glassEffect(.regular.interactive(), in: Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        } else {
                            Button {
                                hapticTrigger.toggle()
                                activityFallbackReady = true
                                preview = nil
                                copilotSearchResult = nil
                            } label: {
                                HStack(spacing: 5) {
                                    Image(systemName: "sparkles")
                                        .font(.system(size: 11, weight: .semibold))
                                    Text("当前活动：\(activity.name ?? activity.code ?? "进行中") · 逐关作战")
                                        .font(.system(size: 12.5, weight: .semibold))
                                }
                                .foregroundStyle(activityFallbackReady ? Color.orange : Color.accentColor)
                                .padding(.horizontal, 13)
                                .frame(height: 32)
                                .glassEffect(.regular.interactive(), in: Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .scrollIndicators(.never)
        }
    }

    // MARK: - Hero Spotlight Card for Copilot Set (Matching TrainingView iOS 27 DNA)

    private func copilotSetHeroCard(_ plan: CopilotSetPlan) -> some View {
        let total = plan.items.count
        let liveResults = runBelongsToPreviewSet ? (currentRun?.allTaskResults ?? []) : localSetResults
        let completedCount = total - selectedSetIndexes.count
        let failedCount = liveResults.count { $0.status == "failed" }
        let pendingCount = selectedSetIndexes.count
        let pct = total > 0 ? Int((Double(completedCount) / Double(total) * 100).rounded()) : 0
        let sortedSelected = selectedSetIndexes.sorted()
        let navStatus = setNavigationStatus(plan: plan, selectedIndexes: sortedSelected)
        let adv = config.advancedParams.copilot
        let heroTint: Color = failedCount > 0 ? .orange : (navStatus.warningText != nil ? .orange : .accentColor)

        return VStack(alignment: .leading, spacing: 0) {
            // Top Spotlight Header + Circular Progress Ring
            HStack(alignment: .center, spacing: 14) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(plan.name)
                        .font(.system(size: 17.5, weight: .bold))
                        .foregroundStyle(.primary)
                        .lineLimit(2)

                    HStack(spacing: 5) {
                        Text("prts://s\(plan.setId)")
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(.secondary)
                        Text("·")
                            .foregroundStyle(.tertiary)
                        Text("待打 \(pendingCount)/\(total)")
                            .font(.system(size: 12.5, weight: .medium).monospacedDigit())
                            .foregroundStyle(.secondary)
                        if navStatus.autoNavigable {
                            Text("·")
                                .foregroundStyle(.tertiary)
                            Text("自动进关")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(.green)
                        }
                    }
                    .lineLimit(1)

                    // Compact inline active toggles indicator (only shows active traits cleanly)
                    if adv.useSanityPotion || adv.addTrust || failedCount > 0 {
                        HStack(spacing: 6) {
                            if failedCount > 0 {
                                LaPlumaBadge(text: "失败 \(failedCount) 关", tint: .red)
                            }
                            if adv.useSanityPotion {
                                LaPlumaBadge(text: "自动吃药", tint: .green)
                            }
                            if adv.addTrust {
                                LaPlumaBadge(text: "带信赖", tint: .accentColor)
                            }
                        }
                        .padding(.top, 2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                heroProgressRing(pct: pct, tint: pendingCount == 0 ? .green : heroTint)
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 14)

            if let warningText = navStatus.warningText {
                hairlineDivider
                HStack(spacing: 8) {
                    Image(systemName: navStatus.icon)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(navStatus.tint)
                    Text(warningText)
                        .font(.system(size: 12.5))
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
            }

            // iOS 27 Liquid Glass Action Bar (Mode/Options Menu + Prominent CTA + Overflow Circle)
            if !isRunningOrWaiting {
                GlassEffectContainer(spacing: 10) {
                    HStack(spacing: 10) {
                        combatQuickOptionsMenu(refreshSetId: plan.setId)

                        Button {
                            hapticTrigger.toggle()
                            Task { await executeCopilotSet(plan: plan) }
                        } label: {
                            HStack(spacing: 6) {
                                if isLaunching {
                                    ProgressView().tint(.white).scaleEffect(0.75)
                                } else {
                                    Image(systemName: "play.fill")
                                        .font(.system(size: 12, weight: .bold))
                                }
                                Text(isLaunching ? "启动中…" : (pendingCount > 0 ? "开始执行 · \(pendingCount) 关" : "请勾选关卡"))
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .monospacedDigit()
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(pendingCount == 0 || isLaunching || !appState.serviceOnline)

                        Menu {
                            Button {
                                let raid = config.advancedParams.copilot.raidMode
                                let pending = plan.items.compactMap { $0.isCompleted(for: raid) ? nil : $0.index }
                                applySetSelection(Set(pending), setId: plan.setId)
                            } label: {
                                Label("仅选未完成", systemImage: "checklist.unchecked")
                            }

                            Button {
                                applySetSelection(Set(0..<total), setId: plan.setId)
                            } label: {
                                Label("全选全部关卡", systemImage: "checkmark.circle")
                            }

                            Button {
                                applySetSelection([], setId: plan.setId)
                            } label: {
                                Label("清空勾选", systemImage: "circle")
                            }

                            Divider()

                            Button(role: .destructive) {
                                showResetConfirm = true
                            } label: {
                                Label(isResettingProgress ? "重置中…" : "重置通关进度", systemImage: "arrow.counterclockwise")
                            }
                            .disabled(isResettingProgress)

                            Button {
                                preview = nil
                            } label: {
                                Label("关闭作业集", systemImage: "xmark.circle")
                            }
                        } label: {
                            Image(systemName: "ellipsis")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(.secondary)
                                .frame(width: 40, height: 40)
                                .glassEffect(.regular.interactive(), in: Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("作业集操作")
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 2)
                .padding(.bottom, 16)
            }
        }
        .background { heroSurfaceBackground(tint: heroTint) }
        .overlay { heroSurfaceStroke(tint: heroTint) }
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 16, y: 8)
    }

    // MARK: - Clean Apple-style Inset-Divider Stage Queue Card (Zero Nested Boxes!)

    private func copilotSetQueueCard(_ plan: CopilotSetPlan, embedded: Bool = false) -> some View {
        let liveResults = runBelongsToPreviewSet ? (currentRun?.allTaskResults ?? []) : localSetResults
        let activeItems = plan.items.filter { item in
            let matching = liveResults.filter { $0.itemIndex == item.index }
            let isRunning = matching.contains { $0.status == "running" }
            let isFailed = !isRunning && matching.contains { $0.status == "failed" }
            return isRunning || isFailed || selectedSetIndexes.contains(item.index)
        }
        let finishedItems = plan.items.filter { item in
            !activeItems.contains(where: { $0.index == item.index })
        }

        return VStack(spacing: 0) {
            // Card Header
            HStack(spacing: 8) {
                Text(activeItems.isEmpty ? "全部关卡已完成" : "待执行关卡")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                if !activeItems.isEmpty {
                    Text("\(activeItems.count)")
                        .font(.system(size: 12, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(.tertiary)
                }
                Spacer()
                if !finishedItems.isEmpty {
                    Button {
                        withAnimation(.spring(duration: 0.28, bounce: 0.12)) {
                            showCompletedStages.toggle()
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Text(showCompletedStages ? "收起已完成" : "已完成 \(finishedItems.count)")
                                .font(.system(size: 12, weight: .semibold))
                                .monospacedDigit()
                            Image(systemName: showCompletedStages ? "chevron.up" : "chevron.down")
                                .font(.system(size: 9.5, weight: .bold))
                        }
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .glassEffect(.regular.interactive(), in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            if !activeItems.isEmpty {
                hairlineDivider
                ForEach(Array(activeItems.enumerated()), id: \.element.id) { idx, item in
                    setStageRow(item: item, plan: plan, liveResults: liveResults)
                    if idx < activeItems.count - 1 {
                        insetRowDivider
                    }
                }
            } else if !showCompletedStages {
                hairlineDivider
                HStack(spacing: 10) {
                    Image(systemName: "checkmark.seal.fill")
                        .font(.system(size: 18))
                        .foregroundStyle(.green)
                    Text("当前模式下全部关卡均已通关，点击右上角可展开重选。")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
            }

            if showCompletedStages && !finishedItems.isEmpty {
                hairlineDivider
                HStack {
                    Text("已完成 / 已跳过")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.tertiary)
                    Spacer()
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 4)

                ForEach(Array(finishedItems.enumerated()), id: \.element.id) { idx, item in
                    setStageRow(item: item, plan: plan, liveResults: liveResults)
                    if idx < finishedItems.count - 1 {
                        insetRowDivider
                    }
                }
            }
        }
        .background(
            embedded ? Color.clear : LaPlumaPalette.cardFill(colorScheme),
            in: RoundedRectangle(cornerRadius: embedded ? 0 : 20, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: embedded ? 0 : 20, style: .continuous)
                .strokeBorder(embedded ? Color.clear : LaPlumaPalette.cardBorder(colorScheme), lineWidth: embedded ? 0 : 1)
        )
        .shadow(color: embedded ? .clear : LaPlumaPalette.cardShadow(colorScheme), radius: embedded ? 0 : 14, y: embedded ? 0 : 6)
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
        let isExpanded = expandedStageIndex == item.index
        let check = evaluateOperatorBox(item.operators)

        let statusText: String
        let statusTint: Color
        if isRunningItem {
            statusText = isRaidRunning ? "突袭中" : "执行中"
            statusTint = isRaidRunning ? .orange : .accentColor
        } else if isFailedItem {
            statusText = "失败"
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

        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Button {
                    guard !isCombatBusy else { return }
                    hapticTrigger.toggle()
                    var next = selectedSetIndexes
                    if next.contains(item.index) { next.remove(item.index) } else { next.insert(item.index) }
                    applySetSelection(next, setId: plan.setId)
                } label: {
                    Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(isSelected ? Color.accentColor : Color.secondary.opacity(0.45))
                }
                .buttonStyle(.plain)
                .disabled(isCombatBusy)

                Button {
                    withAnimation(.spring(duration: 0.24, bounce: 0.1)) {
                        expandedStageIndex = isExpanded ? nil : item.index
                    }
                } label: {
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 2.5) {
                            HStack(spacing: 6) {
                                Text(item.name)
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(isSelected || isRunningItem ? .primary : .secondary)
                                    .lineLimit(1)

                                if item.presetFormation {
                                    Text("预设编队")
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .foregroundStyle(Color.accentColor)
                                        .padding(.horizontal, 6.5)
                                        .padding(.vertical, 2)
                                        .background(Color.accentColor.opacity(0.14), in: Capsule())
                                } else if check.hasBoxData && !check.missing.isEmpty && isSelected {
                                    Text(check.missing.count == 1 ? "缺 1 · 助战" : "缺 \(check.missing.count) 人")
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .foregroundStyle(check.missing.count == 1 ? Color.orange : Color.red)
                                        .padding(.horizontal, 6.5)
                                        .padding(.vertical, 2)
                                        .background((check.missing.count == 1 ? Color.orange : Color.red).opacity(0.15), in: Capsule())
                                }
                            }

                            HStack(spacing: 5) {
                                Text(item.uri)
                                    .font(.system(size: 11.5, design: .monospaced))
                                    .foregroundStyle(.secondary)
                                if let diff = item.difficultyShortLabel {
                                    Text("· \(diff)")
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(.secondary)
                                }
                                if let doneText = item.completedSummary {
                                    Text("· \(doneText)")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .foregroundStyle(.green)
                                }
                            }
                        }

                        Spacer(minLength: 4)

                        Text(statusText)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(statusTint)

                        if !item.operators.isEmpty {
                            Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                                .font(.system(size: 10.5, weight: .semibold))
                                .foregroundStyle(.tertiary)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(isRunningItem ? statusTint.opacity(0.09) : Color.clear)

            if isExpanded {
                VStack(alignment: .leading, spacing: 9) {
                    if !item.operators.isEmpty {
                        operatorBoxSummaryHeader(check: check, totalCount: item.operators.count)
                        operatorChipsView(operators: item.operators, limit: 12)
                    }

                    if !isRunningOrWaiting {
                        GlassEffectContainer(spacing: 8) {
                            HStack(spacing: 8) {
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await executeSingleStageInSet(plan: plan, item: item) }
                                } label: {
                                    HStack(spacing: 5) {
                                        Image(systemName: "play.fill")
                                            .font(.system(size: 10, weight: .bold))
                                        Text(isFailedItem ? "单独重试" : "单打此关")
                                            .font(.system(size: 12, weight: .semibold))
                                    }
                                    .foregroundStyle(Color.accentColor)
                                    .padding(.horizontal, 12)
                                    .frame(height: 30)
                                    .glassEffect(.regular.interactive(), in: Capsule())
                                }
                                .buttonStyle(.plain)
                                .disabled(isCombatBusy || !appState.serviceOnline)

                                if let stage = item.stage, !stage.isEmpty {
                                    Button {
                                        Task { await runCopilotSearch(query: stage) }
                                    } label: {
                                        HStack(spacing: 5) {
                                            Image(systemName: "arrow.triangle.2.circlepath")
                                                .font(.system(size: 10.5, weight: .semibold))
                                            Text("换一份作业")
                                                .font(.system(size: 12, weight: .medium))
                                        }
                                        .foregroundStyle(.secondary)
                                        .padding(.horizontal, 12)
                                        .frame(height: 30)
                                        .glassEffect(.regular.interactive(), in: Capsule())
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(isSearchingCopilot)
                                }
                            }
                        }
                    }
                }
                .padding(.leading, 48)
                .padding(.trailing, 16)
                .padding(.bottom, 13)
            }
        }
    }

    // MARK: - Single Copilot Hero Card (Matching TrainingView iOS 27 DNA)

    private func singleCopilotHeroCard(_ detail: SingleCopilotDetail) -> some View {
        let check = evaluateOperatorBox(detail.operators)
        let loops = config.advancedParams.copilot.loopTimesInt

        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        if let stage = detail.stage, !stage.isEmpty {
                            Text(stage)
                                .font(.system(size: 17.5, weight: .bold))
                        }
                        LaPlumaBadge(
                            text: detail.difficultyLabel,
                            tint: detail.difficultyLabel.contains("突袭") ? .orange : .accentColor
                        )
                    }
                    Text(detail.title)
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(2)
                    Text(detail.uri)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                Button {
                    preview = nil
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: 30, height: 30)
                        .glassEffect(.regular.interactive(), in: Circle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 14)

            if !detail.operators.isEmpty {
                hairlineDivider
                VStack(alignment: .leading, spacing: 8) {
                    operatorBoxSummaryHeader(check: check, totalCount: detail.operators.count)
                    operatorChipsView(operators: detail.operators, limit: 16)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }

            if let notes = detail.details, !notes.isEmpty {
                hairlineDivider
                Text(notes)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(4)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)
            }

            if !isRunningOrWaiting {
                GlassEffectContainer(spacing: 10) {
                    HStack(spacing: 10) {
                        combatQuickOptionsMenu(refreshSetId: nil)

                        Button {
                            hapticTrigger.toggle()
                            Task { await executeCurrentCopilot() }
                        } label: {
                            Label(
                                isLaunching ? "启动中…" : (loops > 1 ? "立即执行 · \(loops) 次" : "立即执行"),
                                systemImage: "play.fill"
                            )
                            .font(.system(size: 13.5, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isLaunching || !appState.serviceOnline)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 2)
                .padding(.bottom, 16)
            }
        }
        .background { heroSurfaceBackground(tint: .accentColor) }
        .overlay { heroSurfaceStroke(tint: .accentColor) }
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 16, y: 8)
    }

    // MARK: - Activity Fallback & Empty Cards

    private var activityFallbackHeroCard: some View {
        let activityName = appState.snapshot.activity.name ?? appState.snapshot.activity.code ?? "当前活动"
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "sparkles")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(.orange)
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(activityName) · 逐关自动作战")
                        .font(.system(size: 16, weight: .bold))
                    Text("未匹配到整套合集，将按活动关卡逐关自动搜作业执行")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button {
                    activityFallbackReady = false
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.secondary)
                        .frame(width: 28, height: 28)
                        .glassEffect(.regular.interactive(), in: Circle())
                }
                .buttonStyle(.plain)
            }

            if !isRunningOrWaiting {
                GlassEffectContainer(spacing: 10) {
                    HStack(spacing: 10) {
                        combatQuickOptionsMenu(refreshSetId: nil)
                        Button {
                            hapticTrigger.toggle()
                            Task { await runActivityFallback() }
                        } label: {
                            Label(isLaunching ? "启动中…" : "开始逐关作战", systemImage: "play.fill")
                                .font(.system(size: 13.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isLaunching || !appState.serviceOnline)
                    }
                }
            }
        }
        .padding(16)
        .background { heroSurfaceBackground(tint: .orange) }
        .overlay { heroSurfaceStroke(tint: .orange) }
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 16, y: 8)
    }

    private var copilotEmptyHeroCard: some View {
        let rawInput = config.taskInputs["copilot"] ?? ""
        let isLocalPath = rawInput.hasPrefix("/") || rawInput.hasPrefix("~/")

        return LaPlumaCard(cornerRadius: 22, padding: 20) {
            VStack(spacing: 10) {
                LaPlumaGlyphView(.combat, size: 28)
                    .foregroundStyle(.secondary)
                Text(isLocalPath ? "已输入本地作业路径" : "粘贴链接或搜索关卡")
                    .font(.headline)
                Text(isLocalPath ? rawInput : "支持 prts:// 单作业、prts://s 作业集自动解析，或直接输入关卡名（如 EX-8）搜索。")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                if isLocalPath {
                    Button {
                        hapticTrigger.toggle()
                        Task { await executeCurrentCopilot() }
                    } label: {
                        Label("执行本地作业", systemImage: "play.fill")
                            .font(.system(size: 13.5, weight: .semibold))
                            .padding(.horizontal, 18)
                            .frame(height: 30)
                    }
                    .buttonStyle(.glassProminent)
                    .padding(.top, 4)
                    .disabled(isLaunching || !appState.serviceOnline)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
        }
    }

    // MARK: - Search Results Card (Clean Inset-Divider List)

    private func copilotSearchResultsCard(_ result: CopilotSearchResponse, embedded: Bool = false) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text(result.stage.map { "关卡 \($0) 作业" } ?? "搜索结果")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.secondary)
                Text("\(result.copilots.count)")
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.tertiary)
                Spacer()
                Button("关闭") { copilotSearchResult = nil }
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            hairlineDivider

            ForEach(Array(result.copilots.enumerated()), id: \.element.id) { idx, entry in
                let isRec = result.recommended?.uri == entry.uri || (result.recommended == nil && idx == 0)
                HStack(spacing: 12) {
                    Button {
                        Task { await applyAndPreviewURI(entry.uri) }
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(entry.displayTitle)
                                .font(.system(size: 14.5, weight: .semibold))
                                .foregroundStyle(.primary)
                                .multilineTextAlignment(.leading)
                                .lineLimit(2)
                            HStack(spacing: 6) {
                                Text(entry.uri)
                                    .font(.system(size: 11.5, design: .monospaced))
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
                                        .font(.system(size: 11))
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)

                    Button {
                        hapticTrigger.toggle()
                        Task { await executeSingleURI(entry.uri, title: entry.displayTitle) }
                    } label: {
                        Text("执行")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(Color.accentColor)
                            .padding(.horizontal, 12)
                            .frame(height: 30)
                            .glassEffect(.regular.interactive(), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(isCombatBusy || !appState.serviceOnline)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)

                if idx < result.copilots.count - 1 {
                    hairlineDivider
                }
            }
        }
        .background(
            embedded ? Color.clear : LaPlumaPalette.cardFill(colorScheme),
            in: RoundedRectangle(cornerRadius: embedded ? 0 : 20, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: embedded ? 0 : 20, style: .continuous)
                .strokeBorder(embedded ? Color.clear : LaPlumaPalette.cardBorder(colorScheme), lineWidth: embedded ? 0 : 1)
        )
        .shadow(color: embedded ? .clear : LaPlumaPalette.cardShadow(colorScheme), radius: embedded ? 0 : 14, y: embedded ? 0 : 6)
    }

    // MARK: - iOS 27 Native Liquid Glass Quick Options Menu (Replaces Ugly Multi-Pill Bar)

    private func combatQuickOptionsMenu(refreshSetId: String?) -> some View {
        let adv = config.advancedParams.copilot
        return Menu {
            Section("作战难度") {
                ForEach(CombatRaidMode.allCases) { r in
                    Button {
                        guard config.advancedParams.copilot.raidMode != r else { return }
                        hapticTrigger.toggle()
                        config.advancedParams.copilot.raidMode = r
                        scheduleConfigSave()
                        if let setId = refreshSetId {
                            Task { await loadSetPreview(setId: setId, preserveActivityFlag: true, autoDetectRaid: false) }
                        }
                    } label: {
                        if adv.raidMode == r {
                            Label(r.fullLabel, systemImage: "checkmark")
                        } else {
                            Text(r.fullLabel)
                        }
                    }
                }
            }

            Section("快捷开关") {
                Button {
                    hapticTrigger.toggle()
                    config.advancedParams.copilot.useSanityPotion.toggle()
                    scheduleConfigSave()
                } label: {
                    Label(
                        "理智不足时吃药",
                        systemImage: adv.useSanityPotion ? "checkmark.circle.fill" : "circle"
                    )
                }

                Button {
                    hapticTrigger.toggle()
                    config.advancedParams.copilot.addTrust.toggle()
                    scheduleConfigSave()
                } label: {
                    Label(
                        "空位填信赖干员",
                        systemImage: adv.addTrust ? "checkmark.circle.fill" : "circle"
                    )
                }
            }

            Divider()

            Button {
                showSettingsSheet = true
            } label: {
                Label("更多执行设置…", systemImage: "slider.horizontal.3")
            }
        } label: {
            HStack(spacing: 5) {
                Text(adv.raidMode == .both ? "普+突" : adv.raidMode.label)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(adv.raidMode == .normal ? Color.primary : Color.orange)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 13)
            .frame(height: 40)
            .glassEffect(.regular.interactive(), in: Capsule())
        }
        .buttonStyle(.plain)
    }

    // MARK: - 2. SSS Copilot Workspace (iOS 27 Native Card)

    private var sssWorkspace: some View {
        let uris = CopilotInputHelper.splitInputToArgs(config.taskInputs["ssscopilot"] ?? "")
        let loops = config.advancedParams.ssscopilot.loopTimesInt

        return VStack(spacing: 14) {
            HStack(spacing: 9) {
                Image(systemName: "link")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(.secondary)
                TextField("粘贴保全派驻 prts:// 链接或本地路径", text: sssInputBinding)
                    .font(.system(size: 14.5, design: .monospaced))
                    .laPlumaAutocapitalization(.never)
                    .autocorrectionDisabled()
                if !(config.taskInputs["ssscopilot"] ?? "").isEmpty {
                    Button { sssInputBinding.wrappedValue = "" } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(.tertiary)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 15)
            .frame(height: 44)
            .background(LaPlumaPalette.cardFill(colorScheme), in: Capsule())
            .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
            .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 10, y: 4)

            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 12) {
                    LaPlumaGlyphView(.shieldCheck, size: 20)
                        .foregroundStyle(.purple)
                        .frame(width: 36, height: 36)
                        .background(Color.purple.opacity(colorScheme == .dark ? 0.2 : 0.12), in: Circle())

                    VStack(alignment: .leading, spacing: 2) {
                        Text("保全派驻")
                            .font(.system(size: 16.5, weight: .bold))
                        Text(uris.isEmpty ? "填写单个 SSS 神秘代码即可开始" : (uris.count == 1 ? uris[0] : "仅支持单个作业链接"))
                            .font(.system(size: 12.5, design: uris.count == 1 ? .monospaced : .default))
                            .foregroundStyle(uris.count > 1 ? .red : .secondary)
                            .lineLimit(1)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 16)
                .padding(.bottom, 14)

                hairlineDivider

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
                            .font(.system(size: 15, weight: .medium))
                        Spacer()
                        Text("\(loops) 次")
                            .font(.system(size: 15, weight: .semibold).monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)

                if !isRunningOrWaiting {
                    Button {
                        hapticTrigger.toggle()
                        Task { await executeSSS(uris: uris) }
                    } label: {
                        Label(isLaunching ? "启动中…" : "执行保全派驻 · \(loops) 次", systemImage: "play.fill")
                            .font(.system(size: 13.5, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                    }
                    .buttonStyle(.glassProminent)
                    .padding(.horizontal, 16)
                    .padding(.top, 4)
                    .padding(.bottom, 16)
                    .disabled(uris.count != 1 || isCombatBusy || !appState.serviceOnline)
                }
            }
            .background { heroSurfaceBackground(tint: .purple) }
            .overlay { heroSurfaceStroke(tint: .purple) }
            .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 16, y: 8)
        }
    }

    // MARK: - 3. Paradox Copilot Workspace (Floating Search Capsule + Inset Queue Card)

    private var paradoxWorkspace: some View {
        let uris = CopilotInputHelper.splitInputToArgs(config.taskInputs["paradoxcopilot"] ?? "")
        let trimmedInput = paradoxInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let isDirectLink = CopilotInputHelper.isLinkOrPathInput(trimmedInput)

        return VStack(spacing: 14) {
            // Floating Capsule Search / Direct Add Bar
            HStack(spacing: 9) {
                Image(systemName: isDirectLink ? "link" : "magnifyingglass")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(.secondary)
                TextField("搜干员名（如古米、银灰）或粘贴 prts://", text: $paradoxInput)
                    .font(.system(size: 14.5, design: isDirectLink ? .monospaced : .default))
                    .laPlumaAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(isDirectLink ? .done : .search)
                    .onSubmit { Task { await handleParadoxInputSubmit() } }

                if isSearchingParadox {
                    ProgressView().controlSize(.small)
                } else if !paradoxInput.isEmpty {
                    Button(isDirectLink ? "加入" : "搜索") {
                        Task { await handleParadoxInputSubmit() }
                    }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
                    .buttonStyle(.plain)

                    Button { paradoxInput = "" } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(.tertiary)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 15)
            .frame(height: 44)
            .background(LaPlumaPalette.cardFill(colorScheme), in: Capsule())
            .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
            .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 10, y: 4)

            if let res = paradoxSearchResult, !res.copilots.isEmpty {
                VStack(spacing: 0) {
                    HStack {
                        Text("搜索结果")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                        Text("\(res.copilots.count)")
                            .font(.system(size: 12, weight: .semibold, design: .rounded))
                            .foregroundStyle(.tertiary)
                        Spacer()
                        Button("收起") { paradoxSearchResult = nil }
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)

                    hairlineDivider

                    ForEach(Array(res.copilots.prefix(8).enumerated()), id: \.element.id) { idx, entry in
                        let inQueue = uris.contains(entry.uri)
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Text(entry.uri)
                                        .font(.system(size: 13.5, weight: .semibold, design: .monospaced))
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
                            Button {
                                hapticTrigger.toggle()
                                appendParadoxURI(entry.uri)
                            } label: {
                                Text(inQueue ? "已加入" : "加入")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(inQueue ? .secondary : Color.accentColor)
                                    .padding(.horizontal, 12)
                                    .frame(height: 28)
                                    .glassEffect(.regular.interactive(), in: Capsule())
                            }
                            .buttonStyle(.plain)
                            .disabled(inQueue)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        if idx < min(res.copilots.count, 8) - 1 {
                            hairlineDivider
                        }
                    }
                }
                .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 14, y: 6)
            }

            // Paradox Queue Card
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Text("执行队列")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    Text("\(uris.count)")
                        .font(.system(size: 12, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(.tertiary)
                    Spacer()
                    if !uris.isEmpty {
                        Button("清空") {
                            config.taskInputs["paradoxcopilot"] = ""
                            scheduleConfigSave()
                        }
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)

                hairlineDivider

                if uris.isEmpty {
                    VStack(spacing: 6) {
                        LaPlumaGlyphView(.operatorDossier, size: 24)
                            .foregroundStyle(.tertiary)
                        Text("队列为空")
                            .font(.subheadline.weight(.semibold))
                        Text("在上方搜索干员名或粘贴链接加入批量队列")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 22)
                } else {
                    ForEach(uris.enumerated(), id: \.element) { idx, uri in
                        HStack(spacing: 10) {
                            Text("\(idx + 1)")
                                .font(.caption.weight(.semibold))
                                .monospacedDigit()
                                .foregroundStyle(.tertiary)
                                .frame(width: 22, alignment: .leading)
                            Text(uri)
                                .font(.subheadline.monospaced())
                                .lineLimit(1)
                            Spacer()
                            Button("移除 \(uri)", systemImage: "xmark") {
                                removeParadoxURI(at: idx, currentURIs: uris)
                            }
                            .labelStyle(.iconOnly)
                            .font(.caption.bold())
                            .foregroundStyle(.secondary)
                            #if os(iOS)
                            .frame(minWidth: 44, minHeight: 44)
                            #else
                            .frame(width: 26, height: 26)
                            #endif
                            .contentShape(.rect)
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        if idx < uris.count - 1 {
                            hairlineDivider
                        }
                    }

                    if !isRunningOrWaiting {
                        Button {
                            hapticTrigger.toggle()
                            Task { await executeParadox(uris: uris) }
                        } label: {
                            Label(isLaunching ? "启动中…" : "执行悖论模拟 · \(uris.count) 项", systemImage: "play.fill")
                                .font(.system(size: 13.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .padding(.horizontal, 16)
                        .padding(.top, 8)
                        .padding(.bottom, 16)
                        .disabled(isCombatBusy || !appState.serviceOnline)
                    }
                }
            }
            .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
            .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 14, y: 6)
        }
    }

    // MARK: - Shared iOS 27 Visual Primitives (Matching TrainingView)

    private var hairlineDivider: some View {
        Rectangle()
            .fill(LaPlumaPalette.divider(colorScheme))
            .frame(height: 1)
            .padding(.horizontal, 16)
    }

    private var insetRowDivider: some View {
        Rectangle()
            .fill(LaPlumaPalette.divider(colorScheme))
            .frame(height: 1)
            .padding(.leading, 48)
            .padding(.trailing, 16)
    }

    private func heroSurfaceBackground(tint: Color) -> some View {
        ZStack(alignment: .topLeading) {
            LaPlumaPalette.cardFill(colorScheme)
            RadialGradient(
                colors: [
                    tint.opacity(colorScheme == .dark ? 0.16 : 0.10),
                    Color.clear,
                ],
                center: .topLeading,
                startRadius: 8,
                endRadius: 210
            )
        }
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private func heroSurfaceStroke(tint: Color) -> some View {
        RoundedRectangle(cornerRadius: 24, style: .continuous)
            .strokeBorder(
                LinearGradient(
                    colors: [
                        tint.opacity(colorScheme == .dark ? 0.36 : 0.24),
                        LaPlumaPalette.cardBorder(colorScheme),
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                ),
                lineWidth: 1
            )
    }

    private func heroProgressRing(pct: Int, tint: Color) -> some View {
        let clamped = min(max(pct, 0), 100)
        return ZStack {
            Circle()
                .stroke(LaPlumaPalette.divider(colorScheme), lineWidth: 4.5)
            Circle()
                .trim(from: 0, to: CGFloat(clamped) / 100.0)
                .stroke(tint, style: StrokeStyle(lineWidth: 4.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Text("\(clamped)%")
                .font(.system(size: 11.5, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.primary)
        }
        .frame(width: 46, height: 46)
    }

    // MARK: - Operator Box Check & Navigation Helpers

    private func setNavigationStatus(
        plan: CopilotSetPlan,
        selectedIndexes: [Int]
    ) -> (autoNavigable: Bool, icon: String, tint: Color, warningText: String?) {
        if config.setExecutionMode == .manual {
            return (false, "hand.tap", .accentColor, "手动逐关模式：每关打完后暂停，切到下一关再继续。")
        }
        guard !selectedIndexes.isEmpty else {
            return (false, "sparkles", .accentColor, nil)
        }
        let hasUnsupported = selectedIndexes.contains { idx in
            guard idx >= 0, idx < plan.items.count else { return false }
            let specialOK = activityPreflight?.specialStages ?? false
            return !CopilotInputHelper.isAutoNavigableStage(plan.items[idx].stage) && !specialOK
        }
        if hasUnsupported {
            return (false, "exclamationmark.triangle.fill", .orange, "含 EX / 特殊关卡，开始前请先在模拟器中打开活动地图。")
        }
        if let preflight = activityPreflight {
            let nav = preflight.canAutoNavigate(items: plan.items, selectedIndexes: selectedIndexes)
            if nav.autoNavigable {
                return (true, "checkmark.circle.fill", .green, nil)
            }
            if nav.matched {
                return (false, "info.circle.fill", .orange, preflight.reason ?? "无自动导航资源，开始前请先手动进入活动地图。")
            }
        }
        return (false, "info.circle.fill", .secondary, nil)
    }

    private func evaluateOperatorBox(_ operators: [String]) -> OperatorBoxCheck {
        var owned: [String] = []
        var missing: [String] = []
        var roles: [String] = []
        for raw in operators {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            if (trimmed.hasPrefix("[") && trimmed.hasSuffix("]"))
                || (trimmed.hasPrefix("【") && trimmed.hasSuffix("】"))
            {
                roles.append(trimmed)
                continue
            }
            let baseName = normalizedOperatorName(trimmed)
            if !boxLoaded || ownedOperatorNames.isEmpty {
                owned.append(trimmed)
            } else if ownedOperatorNames.contains(baseName) {
                owned.append(trimmed)
            } else {
                missing.append(trimmed)
            }
        }
        return OperatorBoxCheck(
            owned: owned,
            missing: missing,
            roles: roles,
            hasBoxData: boxLoaded && !ownedOperatorNames.isEmpty
        )
    }

    private func normalizedOperatorName(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        for sep in ["(", "（", ":", "：", " "] {
            if let range = s.range(of: sep) {
                s = String(s[..<range.lowerBound])
            }
        }
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    @ViewBuilder
    private func operatorBoxSummaryHeader(check: OperatorBoxCheck, totalCount: Int) -> some View {
        HStack(spacing: 6) {
            Text("所需干员 · \(totalCount)")
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)

            if check.hasBoxData {
                if check.missing.isEmpty {
                    Text("Box 齐备")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.green)
                } else if check.missing.count == 1 {
                    let willBorrow = config.advancedParams.copilot.supportUsageEnum != .none
                        || config.advancedParams.copilot.allowOneMissingOperator
                    Text(willBorrow ? "缺 1 人 · 助战补位" : "缺 1 人")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.orange)
                } else {
                    Text("缺 \(check.missing.count) 人")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.red)
                }
            }
        }
    }

    private func operatorChipsView(operators: [String], limit: Int) -> some View {
        FlowWrapLayout(horizontalSpacing: 6, verticalSpacing: 6) {
            ForEach(operators.prefix(limit).enumerated(), id: \.offset) { _, op in
                let trimmed = op.trimmingCharacters(in: .whitespacesAndNewlines)
                let isRole = (trimmed.hasPrefix("[") && trimmed.hasSuffix("]"))
                    || (trimmed.hasPrefix("【") && trimmed.hasSuffix("】"))
                let isMissing = boxLoaded && !ownedOperatorNames.isEmpty && !isRole
                    && !ownedOperatorNames.contains(normalizedOperatorName(trimmed))

                HStack(spacing: 4) {
                    if isMissing {
                        Circle()
                            .fill(Color.orange)
                            .frame(width: 5, height: 5)
                    }
                    Text(trimmed)
                        .font(.system(size: 11.5, weight: isMissing ? .semibold : .medium))
                        .foregroundStyle(isMissing ? Color.orange : (isRole ? Color.secondary : Color.primary))
                }
                .padding(.horizontal, 8.5)
                .padding(.vertical, 3.5)
                .background(
                    isMissing
                        ? Color.orange.opacity(colorScheme == .dark ? 0.18 : 0.12)
                        : LaPlumaPalette.cardMutedFill(colorScheme),
                    in: Capsule()
                )
            }
            if operators.count > limit {
                Text("+\(operators.count - limit)")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3.5)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
            }
        }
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
        async let boxTask = try? appState.client.fetchOperBoxData()
        if let list = await candsTask { activitySets = list }
        if let pf = await preflightTask { activityPreflight = pf }
        if let box = await boxTask {
            ownedOperatorNames = Set(box.operators.filter(\.own).map { normalizedOperatorName($0.name) })
            boxLoaded = true
        }

        syncManualWaitingFromRun()
        syncActiveCopilotSetFromRun()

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
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            guard !Task.isCancelled else { return }
            do {
                try await appState.client.saveCombatConfig(snapshot)
            } catch is CancellationError {
                return
            } catch {
                appState.showToast("作业配置保存失败：\(error.localizedDescription)", isError: true)
            }
        }
    }

    private func scheduleAutoPreviewIfURI(_ raw: String) {
        autoPreviewTask?.cancel()
        let first = CopilotInputHelper.splitInputToArgs(raw).first ?? ""
        guard CopilotInputHelper.parseURI(first) != nil else { return }
        autoPreviewTask = Task {
            try? await Task.sleep(for: .milliseconds(320))
            guard !Task.isCancelled else { return }
            await previewInput(raw, silentError: true)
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
        if let sid = run.effectiveSetId, preview?.setId != sid {
            Task { await loadSetPreview(setId: sid, preserveActivityFlag: false, silentError: true, autoDetectRaid: false) }
        }
    }

    private func syncActiveCopilotSetFromRun() {
        let copilotOps: Set<String> = ["run_copilot_set", "run_copilot_set_manual", "run_current_activity_copilots"]
        guard let run = currentRun,
              run.isActive,
              let op = run.operationId,
              copilotOps.contains(op)
        else {
            hydratedRunSetKey = nil
            return
        }
        guard let sid = run.effectiveSetId,
              !sid.isEmpty,
              sid.allSatisfy(\.isNumber)
        else { return }
        if preview?.setId == sid { return }
        let key = "\(run.runId):\(sid)"
        guard hydratedRunSetKey != key else { return }
        hydratedRunSetKey = key
        let targetURI = "prts://s\(sid)"
        let currentParsed = CopilotInputHelper.parseURI(
            CopilotInputHelper.splitInputToArgs(config.taskInputs["copilot"] ?? "").first ?? ""
        )
        if currentParsed?.isSet != true || currentParsed?.id != sid {
            config.taskInputs["copilot"] = targetURI
        }
        if op == "run_current_activity_copilots" {
            activityPrefillSetId = sid
        }
        Task {
            await loadSetPreview(
                setId: sid,
                preserveActivityFlag: op == "run_current_activity_copilots",
                silentError: true,
                autoDetectRaid: false
            )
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

    private func inferredDefaultRaidMode(name: String?, stages: [String?] = []) -> CombatRaidMode {
        CopilotInputHelper.defaultRaidMode(name: name, stages: stages)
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
                let targetKey = "single:\(detail.id)"
                if lastAutoRaidTargetKey != targetKey {
                    lastAutoRaidTargetKey = targetKey
                    let inferred = inferredDefaultRaidMode(name: detail.title, stages: [detail.stage])
                    if config.advancedParams.copilot.raidMode != inferred {
                        config.advancedParams.copilot.raidMode = inferred
                        scheduleConfigSave()
                    }
                }
            } catch {
                if !silentError {
                    appState.showToast("加载作业失败：\(error.localizedDescription)", isError: true)
                }
            }
        }
    }

    private func loadSetPreview(
        setId: String,
        preserveActivityFlag: Bool,
        silentError: Bool = false,
        autoDetectRaid: Bool = true
    ) async {
        isLoadingPreview = true
        defer { isLoadingPreview = false }
        do {
            var raid = config.advancedParams.copilot.raidMode
            var plan = try await appState.client.fetchCopilotSetPlan(setId: setId, raid: raid.rawValue)
            let targetKey = "set:\(plan.setId)"
            if autoDetectRaid && lastAutoRaidTargetKey != targetKey {
                lastAutoRaidTargetKey = targetKey
                let inferred = inferredDefaultRaidMode(
                    name: plan.name,
                    stages: plan.items.flatMap { [$0.name, $0.stage] }
                )
                if inferred != raid {
                    raid = inferred
                    config.advancedParams.copilot.raidMode = inferred
                    scheduleConfigSave()
                    if let refreshed = try? await appState.client.fetchCopilotSetPlan(setId: setId, raid: inferred.rawValue) {
                        plan = refreshed
                    }
                }
            }
            copilotSearchResult = nil
            preview = .set(plan)
            if !preserveActivityFlag, activityPrefillSetId != setId {
                activityPrefillSetId = nil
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
            if expandedStageIndex == nil || !plan.items.contains(where: { $0.index == expandedStageIndex }) {
                expandedStageIndex = selectedSetIndexes.sorted().first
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
            expandedStageIndex = 0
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
            appState.showToast("已加载作业集，请确认关卡后开始执行")
            return
        }
        if case .set(let plan) = preview {
            await executeCopilotSet(plan: plan)
            return
        }
        let singleTitle = preview.flatMap {
            if case .single(let d) = $0 { return d.title }
            return nil
        } ?? first
        await executeSingleURI(first, title: singleTitle, extraURIs: Array(args.dropFirst()))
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

    private func executeSingleStageInSet(plan: CopilotSetPlan, item: CopilotSetPlanItem) async {
        await executeCopilotSet(plan: plan, overrideIndexes: [item.index])
    }

    private func executeCopilotSet(plan: CopilotSetPlan, overrideIndexes: [Int]? = nil) async {
        let selected = overrideIndexes ?? selectedSetIndexes.sorted()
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

        if config.setExecutionMode == .manual && overrideIndexes == nil {
            await startManualSet(plan: plan, raid: raid, selected: selected, isActivityPrefilled: isActivityPrefilled)
            return
        }

        isLaunching = true
        defer { isLaunching = false }
        localSetResults = []
        appState.showToast(overrideIndexes != nil ? "已启动单关执行" : "已启动作业集连续执行")
        let options = config.buildExecutionOptions(
            forceSanityPotion: useActivityNav,
            nativeDelegation: useActivityNav ? false : nil
        )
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
            if overrideIndexes == nil {
                applySetSelection(Set(res.pendingIndexes), setId: plan.setId)
            }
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
        } catch is CancellationError {
            return
        } catch {
            appState.showToast("作业集执行失败：\(error.localizedDescription)", isError: true)
            await appState.refreshDashboard()
        }
    }

    private func startManualSet(plan: CopilotSetPlan, raid: String, selected: [Int], isActivityPrefilled: Bool) async {
        isLaunching = true
        defer { isLaunching = false }
        localSetResults = []
        waitingManualRunId = nil
        appState.showToast("已启动手动作业集")
        let options = config.buildExecutionOptions(forceSanityPotion: isActivityPrefilled)
        do {
            let res = try await appState.client.startManualCopilotSet(
                setId: plan.setId,
                raid: raid,
                selectedIndexes: selected,
                options: options
            )
            handleManualSetResult(res, setId: plan.setId)
            await appState.refreshDashboard(forceSklandSync: true)
        } catch is CancellationError {
            return
        } catch {
            appState.showToast("手动作业集失败：\(error.localizedDescription)", isError: true)
            await appState.refreshDashboard()
        }
    }

    private func continueManualSet() async {
        guard let runId = activeManualRunId else { return }
        isLaunching = true
        defer { isLaunching = false }
        let setId = preview?.setId ?? currentRun?.progress?.setId
        let options = config.buildExecutionOptions(forceSanityPotion: activityPrefillSetId != nil && activityPrefillSetId == setId)
        do {
            let res = try await appState.client.continueManualCopilotSet(runId: runId, options: options)
            handleManualSetResult(res, setId: setId)
            await appState.refreshDashboard(forceSklandSync: true)
        } catch is CancellationError {
            return
        } catch {
            appState.showToast("继续失败：\(error.localizedDescription)", isError: true)
            await appState.refreshDashboard()
        }
    }

    private func cancelManualSet() async {
        if let runId = activeManualRunId {
            do {
                try await appState.client.stopTask(runId: runId)
            } catch {
                appState.showToast("取消手动作业集失败：\(error.localizedDescription)", isError: true)
                return
            }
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

    private func runActivityFallback() async {
        isLaunching = true
        defer { isLaunching = false }
        appState.showToast("已启动当前活动逐关作业")
        let options = config.buildExecutionOptions(forceSanityPotion: true)
        do {
            _ = try await appState.client.runActivityBattle(
                setId: nil,
                raid: config.advancedParams.copilot.raidMode.rawValue,
                selectedIndexes: [],
                options: options
            )
            appState.showToast("当前活动逐关作业执行完成")
            await appState.refreshDashboard(forceSklandSync: true)
        } catch is CancellationError {
            return
        } catch {
            appState.showToast("活动作业失败：\(error.localizedDescription)", isError: true)
            await appState.refreshDashboard()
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

    private func handleParadoxInputSubmit() async {
        let trimmed = paradoxInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if CopilotInputHelper.isLinkOrPathInput(trimmed) {
            for token in CopilotInputHelper.splitInputToArgs(trimmed) {
                appendParadoxURI(token)
            }
            paradoxInput = ""
        } else {
            await runParadoxSearch(query: trimmed)
        }
    }

    private func runParadoxSearch(query: String) async {
        guard !query.isEmpty, !isSearchingParadox else { return }
        isSearchingParadox = true
        defer { isSearchingParadox = false }
        do {
            let res = try await appState.client.searchParadox(operatorName: query)
            paradoxSearchResult = res
            if res.copilots.isEmpty {
                appState.showToast("未找到「\(query)」悖论作业", isError: true)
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
