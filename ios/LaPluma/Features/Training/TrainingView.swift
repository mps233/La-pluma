import LaPlumaCore
import SwiftUI

struct TrainingView: View {
    @Environment(AppState.self) var appState
    @Environment(\.colorScheme) var colorScheme

    private enum Mode: String, CaseIterable, Identifiable {
        case elite = "精英化"
        case mastery = "技能专精"
        case module = "模组"
        var id: String { rawValue }
        var icon: String {
            switch self {
            case .elite: return PrtsGlyph.training.assetName
            case .mastery: return PrtsGlyph.mastery.assetName
            case .module: return "puzzlepiece.extension"
            }
        }
    }

    private enum EliteStatusFilter: String, CaseIterable, Identifiable {
        case trainable = "trainable"
        case owned = "owned"
        case all = "all"
        var id: String { rawValue }
        var label: String {
            switch self {
            case .trainable: return "可养成"
            case .owned: return "已拥有"
            case .all: return "全部"
            }
        }
    }

    private enum MasteryStatusFilter: String, CaseIterable, Identifiable {
        case eligible = "eligible"
        case owned = "owned"
        case all = "all"
        var id: String { rawValue }
        var label: String {
            switch self {
            case .eligible: return "可专精"
            case .owned: return "已拥有"
            case .all: return "全部"
            }
        }
    }

    @State private var mode: Mode = .elite
    @State var hapticTrigger = false

    // MARK: - Elite State
    @State private var trainingQueue: [TrainingQueueDetailedItem] = []
    @State private var trainingSettings = TrainingAutomationSettings()
    @State private var eliteOperators: [TrainingOperatorCandidate] = []
    @State private var eliteLoading = false
    @State private var eliteError: String?
    @State private var eliteSearch = ""
    @State private var eliteRarity: Int? = nil
    @State private var eliteStatusFilter: EliteStatusFilter = .trainable
    @State private var eliteNeedsElite2 = true
    @State private var eliteVisibleCount = 18
    @State private var pendingEliteIDs: Set<String> = []
    @State private var currentPlan: TrainingPlanResponse?
    @State private var isGeneratingPlan = false
    @State private var planRequestToken = 0
    @State private var showPlanDetailSheet = false
    @State private var showEliteCatalogSheet = false

    // MARK: - Mastery State
    @State private var masteryStatus: MasteryQueueStatus?
    @State private var masteryPreflight: MasteryPreflightResponse?
    @State private var masteryCatalog: [MasteryCandidate] = []
    @State private var masteryLoading = false
    @State private var masteryCatalogError: String?
    @State private var masterySearch = ""
    @State private var masteryRarity: Int? = nil
    private enum MasteryProgressFilter: String, CaseIterable, Identifiable {
        case all
        case incomplete
        case unmastered
        case mastered
        case maxed
        var id: String { rawValue }
        var label: String {
            switch self {
            case .all: return "全部专精"
            case .incomplete: return "未满专"
            case .unmastered: return "完全未专"
            case .mastered: return "已有专精"
            case .maxed: return "已全专三"
            }
        }
    }

    @State private var masteryStatusFilter: MasteryStatusFilter = .eligible
    @State private var masteryProgressFilter: MasteryProgressFilter = .all
    @State private var masteryVisibleCount = 18
    @State private var showMasteryCatalogSheet = false
    @State private var selectedMasteryCandidate: MasteryCandidate?
    @State private var masteryActionBusy = false
    @State private var pendingRemoveMastery: MasteryQueueItem?

    // MARK: - Module State
    @State var moduleQueue: [ModuleQueueItem] = []
    @State var moduleSettings = TrainingAutomationSettings(autoSwitch: true, notifyOnComplete: true)
    @State var modulePlan: TrainingPlanResponse?
    @State var moduleSmartStagesSynced = false
    @State var moduleSmartStageCount = 0
    @State var moduleOperators: [ModuleOperatorCandidate] = []
    @State var moduleHasData = true
    @State var moduleHasSklandEquips = true
    @State var moduleLoading = false
    @State var moduleError: String?
    @State var moduleSyncingGameData = false
    @State var moduleSearch = ""
    @State var moduleRarity: Int? = nil
    @State var moduleStatusFilter: ModuleStatusFilter = .upgradable
    @State var moduleStateFilter: ModuleStateFilter = .all
    @State var moduleVisibleCount = 18
    @State var pendingModuleIDs: Set<String> = []
    @State var showModuleCatalogSheet = false
    @State var showModulePlanDetailSheet = false
    @State var selectedModuleOperator: ModuleOperatorCandidate?

    let catalogColumns = [
        GridItem(.flexible(), spacing: 10),
        GridItem(.flexible(), spacing: 10),
        GridItem(.flexible(), spacing: 10),
    ]

    var body: some View {
        Group {
            #if os(macOS)
            macTrainingWorkspace
            #else
            ScrollView {
                VStack(spacing: LaPlumaMetrics.sectionGap) {
                    LaPlumaSegmentedBar(
                        options: Mode.allCases,
                        selection: $mode,
                        label: { $0.rawValue },
                        icon: { $0.icon }
                    )

                    switch mode {
                    case .elite:
                        eliteWorkspaceContent
                    case .mastery:
                        masteryWorkspaceContent
                    case .module:
                        moduleWorkspaceContent
                    }
                }
                .laPlumaDesktopReadable()
            }
            .scrollIndicators(.never)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .refreshable { await loadAll() }
            #endif
        }
        .background { LaPlumaBackdrop() }
        .navigationTitle("干员养成")
        .laPlumaInlineNavigationTitle()
        #if os(iOS)
        .toolbar {
            ToolbarItem(placement: .laPlumaTrailing) {
                Button(mode == .elite ? "添加养成目标" : (mode == .mastery ? "添加专精目标" : "添加模组目标"), systemImage: "plus") {
                    hapticTrigger.toggle()
                    switch mode {
                    case .elite:
                        eliteVisibleCount = max(eliteVisibleCount, 18)
                        showEliteCatalogSheet = true
                    case .mastery:
                        masteryVisibleCount = max(masteryVisibleCount, 18)
                        showMasteryCatalogSheet = true
                    case .module:
                        moduleVisibleCount = max(moduleVisibleCount, 18)
                        showModuleCatalogSheet = true
                    }
                }
            }
        }
        #endif
        .task {
            consumePendingTrainingMode()
            #if os(macOS)
            eliteVisibleCount = 72
            masteryVisibleCount = 48
            moduleVisibleCount = 72
            #endif
            await loadAll()
            #if os(macOS)
            async let _ = loadEliteCatalog()
            async let _ = loadMasteryCatalog()
            async let _ = loadModuleCatalog()
            #endif
            while !Task.isCancelled {
                let st = masteryStatus?.campaign.status ?? "idle"
                let active = ["running", "probing", "starting", "waiting"].contains(st)
                do { try await Task.sleep(for: .seconds(active ? 5 : 20)) } catch { break }
                if mode == .mastery || active {
                    if let updated = try? await appState.client.fetchMasteryStatus() {
                        masteryStatus = updated
                    }
                }
            }
        }
        .onChange(of: appState.pendingTrainingMode) { _, _ in
            consumePendingTrainingMode()
        }
        .task(id: eliteStatusFilter) {
            #if os(macOS)
            eliteVisibleCount = 72
            #else
            eliteVisibleCount = 18
            #endif
            await loadEliteCatalog()
        }
        .task(id: masteryStatusFilter) {
            #if os(macOS)
            masteryVisibleCount = 48
            #else
            masteryVisibleCount = 18
            #endif
            await loadMasteryCatalog()
        }
        .task(id: moduleStatusFilter) {
            #if os(macOS)
            moduleVisibleCount = 72
            #else
            moduleVisibleCount = 18
            #endif
            await loadModuleCatalog()
        }
        .sheet(isPresented: $showEliteCatalogSheet) {
            eliteCatalogSheet
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .scrollIndicators(.never)
        }
        .sheet(isPresented: $showMasteryCatalogSheet) {
            masteryCatalogSheet
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .scrollIndicators(.never)
        }
        .sheet(isPresented: $showModuleCatalogSheet) {
            moduleCatalogSheet
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .scrollIndicators(.never)
        }
        .sheet(item: $selectedModuleOperator) { candidate in
            let queued = moduleQueue.filter { $0.operatorId == candidate.id }
            ModuleTargetSheet(
                candidate: candidate,
                queuedItems: queued,
                onQueueUpdated: { updated in applyModuleQueueResponse(updated) }
            )
            #if os(macOS)
            .frame(minWidth: 560, idealWidth: 660, minHeight: 460, idealHeight: 580)
            #endif
        }
        .sheet(isPresented: $showModulePlanDetailSheet) {
            if let plan = modulePlan {
                TrainingPlanDetailSheet(plan: plan)
                    #if os(macOS)
                    .frame(minWidth: 640, idealWidth: 760, minHeight: 480, idealHeight: 600)
                    #endif
                    .scrollIndicators(.never)
            }
        }
        #if os(macOS)
        .onChange(of: selectedMasteryCandidate) { _, candidate in
            guard let candidate else { return }
            let queued = (masteryStatus?.items ?? []).filter { $0.operatorId == candidate.id }
            selectedMasteryCandidate = nil
            withAnimation(.spring(duration: 0.26, bounce: 0.14)) {
                appState.macMasteryPicker = AppState.MasteryPickerPresentation(
                    candidate: candidate,
                    queuedItems: queued,
                    onAdded: { Task { await loadMasteryData() } }
                )
            }
        }
        #endif
        .sheet(isPresented: $showPlanDetailSheet) {
            if let plan = currentPlan {
                TrainingPlanDetailSheet(plan: plan)
                    #if os(macOS)
                    .frame(minWidth: 640, idealWidth: 760, minHeight: 480, idealHeight: 600)
                    #endif
                    .scrollIndicators(.never)
            }
        }
        .alert("移除专精目标", item: $pendingRemoveMastery) { item in
            Button("移除目标", role: .destructive) {
                Task { await removeMasteryItem(item) }
            }
            Button("取消", role: .cancel) {}
        } message: { item in
            Text("将从队列移除「\(item.operatorName) · \(item.skillName)」，已确认的专精等级会一起清空。")
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    // MARK: - macOS Single-Screen 2-Column TrainingWorkspaceShell (Catalog Left | Queue Right)

    #if os(macOS)
    private var macTrainingWorkspace: some View {
        let g = LaPlumaMetrics.sectionGap
        return VStack(alignment: .leading, spacing: g) {
            HStack(spacing: 12) {
                LaPlumaSegmentedBar(
                    options: Mode.allCases,
                    selection: $mode,
                    label: { $0.rawValue },
                    icon: { $0.icon }
                )

                Spacer(minLength: 8)

                if appState.snapshot.skland.configured {
                    Button {
                        Task {
                            await appState.syncSkland()
                            await loadAll()
                            await loadEliteCatalog()
                            await loadMasteryCatalog()
                            await loadModuleCatalog()
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "arrow.clockwise")
                                .font(.caption.weight(.semibold))
                            Text(appState.isSyncingSkland ? "同步中…" : "同步森空岛")
                                .font(.caption.weight(.semibold))
                        }
                        .padding(.horizontal, 12)
                        .frame(height: 30)
                    }
                    .buttonStyle(.glass)
                    .disabled(appState.isSyncingSkland)
                }
            }

            GeometryReader { geo in
                let rightW = floor(min(max(geo.size.width * 0.39, 340), 460))
                let leftW = max(360, geo.size.width - g - rightW)
                HStack(alignment: .top, spacing: g) {
                    switch mode {
                    case .elite:
                        macEliteCatalogPanel
                            .frame(width: leftW, height: geo.size.height)
                        macEliteQueueColumn
                            .frame(width: rightW, height: geo.size.height)
                    case .mastery:
                        macMasteryCatalogPanel
                            .frame(width: leftW, height: geo.size.height)
                        macMasteryQueueColumn
                            .frame(width: rightW, height: geo.size.height)
                    case .module:
                        macModuleCatalogPanel
                            .frame(width: leftW, height: geo.size.height)
                        macModuleQueueColumn
                            .frame(width: rightW, height: geo.size.height)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(g)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var macEliteCatalogPanel: some View {
        let queuedIDs = Set(trainingQueue.map(\.operatorId))
        let list = filteredEliteOperators
        let desktopCols = [GridItem(.adaptive(minimum: 118), spacing: 10)]

        return LaPlumaSectionCard(
            icon: PrtsGlyph.training.assetName,
            title: "添加养成目标",
            subtitle: "点击干员卡片直接加入右侧队列（优先刷取首位目标）",
            tint: .accentColor
        ) {
            LaPlumaBadge(text: "共 \(list.count) 名", tint: .accentColor)
        } bodyContent: {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    searchField(placeholder: "搜索干员名称", text: $eliteSearch)
                    rarityMenu(selection: $eliteRarity)
                    Menu {
                        ForEach(EliteStatusFilter.allCases) { opt in
                            Button {
                                eliteStatusFilter = opt
                            } label: {
                                HStack {
                                    Text(opt.label)
                                    if eliteStatusFilter == opt { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    } label: {
                        filterPillLabel(title: eliteStatusFilter.label, icon: "line.3.horizontal.decrease.circle")
                    }
                    .laPlumaCleanMenu()

                    Button {
                        eliteNeedsElite2.toggle()
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: eliteNeedsElite2 ? "checkmark.circle.fill" : "line.3.horizontal.decrease")
                                .font(.system(size: 11, weight: .semibold))
                            Text("未精二")
                                .font(.system(size: 12, weight: .semibold))
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(eliteNeedsElite2 ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                        .foregroundStyle(eliteNeedsElite2 ? .white : .secondary)
                    }
                    .buttonStyle(.plain)
                }

                ScrollView {
                    if eliteLoading && eliteOperators.isEmpty {
                        ProgressView("正在读取干员…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else if let eliteError, eliteOperators.isEmpty {
                        catalogErrorCard(title: "干员列表加载失败", message: eliteError) {
                            Task { await loadEliteCatalog() }
                        }
                    } else if list.isEmpty {
                        VStack(spacing: 8) {
                            LaPlumaGlyphView(.training, size: 24).foregroundStyle(.secondary)
                            Text("暂无匹配干员").font(.subheadline.weight(.semibold))
                            Button("查看全部干员") {
                                eliteSearch = ""
                                eliteRarity = nil
                                eliteNeedsElite2 = false
                                eliteStatusFilter = .all
                            }
                            .buttonStyle(.glass)
                            .controlSize(.small)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 36)
                    } else {
                        VStack(spacing: 12) {
                            LazyVGrid(columns: desktopCols, spacing: 10) {
                                ForEach(Array(list.prefix(eliteVisibleCount))) { op in
                                    let inQueue = queuedIDs.contains(op.id)
                                    let pending = pendingEliteIDs.contains(op.id)
                                    let owned = op.owned ?? true
                                    let canAdd = (op.canTrain ?? (owned && (op.currentElite ?? 0) < 2)) && !inQueue
                                    let levelPart = op.currentLevel.flatMap { $0 > 0 ? " · \($0)级" : nil } ?? ""
                                    let levelSummary: String? = owned ? "精\(op.currentElite ?? 0)\(levelPart)" : nil
                                    let isAlreadyE2 = op.disabledReason == "already_elite2" || (op.currentElite ?? 0) >= 2
                                    let badgeText: String = {
                                        if pending { return "添加中…" }
                                        if inQueue { return "已在队列" }
                                        if canAdd { return "可养成" }
                                        if !owned { return "未拥有" }
                                        if op.hasMaterialData == false { return "暂无数据" }
                                        if isAlreadyE2 { return "已精二" }
                                        return "不可养成"
                                    }()
                                    let queuedTint = Color.laPlumaMasteryAccent(colorScheme)
                                    let badgeTint: Color = {
                                        if pending || canAdd { return .accentColor }
                                        if inQueue { return queuedTint }
                                        if isAlreadyE2 { return .orange }
                                        return .secondary
                                    }()

                                    operatorCatalogTile(
                                        id: op.id,
                                        name: op.name,
                                        subtitle: "\(Self.formatProfession(op.profession)) · \(op.rarity)★",
                                        badgeText: badgeText,
                                        badgeTint: badgeTint,
                                        meta: levelSummary ?? (owned ? "已拥有" : "未招募"),
                                        cornerIndicator: inQueue ? .queued(queuedTint) : nil,
                                        dimWhenDisabled: !inQueue,
                                        interactive: canAdd && !pending
                                    ) {
                                        hapticTrigger.toggle()
                                        Task { await addEliteOperator(op) }
                                    }
                                }
                            }
                            .opacity(eliteLoading ? 0.65 : 1)

                            if list.count > eliteVisibleCount {
                                paginationFooter(visible: min(eliteVisibleCount, list.count), total: list.count, step: 72) {
                                    eliteVisibleCount += 72
                                }
                            }
                        }
                    }
                }
                .scrollIndicators(.never)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macEliteQueueColumn: some View {
        ScrollView {
            VStack(spacing: LaPlumaMetrics.sectionGap) {
                if let currentTarget = trainingQueue.first {
                    let backlog = Array(trainingQueue.dropFirst())
                    eliteHeroCard(for: currentTarget)
                    if !backlog.isEmpty {
                        eliteBacklogCard(backlog: backlog)
                    }
                } else {
                    eliteEmptyStateCard
                }
                eliteAutomationSettingsCard
            }
        }
        .scrollIndicators(.never)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private var macMasteryCatalogPanel: some View {
        let list = filteredMasteryCatalog
        let queuedByOp = Dictionary(grouping: masteryStatus?.items ?? [], by: \.operatorId)
        let desktopCols = [GridItem(.adaptive(minimum: 122), spacing: 10)]

        return LaPlumaSectionCard(
            icon: PrtsGlyph.mastery.assetName,
            title: "添加专精目标",
            subtitle: "点选已精二干员配置目标技能专精等级",
            tint: Color.laPlumaMasteryAccent(colorScheme)
        ) {
            LaPlumaBadge(text: "共 \(list.count) 名", tint: Color.laPlumaMasteryAccent(colorScheme))
        } bodyContent: {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    searchField(placeholder: "搜索干员名称", text: $masterySearch)
                    rarityMenu(selection: $masteryRarity)
                    Menu {
                        ForEach(MasteryStatusFilter.allCases) { opt in
                            Button {
                                masteryStatusFilter = opt
                            } label: {
                                HStack {
                                    Text(opt.label)
                                    if masteryStatusFilter == opt { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    } label: {
                        filterPillLabel(title: masteryStatusFilter.label, icon: "line.3.horizontal.decrease.circle")
                    }
                    .laPlumaCleanMenu()

                    Menu {
                        ForEach(MasteryProgressFilter.allCases) { opt in
                            Button {
                                masteryProgressFilter = opt
                                masteryVisibleCount = 48
                            } label: {
                                HStack {
                                    Text(opt.label)
                                    if masteryProgressFilter == opt { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    } label: {
                        filterPillLabel(title: masteryProgressFilter.label, icon: "sparkles")
                    }
                    .laPlumaCleanMenu()
                }

                ScrollView {
                    if masteryLoading && masteryCatalog.isEmpty {
                        ProgressView("正在读取可专精干员…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else if let masteryCatalogError, masteryCatalog.isEmpty {
                        catalogErrorCard(title: "可专精干员加载失败", message: masteryCatalogError) {
                            Task { await loadMasteryCatalog() }
                        }
                    } else if list.isEmpty {
                        VStack(spacing: 8) {
                            LaPlumaGlyphView(.mastery, size: 24).foregroundStyle(.secondary)
                            Text("暂无可专精干员").font(.subheadline.weight(.semibold))
                            Button("清除筛选") {
                                masterySearch = ""
                                masteryRarity = nil
                                masteryStatusFilter = .all
                                masteryProgressFilter = .all
                            }
                            .buttonStyle(.glass)
                            .controlSize(.small)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 36)
                    } else {
                        VStack(spacing: 12) {
                            LazyVGrid(columns: desktopCols, spacing: 10) {
                                ForEach(Array(list.prefix(masteryVisibleCount))) { op in
                                    let queued = queuedByOp[op.id] ?? []
                                    let activeQueued = queued.filter { $0.phase != "completed" && $0.phase != "skipped" }
                                    let activeRunningItem = activeQueued.first { ["training", "running", "starting", "verifying"].contains($0.phase) }
                                    let disabledText = Self.masteryDisabledLabel(op.disabledReason)
                                    let knownLevels = op.skills.compactMap(\.currentMastery)
                                    let hasKnown = !knownLevels.isEmpty
                                    let masteredCount = knownLevels.count { $0 > 0 }
                                    let allMaxed = hasKnown && knownLevels.count == op.skills.count && knownLevels.allSatisfy { $0 >= 3 }
                                    let badgeText: String = {
                                        guard op.eligible else { return disabledText }
                                        if let running = activeRunningItem {
                                            return "\(running.skillIndex)技能 专精中"
                                        }
                                        if let only = activeQueued.first, activeQueued.count == 1 {
                                            return "\(only.skillIndex)技能 队列中"
                                        }
                                        if activeQueued.count > 1 {
                                            return "队列 \(activeQueued.count) 项"
                                        }
                                        if allMaxed { return "全专三" }
                                        if hasKnown { return masteredCount > 0 ? "已专 \(masteredCount)/\(op.skills.count)" : "未专精" }
                                        return "精二 · \(op.skillCount) 技能"
                                    }()
                                    let badgeTint: Color = {
                                        guard op.eligible else { return .secondary }
                                        if !activeQueued.isEmpty { return Color.laPlumaMasteryAccent(colorScheme) }
                                        if allMaxed { return .orange }
                                        if hasKnown && masteredCount == 0 { return .secondary }
                                        return Color.laPlumaMasteryAccent(colorScheme)
                                    }()
                                    let queuedTooltip: String = activeQueued.map {
                                        "\($0.skillIndex)技能：M\($0.confirmedLevel)→M\($0.targetLevel)（\(masteryPhaseText($0.phase))）"
                                    }.joined(separator: " · ")

                                    let masteryTint = Color.laPlumaMasteryAccent(colorScheme)
                                    operatorCatalogTile(
                                        id: op.id,
                                        name: op.name,
                                        subtitle: "\(Self.formatProfession(op.profession)) · \(op.rarity)★",
                                        badgeText: badgeText,
                                        badgeTint: badgeTint,
                                        meta: nil,
                                        skillMasteries: hasKnown ? op.skills : [],
                                        queuedSkillIndices: Set(activeQueued.map(\.skillIndex)),
                                        cornerIndicator: activeRunningItem != nil
                                            ? .running(masteryTint)
                                            : (activeQueued.isEmpty ? nil : .queued(masteryTint)),
                                        interactive: op.eligible
                                    ) {
                                        hapticTrigger.toggle()
                                        selectedMasteryCandidate = op
                                    }
                                    .help(queuedTooltip)
                                }
                            }
                            .opacity(masteryLoading ? 0.65 : 1)

                            if list.count > masteryVisibleCount {
                                paginationFooter(visible: min(masteryVisibleCount, list.count), total: list.count, step: 48) {
                                    masteryVisibleCount += 48
                                }
                            }
                        }
                    }
                }
                .scrollIndicators(.never)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macMasteryQueueColumn: some View {
        ScrollView {
            VStack(spacing: LaPlumaMetrics.sectionGap) {
                masteryWorkspaceContent
            }
        }
        .scrollIndicators(.never)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
    #endif

    // MARK: - 1A. Elite Catalog Sheet (Web 3-Column Grid)

    private var filteredEliteOperators: [TrainingOperatorCandidate] {
        let q = eliteSearch.trimmingCharacters(in: .whitespacesAndNewlines)
        return eliteOperators.filter { op in
            if let eliteRarity, op.rarity != eliteRarity { return false }
            if eliteNeedsElite2 && (op.currentElite ?? 0) >= 2 { return false }
            if !q.isEmpty, !op.name.localizedStandardContains(q), !op.id.localizedStandardContains(q) {
                return false
            }
            return true
        }
    }

    private var eliteCatalogSheet: some View {
        let queuedIDs = Set(trainingQueue.map(\.operatorId))
        let list = filteredEliteOperators

        return NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    // Filter Bar
                    VStack(spacing: 8) {
                        searchField(placeholder: "搜索干员名称", text: $eliteSearch)

                        HStack(spacing: 7) {
                            rarityMenu(selection: $eliteRarity)
                            Menu {
                                ForEach(EliteStatusFilter.allCases) { opt in
                                    Button {
                                        eliteStatusFilter = opt
                                    } label: {
                                        HStack {
                                            Text(opt.label)
                                            if eliteStatusFilter == opt { Image(systemName: "checkmark") }
                                        }
                                    }
                                }
                            } label: {
                                filterPillLabel(title: eliteStatusFilter.label, icon: "line.3.horizontal.decrease.circle")
                            }

                            Button {
                                eliteNeedsElite2.toggle()
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: eliteNeedsElite2 ? "checkmark.circle.fill" : "line.3.horizontal.decrease")
                                        .font(.system(size: 11, weight: .semibold))
                                    Text("未精二")
                                        .font(.system(size: 12, weight: .semibold))
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(eliteNeedsElite2 ? Color.accentColor : LaPlumaPalette.cardFill(colorScheme), in: Capsule())
                                .overlay(Capsule().strokeBorder(eliteNeedsElite2 ? Color.accentColor : LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                                .foregroundStyle(eliteNeedsElite2 ? .white : .secondary)
                            }
                            .buttonStyle(.plain)

                            Spacer(minLength: 0)
                        }

                        HStack {
                            Text(eliteLoading && eliteOperators.isEmpty ? "正在读取干员…" : "共 \(list.count) 名\(eliteStatusFilter.label) · 点击卡片加入队列")
                                .font(.caption)
                                .monospacedDigit()
                                .foregroundStyle(.secondary)
                            Spacer()
                            if !trainingQueue.isEmpty {
                                Text("队列 \(trainingQueue.count)")
                                    .font(.caption.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(Color.accentColor)
                            }
                        }
                    }

                    if eliteLoading && eliteOperators.isEmpty {
                        LaPlumaCard {
                            ProgressView("正在读取干员…")
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 28)
                        }
                    } else if let eliteError, eliteOperators.isEmpty {
                        catalogErrorCard(title: "干员列表加载失败", message: eliteError) {
                            Task { await loadEliteCatalog() }
                        }
                    } else if list.isEmpty {
                        LaPlumaCard {
                            VStack(spacing: 8) {
                                LaPlumaGlyphView(.training, size: 24).foregroundStyle(.secondary)
                                Text("暂无匹配干员").font(.subheadline.weight(.semibold))
                                Button("查看全部干员") {
                                    eliteSearch = ""
                                    eliteRarity = nil
                                    eliteNeedsElite2 = false
                                    eliteStatusFilter = .all
                                }
                                .buttonStyle(.glass)
                                .controlSize(.small)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 22)
                        }
                    } else {
                        LazyVGrid(columns: catalogColumns, spacing: 10) {
                            ForEach(Array(list.prefix(eliteVisibleCount))) { op in
                                let inQueue = queuedIDs.contains(op.id)
                                let pending = pendingEliteIDs.contains(op.id)
                                let owned = op.owned ?? true
                                let canAdd = (op.canTrain ?? (owned && (op.currentElite ?? 0) < 2)) && !inQueue
                                let levelPart = op.currentLevel.flatMap { $0 > 0 ? " · \($0)级" : nil } ?? ""
                                let levelSummary: String? = owned ? "精\(op.currentElite ?? 0)\(levelPart)" : nil
                                let isAlreadyE2 = op.disabledReason == "already_elite2" || (op.currentElite ?? 0) >= 2
                                let badgeText: String = {
                                    if pending { return "添加中…" }
                                    if inQueue { return "已在队列" }
                                    if canAdd { return "可养成" }
                                    if !owned { return "未拥有" }
                                    if op.hasMaterialData == false { return "暂无数据" }
                                    if isAlreadyE2 { return "已精二" }
                                    return "不可养成"
                                }()
                                let queuedTint = Color.laPlumaMasteryAccent(colorScheme)
                                let badgeTint: Color = {
                                    if pending || canAdd { return .accentColor }
                                    if inQueue { return queuedTint }
                                    if isAlreadyE2 { return .orange }
                                    return .secondary
                                }()

                                operatorCatalogTile(
                                    id: op.id,
                                    name: op.name,
                                    subtitle: "\(Self.formatProfession(op.profession)) · \(op.rarity)★",
                                    badgeText: badgeText,
                                    badgeTint: badgeTint,
                                    meta: levelSummary ?? (owned ? "已拥有" : "未招募"),
                                    cornerIndicator: inQueue ? .queued(queuedTint) : nil,
                                    dimWhenDisabled: !inQueue,
                                    interactive: canAdd && !pending
                                ) {
                                    hapticTrigger.toggle()
                                    Task { await addEliteOperator(op) }
                                }
                            }
                        }
                        .opacity(eliteLoading ? 0.65 : 1)

                        if list.count > eliteVisibleCount {
                            paginationFooter(visible: min(eliteVisibleCount, list.count), total: list.count, step: 18) {
                                eliteVisibleCount += 18
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 28)
            }
            .scrollIndicators(.never)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("添加养成目标")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .laPlumaTrailing) {
                    Button("完成") { showEliteCatalogSheet = false }
                        .fontWeight(.semibold)
                }
            }
            .task {
                if eliteOperators.isEmpty {
                    await loadEliteCatalog()
                }
            }
        }
    }

    // MARK: - 1B. Elite Workspace Content (iOS 27 Liquid Glass + La Pluma Aesthetic)

    @ViewBuilder
    private var eliteWorkspaceContent: some View {
        #if os(macOS)
        if let currentTarget = trainingQueue.first {
            let backlog = Array(trainingQueue.dropFirst())
            HStack(alignment: .top, spacing: LaPlumaMetrics.sectionGap) {
                VStack(spacing: LaPlumaMetrics.sectionGap) {
                    eliteHeroCard(for: currentTarget)
                    eliteAutomationSettingsCard
                }
                .frame(minWidth: 0, maxWidth: 560)

                if !backlog.isEmpty {
                    eliteBacklogCard(backlog: backlog)
                        .frame(minWidth: 0, maxWidth: .infinity)
                }
            }
        } else {
            VStack(spacing: LaPlumaMetrics.sectionGap) {
                eliteEmptyStateCard
                eliteAutomationSettingsCard
            }
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        #else
        if let currentTarget = trainingQueue.first {
            let backlog = Array(trainingQueue.dropFirst())
            eliteHeroCard(for: currentTarget)
            if !backlog.isEmpty {
                eliteBacklogCard(backlog: backlog)
            }
        } else {
            eliteEmptyStateCard
        }
        eliteAutomationSettingsCard
        #endif
    }

    @ViewBuilder
    private func eliteHeroCard(for currentTarget: TrainingQueueDetailedItem) -> some View {
        let openStages = (currentPlan?.stages ?? []).filter { $0.isOpen != false }
        let todayRuns = openStages.reduce(0) { $0 + $1.resolvedTimes }
        let pct = max(0, min(100, currentTarget.progress ?? 0))
        let missing = (currentTarget.materials ?? []).filter { ($0.stillNeeded ?? 0) > 0 }

        // 1. Hero Spotlight Card: Active Target + Today's Farming Plan unified
        VStack(alignment: .leading, spacing: 0) {
                // Hero header: Avatar + Target Identity + Focal Progress Ring + Menu
                HStack(alignment: .center, spacing: 14) {
                    operatorAvatar(id: currentTarget.operatorId, name: currentTarget.displayName, size: 58, cornerRadius: 16)
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .strokeBorder(Color.accentColor.opacity(0.45), lineWidth: 1.25)
                        )
                        .shadow(color: Color.accentColor.opacity(colorScheme == .dark ? 0.22 : 0.12), radius: 10, y: 4)

                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text(currentTarget.displayName)
                                .font(.system(size: 18, weight: .bold))
                                .lineLimit(1)
                            LaPlumaBadge(text: "当前目标", tint: .accentColor)
                        }

                        HStack(spacing: 5) {
                            Text("精\(currentTarget.currentElite ?? 0) → 精\(currentTarget.targetElite ?? 2)")
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(.secondary)
                            Text("·")
                                .foregroundStyle(.tertiary)
                            Text("\(currentTarget.rarity)★")
                                .font(.system(size: 12.5, weight: .medium, design: .rounded))
                                .monospacedDigit()
                                .foregroundStyle(.secondary)
                            Text("·")
                                .foregroundStyle(.tertiary)
                            Text(missing.isEmpty ? "材料已集齐" : "缺 \(missing.count) 种")
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(missing.isEmpty ? Color.green : Color.secondary)
                        }
                        .lineLimit(1)

                        if !missing.isEmpty {
                            FlowPillWrap(items: Array(missing.prefix(3))) { mat in
                                HStack(spacing: 3) {
                                    Text(mat.name)
                                        .foregroundStyle(.secondary)
                                    Text("-\(mat.stillNeeded ?? 0)")
                                        .fontWeight(.semibold)
                                        .foregroundStyle(.red)
                                }
                                .font(.system(size: 10.5))
                                .monospacedDigit()
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2.5)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                            }
                            .padding(.top, 2)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)

                    VStack(alignment: .trailing, spacing: 6) {
                        heroProgressRing(pct: pct)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 16)
                .padding(.bottom, 14)

                Rectangle()
                    .fill(LaPlumaPalette.divider(colorScheme))
                    .frame(height: 1)
                    .padding(.horizontal, 16)

                // Today's Farming Strip (tap for full material detail sheet)
                Button {
                    if currentPlan != nil { showPlanDetailSheet = true }
                } label: {
                    HStack(alignment: .center, spacing: 10) {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 6) {
                                Text("今日自动刷取 · 按队列优先")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                if let plan = currentPlan {
                                    Text("·")
                                        .foregroundStyle(.tertiary)
                                    Text(isGeneratingPlan ? "更新中…" : "约 \(plan.totalSanity ?? 0) 理智")
                                        .font(.system(size: 12, weight: .medium).monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                            }

                            if currentPlan != nil {
                                if openStages.isEmpty {
                                    Text("今日无开放关卡")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                } else {
                                    FlowPillWrap(items: Array(openStages.prefix(6))) { st in
                                        Text("\(st.stage) ×\(st.resolvedTimes)")
                                            .font(.system(size: 12, weight: .semibold, design: .rounded))
                                            .monospacedDigit()
                                            .foregroundStyle(Color.accentColor)
                                            .padding(.horizontal, 9)
                                            .padding(.vertical, 4)
                                            .background(Color.accentColor.opacity(colorScheme == .dark ? 0.18 : 0.12), in: Capsule())
                                    }
                                }
                            } else {
                                HStack(spacing: 6) {
                                    ProgressView().scaleEffect(0.75)
                                    Text("正在计算推荐关卡…")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)

                        if currentPlan != nil {
                            VStack(alignment: .trailing, spacing: 2) {
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(.tertiary)
                                if !openStages.isEmpty {
                                    Text("\(todayRuns) 次")
                                        .font(.system(size: 10.5, weight: .medium).monospacedDigit())
                                        .foregroundStyle(.tertiary)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                // iOS 27 Liquid Glass Action Bar
                GlassEffectContainer(spacing: 10) {
                    HStack(spacing: 10) {
                        HStack(spacing: 6) {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(Color.green)
                            #if os(macOS)
                            Text(openStages.isEmpty ? "今日暂无开放关卡" : "已同步 \(openStages.count) 个今日关卡")
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            #else
                            Text(openStages.isEmpty ? "今日无开放关卡 · 自动等待" : "已自动同步 \(openStages.count) 关 · 未开放顺延")
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            #endif
                        }
                        .padding(.horizontal, 12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .frame(height: 40)
                        .glassEffect(.regular, in: Capsule())

                        if currentPlan != nil {
                            Button {
                                showPlanDetailSheet = true
                            } label: {
                                Text("材料详情")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(.primary)
                                    .padding(.horizontal, 13)
                                    .frame(height: 40)
                                    .glassEffect(.regular.interactive(), in: Capsule())
                            }
                            .buttonStyle(.plain)
                        }

                        Menu {
                            if currentPlan != nil {
                                Button {
                                    showPlanDetailSheet = true
                                } label: {
                                    Label("材料与完整详情", systemImage: "doc.text.magnifyingglass")
                                }
                            }
                            if trainingQueue.count > 1 {
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await moveTrainingItem(from: 0, to: 1) }
                                } label: {
                                    Label("暂缓一位", systemImage: "arrow.down")
                                }
                            }
                            Divider()
                            Button(role: .destructive) {
                                hapticTrigger.toggle()
                                Task { await removeTrainingOperator(currentTarget) }
                            } label: {
                                Label("移出队列", systemImage: "trash")
                            }
                        } label: {
                            Image(systemName: "ellipsis")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(.secondary)
                                .frame(width: 40, height: 40)
                                .glassEffect(.regular.interactive(), in: Circle())
                        }
                        .buttonStyle(.plain)
                        .laPlumaCleanMenu()
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 2)
                .padding(.bottom, 16)
            }
            .background {
                ZStack(alignment: .topLeading) {
                    LaPlumaPalette.cardFill(colorScheme)
                    RadialGradient(
                        colors: [
                            Color.accentColor.opacity(colorScheme == .dark ? 0.16 : 0.10),
                            Color.clear,
                        ],
                        center: .topLeading,
                        startRadius: 8,
                        endRadius: 210
                    )
                }
                .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            }
            .overlay(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .strokeBorder(
                        LinearGradient(
                            colors: [
                                Color.accentColor.opacity(colorScheme == .dark ? 0.36 : 0.24),
                                LaPlumaPalette.cardBorder(colorScheme),
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 1
                    )
            )
            .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 16, y: 8)
    }

    @ViewBuilder
    private func eliteBacklogCard(backlog: [TrainingQueueDetailedItem]) -> some View {
        // 2. Clean Apple-style Waiting Queue Card (zero nested boxes, hairline inset dividers)
        VStack(spacing: 0) {
                    HStack(spacing: 8) {
                        Text("后续队列")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                        Text("\(backlog.count)")
                            .font(.system(size: 12, weight: .semibold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(.tertiary)
                        Spacer()
                        #if !os(macOS)
                        Button {
                            hapticTrigger.toggle()
                            eliteVisibleCount = max(eliteVisibleCount, 18)
                            showEliteCatalogSheet = true
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "plus")
                                    .font(.system(size: 11, weight: .bold))
                                Text("添加")
                                    .font(.system(size: 12, weight: .semibold))
                            }
                            .foregroundStyle(Color.accentColor)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .glassEffect(.regular.interactive(), in: Capsule())
                        }
                        .buttonStyle(.plain)
                        #endif
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)

                    Rectangle()
                        .fill(LaPlumaPalette.divider(colorScheme))
                        .frame(height: 1)

                    ForEach(backlog.enumerated(), id: \.element.id) { offset, item in
                        let realIndex = offset + 1
                        eliteBacklogRow(item: item, index: realIndex)

                        if offset < backlog.count - 1 {
                            Rectangle()
                                .fill(LaPlumaPalette.divider(colorScheme))
                                .frame(height: 0.75)
                                .padding(.leading, 84)
                                .padding(.trailing, 16)
                        }
                    }
                }
                .background(
                    LaPlumaPalette.cardFill(colorScheme),
                    in: RoundedRectangle(cornerRadius: 22, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                )
                .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 14, y: 6)
    }

    private var eliteEmptyStateCard: some View {
        // Empty State Card
        LaPlumaCard(cornerRadius: 24, padding: 24) {
            VStack(spacing: 12) {
                LaPlumaGlyphView(.training, size: 32)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 56, height: 56)
                    .background(Color.accentColor.opacity(0.14), in: Circle())
                Text("养成队列为空")
                    .font(.system(size: 16, weight: .bold))
                Text("添加精二目标干员后，自动规划今日最优刷图路线")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                Button {
                    hapticTrigger.toggle()
                    eliteVisibleCount = max(eliteVisibleCount, 18)
                    showEliteCatalogSheet = true
                } label: {
                    Label("添加养成目标", systemImage: "plus")
                        .font(.system(size: 14, weight: .semibold))
                        .padding(.horizontal, 18)
                        .frame(height: 36)
                }
                .buttonStyle(.glassProminent)
                .padding(.top, 4)
            }
            .frame(maxWidth: .infinity)
        }
    }

    private var eliteAutomationSettingsCard: some View {
        // 3. Clean Automation Settings Card (Apple inset dividers, zero inner boxes)
        VStack(spacing: 0) {
            HStack {
                Text("自动化设置")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.top, 13)
            .padding(.bottom, 10)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            cleanSettingToggleRow(
                title: "自动切换",
                subtitle: "当前目标集齐后自动切换队列下一位",
                isOn: Binding(
                    get: { trainingSettings.autoSwitch },
                    set: { v in
                        var next = trainingSettings
                        next.autoSwitch = v
                        Task { await updateTrainingSettings(next) }
                    }
                )
            )

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 0.75)
                .padding(.leading, 16)

            cleanSettingToggleRow(
                title: "完成通知",
                subtitle: "养成目标材料集齐后推送提醒",
                isOn: Binding(
                    get: { trainingSettings.notifyOnComplete },
                    set: { v in
                        var next = trainingSettings
                        next.notifyOnComplete = v
                        Task { await updateTrainingSettings(next) }
                    }
                )
            )
        }
        .background(
            LaPlumaPalette.cardFill(colorScheme),
            in: RoundedRectangle(cornerRadius: 22, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 14, y: 6)
    }

    private func eliteBacklogRow(item: TrainingQueueDetailedItem, index: Int) -> some View {
        let pct = max(0, min(100, item.progress ?? 0))

        return HStack(spacing: 12) {
            Text(index + 1, format: .number.precision(.integerLength(2...)).grouping(.never))
                .font(.system(size: 12, weight: .semibold, design: .monospaced))
                .foregroundStyle(.tertiary)
                .frame(width: 20, alignment: .trailing)

            operatorAvatar(id: item.operatorId, name: item.displayName, size: 40, cornerRadius: 11)

            VStack(alignment: .leading, spacing: 2.5) {
                Text(item.displayName)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                HStack(spacing: 5) {
                    Text("精\(item.currentElite ?? 0) → 精\(item.targetElite ?? 2)")
                    Text("·").foregroundStyle(.tertiary)
                    Text("\(item.rarity)★").monospacedDigit()
                }
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Text(pct >= 100 ? "已齐" : "\(Int(pct.rounded()))%")
                .font(.system(size: 13, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(pct >= 100 ? Color.green : Color.secondary)

            Menu {
                Button {
                    hapticTrigger.toggle()
                    Task { await moveTrainingItem(from: index, to: 0) }
                } label: {
                    Label("置顶优先", systemImage: "pin")
                }
                if index > 1 {
                    Button {
                        hapticTrigger.toggle()
                        Task { await moveTrainingItem(from: index, to: index - 1) }
                    } label: {
                        Label("上移一位", systemImage: "arrow.up")
                    }
                }
                if index < trainingQueue.count - 1 {
                    Button {
                        hapticTrigger.toggle()
                        Task { await moveTrainingItem(from: index, to: index + 1) }
                    } label: {
                        Label("下移一位", systemImage: "arrow.down")
                    }
                }
                Divider()
                Button(role: .destructive) {
                    hapticTrigger.toggle()
                    Task { await removeTrainingOperator(item) }
                } label: {
                    Label("移出队列", systemImage: "trash")
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 30, height: 30)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .laPlumaCleanMenu()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .contextMenu {
            Button {
                Task { await moveTrainingItem(from: index, to: 0) }
            } label: {
                Label("设为当前目标", systemImage: "arrow.up.to.line")
            }
            if index > 1 {
                Button {
                    Task { await moveTrainingItem(from: index, to: index - 1) }
                } label: {
                    Label("上移一位", systemImage: "arrow.up")
                }
            }
            if index < trainingQueue.count - 1 {
                Button {
                    Task { await moveTrainingItem(from: index, to: index + 1) }
                } label: {
                    Label("下移一位", systemImage: "arrow.down")
                }
            }
            Divider()
            Button(role: .destructive) {
                Task { await removeTrainingOperator(item) }
            } label: {
                Label("移出队列", systemImage: "trash")
            }
        }
    }

    func heroProgressRing(pct: Double) -> some View {
        let clamped = max(0, min(100, pct))
        let isComplete = clamped >= 100
        let tint: Color = isComplete ? .green : Color.accentColor

        return ZStack {
            Circle()
                .stroke(tint.opacity(colorScheme == .dark ? 0.22 : 0.16), lineWidth: 3.5)
            Circle()
                .trim(from: 0, to: clamped / 100.0)
                .stroke(tint, style: StrokeStyle(lineWidth: 3.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if isComplete {
                Image(systemName: "checkmark")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(.green)
            } else {
                Text("\(Int(clamped.rounded()))%")
                    .font(.system(size: 11.5, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.primary)
            }
        }
        .frame(width: 46, height: 46)
    }

    func cleanSettingToggleRow(title: String, subtitle: String? = nil, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(.medium))
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .tint(Color.accentColor)
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
    }

    func operatorAvatar(id: String, name: String, size: CGFloat, cornerRadius: CGFloat) -> some View {
        Group {
            if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: id) {
                AsyncImage(url: url) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    } else {
                        avatarPlaceholder(name, size: size, cornerRadius: cornerRadius)
                    }
                }
                .frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            } else {
                avatarPlaceholder(name, size: size, cornerRadius: cornerRadius)
            }
        }
        .overlay(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 0.75)
        )
    }

    private func avatarPlaceholder(_ name: String, size: CGFloat, cornerRadius: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            .fill(LaPlumaPalette.cardMutedFill(colorScheme))
            .frame(width: size, height: size)
            .overlay(
                Text(String(name.prefix(1)))
                    .font(.system(size: size * 0.36, weight: .bold))
                    .foregroundStyle(.secondary)
            )
    }

    // MARK: - 2A. Mastery Catalog Sheet (Web 3-Column Grid)

    private var filteredMasteryCatalog: [MasteryCandidate] {
        let q = masterySearch.trimmingCharacters(in: .whitespacesAndNewlines)
        return masteryCatalog.filter { op in
            if let masteryRarity, op.rarity != masteryRarity { return false }
            if !q.isEmpty, !op.name.localizedStandardContains(q), !op.id.localizedStandardContains(q) {
                return false
            }
            if masteryProgressFilter != .all {
                let levels = op.skills.compactMap(\.currentMastery)
                if levels.isEmpty {
                    return masteryProgressFilter == .incomplete
                }
                let allMaxed = levels.count == op.skills.count && levels.allSatisfy { $0 >= 3 }
                let anyMastered = levels.contains { $0 > 0 }
                switch masteryProgressFilter {
                case .all: break
                case .incomplete: if allMaxed { return false }
                case .unmastered: if anyMastered { return false }
                case .mastered: if !anyMastered { return false }
                case .maxed: if !allMaxed { return false }
                }
            }
            return true
        }
    }

    private var masteryCatalogSheet: some View {
        let list = filteredMasteryCatalog
        let queuedByOp = Dictionary(grouping: masteryStatus?.items ?? [], by: \.operatorId)

        return NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    VStack(spacing: 8) {
                        searchField(placeholder: "搜索干员名称", text: $masterySearch)

                        ScrollView(.horizontal) {
                            HStack(spacing: 7) {
                                rarityMenu(selection: $masteryRarity)
                                Menu {
                                    ForEach(MasteryStatusFilter.allCases) { opt in
                                        Button {
                                            masteryStatusFilter = opt
                                        } label: {
                                            HStack {
                                                Text(opt.label)
                                                if masteryStatusFilter == opt { Image(systemName: "checkmark") }
                                            }
                                        }
                                    }
                                } label: {
                                    filterPillLabel(title: masteryStatusFilter.label, icon: "line.3.horizontal.decrease.circle")
                                }

                                Menu {
                                    ForEach(MasteryProgressFilter.allCases) { opt in
                                        Button {
                                            masteryProgressFilter = opt
                                            masteryVisibleCount = 18
                                        } label: {
                                            HStack {
                                                Text(opt.label)
                                                if masteryProgressFilter == opt { Image(systemName: "checkmark") }
                                            }
                                        }
                                    }
                                } label: {
                                    filterPillLabel(title: masteryProgressFilter.label, icon: "sparkles")
                                }

                                if appState.snapshot.skland.configured {
                                    Button {
                                        Task {
                                            await appState.syncSkland()
                                            await loadMasteryData()
                                        }
                                    } label: {
                                        HStack(spacing: 4) {
                                            Image(systemName: "arrow.clockwise")
                                                .font(.system(size: 11, weight: .semibold))
                                            Text(appState.isSyncingSkland ? "同步中" : "同步森空岛")
                                                .font(.system(size: 12, weight: .semibold))
                                        }
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 7)
                                        .background(LaPlumaPalette.cardFill(colorScheme), in: Capsule())
                                        .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                                        .foregroundStyle(.primary)
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(appState.isSyncingSkland)
                                }
                            }
                        }

                        HStack {
                            Text(masteryLoading && masteryCatalog.isEmpty ? "正在读取可专精干员…" : "共 \(list.count) 名\(masteryStatusFilter.label) · 点击干员配置技能")
                                .font(.caption)
                                .monospacedDigit()
                                .foregroundStyle(.secondary)
                            Spacer()
                            if let count = masteryStatus?.items?.count, count > 0 {
                                Text("专精队列 \(count)")
                                    .font(.caption.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(Color.accentColor)
                            }
                        }
                    }

                    if masteryLoading && masteryCatalog.isEmpty {
                        LaPlumaCard {
                            ProgressView("正在读取可专精干员…")
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 28)
                        }
                    } else if let masteryCatalogError, masteryCatalog.isEmpty {
                        catalogErrorCard(title: "可专精干员加载失败", message: masteryCatalogError) {
                            Task { await loadMasteryCatalog() }
                        }
                    } else if list.isEmpty {
                        LaPlumaCard {
                            VStack(spacing: 8) {
                                LaPlumaGlyphView(.mastery, size: 24).foregroundStyle(.secondary)
                                Text("暂无可专精干员").font(.subheadline.weight(.semibold))
                                if masteryStatusFilter == .eligible {
                                    Text("仅已精二干员可专精").font(.caption).foregroundStyle(.secondary)
                                }
                                Button("清除筛选") {
                                    masterySearch = ""
                                    masteryRarity = nil
                                    masteryStatusFilter = .all
                                    masteryProgressFilter = .all
                                }
                                .buttonStyle(.glass)
                                .controlSize(.small)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 22)
                        }
                    } else {
                        LazyVGrid(columns: catalogColumns, spacing: 10) {
                            ForEach(Array(list.prefix(masteryVisibleCount))) { op in
                                let queued = queuedByOp[op.id] ?? []
                                let activeQueued = queued.filter { $0.phase != "completed" && $0.phase != "skipped" }
                                let activeRunningItem = activeQueued.first { ["training", "running", "starting", "verifying"].contains($0.phase) }
                                let disabledText = Self.masteryDisabledLabel(op.disabledReason)
                                let knownLevels = op.skills.compactMap(\.currentMastery)
                                let hasKnown = !knownLevels.isEmpty
                                let masteredCount = knownLevels.count { $0 > 0 }
                                let allMaxed = hasKnown && knownLevels.count == op.skills.count && knownLevels.allSatisfy { $0 >= 3 }
                                let badgeText: String = {
                                    guard op.eligible else { return disabledText }
                                    if let running = activeRunningItem {
                                        return "\(running.skillIndex)技能 专精中"
                                    }
                                    if let only = activeQueued.first, activeQueued.count == 1 {
                                        return "\(only.skillIndex)技能 队列中"
                                    }
                                    if activeQueued.count > 1 {
                                        return "队列 \(activeQueued.count) 项"
                                    }
                                    if allMaxed { return "全专三" }
                                    if hasKnown { return masteredCount > 0 ? "已专 \(masteredCount)/\(op.skills.count)" : "未专精" }
                                    return "精二 · \(op.skillCount) 技能"
                                }()
                                let badgeTint: Color = {
                                    guard op.eligible else { return .secondary }
                                    if !activeQueued.isEmpty { return Color.laPlumaMasteryAccent(colorScheme) }
                                    if allMaxed { return .orange }
                                    if hasKnown && masteredCount == 0 { return .secondary }
                                    return .accentColor
                                }()

                                let masteryTint = Color.laPlumaMasteryAccent(colorScheme)
                                operatorCatalogTile(
                                    id: op.id,
                                    name: op.name,
                                    subtitle: "\(Self.formatProfession(op.profession)) · \(op.rarity)★",
                                    badgeText: badgeText,
                                    badgeTint: badgeTint,
                                    meta: nil,
                                    skillMasteries: hasKnown ? op.skills : [],
                                    queuedSkillIndices: Set(activeQueued.map(\.skillIndex)),
                                    cornerIndicator: activeRunningItem != nil
                                        ? .running(masteryTint)
                                        : (activeQueued.isEmpty ? nil : .queued(masteryTint)),
                                    interactive: op.eligible
                                ) {
                                    hapticTrigger.toggle()
                                    selectedMasteryCandidate = op
                                }
                            }
                        }
                        .opacity(masteryLoading ? 0.65 : 1)

                        if list.count > masteryVisibleCount {
                            paginationFooter(visible: min(masteryVisibleCount, list.count), total: list.count, step: 18) {
                                masteryVisibleCount += 18
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 28)
            }
            .scrollIndicators(.never)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("添加专精目标")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .laPlumaTrailing) {
                    Button("完成") { showMasteryCatalogSheet = false }
                        .fontWeight(.semibold)
                }
            }
            .sheet(item: $selectedMasteryCandidate) { candidate in
                MasteryTargetPickerSheet(
                    candidate: candidate,
                    queuedItems: (masteryStatus?.items ?? []).filter { $0.operatorId == candidate.id }
                ) {
                    Task { await loadMasteryData() }
                }
                .scrollIndicators(.never)
            }
            .task {
                if masteryCatalog.isEmpty {
                    await loadMasteryCatalog()
                }
            }
        }
    }

    // MARK: - 2B. Mastery Workspace Content (iOS 27 Liquid Glass + La Pluma Aesthetic)

    @ViewBuilder
    private var masteryWorkspaceContent: some View {
        let status = masteryStatus
        let items = (status?.items ?? []).sorted { $0.order < $1.order }
        let campaignStatus = status?.campaign.status ?? "idle"
        let settings = status?.campaign.settings ?? MasterySettings()
        let canResume = ["paused", "blocked"].contains(campaignStatus)
        let canStart = items.contains { $0.enabled && $0.phase != "completed" && $0.phase != "skipped" }
        let startBlocked = masteryPreflight?.isReady == false
        let waitingCount = items.count { $0.enabled && $0.phase == "queued" }
        let runningCount = items.count { ["starting", "running", "verifying"].contains($0.phase) }
        let trainingCount = items.count { $0.phase == "training" }
        let attentionCount = items.count { ["blocked", "failed", "interrupted"].contains($0.phase) }
        let completedCount = items.count { $0.phase == "completed" }

        let campaignTint: Color = {
            switch campaignStatus {
            case "running": return .blue
            case "blocked", "interrupted": return .orange
            case "completed": return .green
            default: return .secondary
            }
        }()

        // 1. Auto Mastery Control & Queue Card
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                LaPlumaGlyphView(.mastery, size: 17)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 34, height: 34)
                    .background(Color.accentColor.opacity(colorScheme == .dark ? 0.18 : 0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                VStack(alignment: .leading, spacing: 2) {
                    Text("自动专精")
                        .font(.system(size: 15.5, weight: .bold))
                    Text("等待 \(waitingCount) · 执行 \(runningCount) · 训练 \(trainingCount) · 需处理 \(attentionCount) · 完成 \(completedCount)")
                        .font(.system(size: 11.5).monospacedDigit())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 6)
                LaPlumaBadge(text: masteryCampaignLabel(campaignStatus), tint: campaignTint)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)

            if startBlocked, let reason = masteryPreflight?.blockingReason {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.caption)
                        .foregroundStyle(.orange)
                    Text(reason)
                        .font(.caption)
                        .foregroundStyle(.orange)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(Color.orange.opacity(0.11), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 16)
                .padding(.bottom, 12)
            }

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            if items.isEmpty {
                VStack(spacing: 10) {
                    LaPlumaGlyphView(.mastery, size: 28)
                        .foregroundStyle(Color.accentColor)
                        .frame(width: 52, height: 52)
                        .background(Color.accentColor.opacity(0.14), in: Circle())
                    Text("专精队列为空")
                        .font(.system(size: 15.5, weight: .bold))
                    Text("选择已精二干员并配置目标技能等级即可自动专精")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Button {
                        hapticTrigger.toggle()
                        masteryVisibleCount = max(masteryVisibleCount, 18)
                        showMasteryCatalogSheet = true
                    } label: {
                        Label("添加专精目标", systemImage: "plus")
                            .font(.system(size: 13.5, weight: .semibold))
                            .padding(.horizontal, 16)
                            .frame(height: 34)
                    }
                    .buttonStyle(.glassProminent)
                    .padding(.top, 2)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
                .padding(.horizontal, 16)
            } else {
                let allIDs = items.map(\.id)
                ForEach(items.enumerated(), id: \.element.id) { idx, item in
                    masteryQueueRow(item: item, index: idx, total: items.count, allIDs: allIDs)
                    if idx < items.count - 1 {
                        Rectangle()
                            .fill(LaPlumaPalette.divider(colorScheme))
                            .frame(height: 0.75)
                            .padding(.leading, 84)
                            .padding(.trailing, 16)
                    }
                }
            }

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            VStack(alignment: .leading, spacing: 8) {
                if campaignStatus == "running" || (canResume && canStart) {
                    GlassEffectContainer(spacing: 10) {
                        HStack(spacing: 10) {
                            if campaignStatus == "running" {
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await pauseMastery() }
                                } label: {
                                    Label("暂停托管", systemImage: "pause.fill")
                                        .font(.system(size: 13.5, weight: .semibold))
                                        .frame(maxWidth: .infinity)
                                        .frame(height: 30)
                                }
                                .buttonStyle(.glass)
                                .disabled(masteryActionBusy)
                            } else {
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await resumeMastery() }
                                } label: {
                                    Label("恢复托管", systemImage: "play.fill")
                                        .font(.system(size: 13.5, weight: .semibold))
                                        .frame(maxWidth: .infinity)
                                        .frame(height: 30)
                                }
                                .buttonStyle(.glassProminent)
                                .disabled(masteryActionBusy || startBlocked)
                            }
                        }
                    }
                }

                Text("已默认开启全自动托管：加入目标自动开跑，服务重启自动续跑，关闭页面不影响执行。")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
        }
        .background(
            LaPlumaPalette.cardFill(colorScheme),
            in: RoundedRectangle(cornerRadius: 22, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 14, y: 6)

        // 2. Clean Execution Settings Card
        VStack(spacing: 0) {
            HStack {
                Text("执行设置")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.top, 13)
            .padding(.bottom, 10)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            HStack {
                Text("检查间隔")
                    .font(.system(size: 14.5, weight: .medium))
                Spacer()
                Menu {
                    ForEach([60, 120, 360], id: \.self) { mins in
                        Button {
                            var next = settings
                            next.probeIntervalMinutes = mins
                            Task { await saveMasterySettings(next) }
                        } label: {
                            if settings.probeIntervalMinutes == mins {
                                Label(mins == 60 ? "每小时检查" : "每 \(mins / 60) 小时检查", systemImage: "checkmark")
                            } else {
                                Text(mins == 60 ? "每小时检查" : "每 \(mins / 60) 小时检查")
                            }
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(settings.probeIntervalMinutes == 60 ? "每小时检查" : "每 \(max(1, settings.probeIntervalMinutes / 60)) 小时检查")
                            .font(.system(size: 13.5))
                            .foregroundStyle(.secondary)
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.tertiary)
                    }
                }
                .disabled(masteryActionBusy)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 0.75)
                .padding(.leading, 16)

            HStack {
                Text("受阻策略")
                    .font(.system(size: 14.5, weight: .medium))
                Spacer()
                Menu {
                    Button {
                        var next = settings; next.onItemBlocked = "skip"
                        Task { await saveMasterySettings(next) }
                    } label: {
                        if settings.onItemBlocked != "pause" {
                            Label("跳过并继续", systemImage: "checkmark")
                        } else {
                            Text("跳过并继续")
                        }
                    }
                    Button {
                        var next = settings; next.onItemBlocked = "pause"
                        Task { await saveMasterySettings(next) }
                    } label: {
                        if settings.onItemBlocked == "pause" {
                            Label("暂停队列", systemImage: "checkmark")
                        } else {
                            Text("暂停队列")
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(settings.onItemBlocked == "pause" ? "暂停队列" : "跳过并继续")
                            .font(.system(size: 13.5))
                            .foregroundStyle(.secondary)
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.tertiary)
                    }
                }
                .disabled(masteryActionBusy)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 0.75)
                .padding(.leading, 16)

            cleanSettingToggleRow(
                title: "运行前启动游戏",
                isOn: Binding(
                    get: { settings.autoStartGame },
                    set: { v in
                        var next = settings; next.autoStartGame = v
                        Task { await saveMasterySettings(next) }
                    }
                )
            )

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 0.75)
                .padding(.leading, 16)

            cleanSettingToggleRow(
                title: "完成后关闭游戏",
                subtitle: "单次专精步骤结束后自动退出游戏客户端",
                isOn: Binding(
                    get: { settings.autoCloseGame },
                    set: { v in
                        var next = settings; next.autoCloseGame = v
                        Task { await saveMasterySettings(next) }
                    }
                )
            )

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 0.75)
                .padding(.leading, 16)

            cleanSettingToggleRow(
                title: "完成通知",
                isOn: Binding(
                    get: { settings.notifyOnComplete },
                    set: { v in
                        var next = settings; next.notifyOnComplete = v
                        Task { await saveMasterySettings(next) }
                    }
                )
            )

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 0.75)
                .padding(.leading, 16)

            cleanSettingToggleRow(
                title: "受阻通知",
                isOn: Binding(
                    get: { settings.notifyOnBlocked },
                    set: { v in
                        var next = settings; next.notifyOnBlocked = v
                        Task { await saveMasterySettings(next) }
                    }
                )
            )
        }
        .background(
            LaPlumaPalette.cardFill(colorScheme),
            in: RoundedRectangle(cornerRadius: 22, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
        .shadow(color: LaPlumaPalette.cardShadow(colorScheme), radius: 14, y: 6)
    }

    private func masteryQueueRow(item: MasteryQueueItem, index: Int, total: Int, allIDs: [String]) -> some View {
        let stepBusy = ["starting", "running", "verifying"].contains(item.phase)
        let moveLocked = stepBusy || item.phase == "training"
        let canRetry = ["blocked", "failed", "interrupted"].contains(item.phase)
        let phaseTint = masteryPhaseColor(item.phase)

        return HStack(alignment: .center, spacing: 12) {
            Text(index + 1, format: .number.precision(.integerLength(2...)).grouping(.never))
                .font(.system(size: 12, weight: .semibold, design: .monospaced))
                .foregroundStyle((stepBusy || item.phase == "training") ? Color.accentColor : Color.secondary.opacity(0.6))
                .frame(width: 20, alignment: .trailing)

            operatorAvatar(id: item.operatorId, name: item.operatorName, size: 40, cornerRadius: 11)

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text("\(item.operatorName) · \(item.skillName)")
                        .font(.system(size: 14.5, weight: .semibold))
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    LaPlumaBadge(text: masteryPhaseText(item.phase), tint: phaseTint)
                    if !item.enabled {
                        LaPlumaBadge(text: "已暂停", tint: .secondary)
                    }
                }

                HStack(spacing: 5) {
                    Text("技能 \(item.skillIndex)")
                    Text("·").foregroundStyle(.tertiary)
                    Text("M\(item.confirmedLevel) → M\(item.targetLevel)")
                        .fontWeight(.semibold)
                        .monospacedDigit()
                        .foregroundStyle(Color.accentColor)
                }
                .font(.system(size: 12))
                .foregroundStyle(.secondary)

                if let blockedMsg = item.blocked?.message, !blockedMsg.isEmpty {
                    Text(blockedMsg)
                        .font(.caption2)
                        .foregroundStyle(.orange)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
            }

            Menu {
                if !stepBusy && !masteryActionBusy {
                    Button {
                        hapticTrigger.toggle()
                        Task { await toggleMasteryEnabled(item) }
                    } label: {
                        Label(item.enabled ? "暂停该目标" : "恢复该目标", systemImage: item.enabled ? "pause.fill" : "play.fill")
                    }
                }
                if canRetry && !masteryActionBusy {
                    Button {
                        hapticTrigger.toggle()
                        Task { await retryMasteryItem(item) }
                    } label: {
                        Label("重置并重试", systemImage: "arrow.clockwise")
                    }
                }
                if !moveLocked && !masteryActionBusy {
                    if index > 0 {
                        Button {
                            hapticTrigger.toggle()
                            Task { await moveMasteryItem(ids: allIDs, from: index, to: index - 1) }
                        } label: {
                            Label("上移一位", systemImage: "arrow.up")
                        }
                    }
                    if index < total - 1 {
                        Button {
                            hapticTrigger.toggle()
                            Task { await moveMasteryItem(ids: allIDs, from: index, to: index + 1) }
                        } label: {
                            Label("下移一位", systemImage: "arrow.down")
                        }
                    }
                }
                if !stepBusy && !masteryActionBusy {
                    Divider()
                    Button(role: .destructive) {
                        hapticTrigger.toggle()
                        pendingRemoveMastery = item
                    } label: {
                        Label("移出队列", systemImage: "trash")
                    }
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 30, height: 30)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .laPlumaCleanMenu()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .opacity(item.enabled ? 1 : 0.58)
    }

    // MARK: - Shared Catalog & Row Components

    enum CatalogCornerIndicator {
        case queued(Color)
        case running(Color)
    }

    func operatorCatalogTile(
        id: String,
        name: String,
        subtitle: String,
        badgeText: String,
        badgeTint: Color,
        meta: String?,
        skillMasteries: [MasterySkillSummary] = [],
        queuedSkillIndices: Set<Int> = [],
        modulePills: [OperatorModuleInfo] = [],
        queuedModuleIDs: Set<String> = [],
        cornerIndicator: CatalogCornerIndicator? = nil,
        dimWhenDisabled: Bool = true,
        interactive: Bool,
        action: @escaping () -> Void
    ) -> some View {
        let shouldDim = !interactive && dimWhenDisabled
        return Button {
            guard interactive else { return }
            action()
        } label: {
            VStack(spacing: 5) {
                if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: id) {
                    AsyncImage(url: url) { phase in
                        if let img = phase.image {
                            img.resizable().scaledToFill()
                        } else {
                            avatarFallback(name)
                        }
                    }
                    .frame(width: 54, height: 54)
                    .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                } else {
                    avatarFallback(name)
                }

                Text(name)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)

                Text(subtitle)
                    .font(.system(size: 10.5))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                Text(badgeText)
                    .font(.system(size: 10.5, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(badgeTint == .secondary ? Color.secondary : badgeTint)
                    .lineLimit(1)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(
                        (badgeTint == .secondary ? LaPlumaPalette.cardMutedFill(colorScheme) : badgeTint.opacity(0.14)),
                        in: Capsule()
                    )

                if !skillMasteries.isEmpty {
                    let masteryTint = Color.laPlumaMasteryAccent(colorScheme)
                    HStack(spacing: 3.5) {
                        ForEach(skillMasteries) { sk in
                            let lv = sk.currentMastery ?? 0
                            let isQueuedSkill = queuedSkillIndices.contains(sk.index)
                            HStack(spacing: 2) {
                                Text("\(sk.index)")
                                    .font(.system(size: 9, weight: .bold, design: .rounded))
                                    .monospacedDigit()
                                    .foregroundStyle(
                                        isQueuedSkill
                                            ? masteryTint
                                            : (lv == 3 ? Color.orange : (lv > 0 ? Color.accentColor : Color.secondary))
                                    )
                                MasteryPipsView(level: lv, size: 10)
                            }
                            .padding(.horizontal, 4)
                            .padding(.vertical, 2)
                            .background(
                                isQueuedSkill
                                    ? masteryTint.opacity(0.20)
                                    : (lv == 3
                                        ? Color.orange.opacity(0.14)
                                        : (lv > 0 ? Color.accentColor.opacity(0.12) : LaPlumaPalette.cardMutedFill(colorScheme))),
                                in: RoundedRectangle(cornerRadius: 5, style: .continuous)
                            )
                        }
                    }
                }

                if !modulePills.isEmpty {
                    let queuedTint = Color.laPlumaMasteryAccent(colorScheme)
                    HStack(spacing: 3.5) {
                        ForEach(modulePills) { mod in
                            let isQueuedMod = queuedModuleIDs.contains(mod.id)
                            let lv = mod.currentLevel
                            Text(lv > 0 ? "\(mod.typeLabel)\(lv)" : mod.typeLabel)
                                .font(.system(size: 9.5, weight: .bold, design: .rounded).monospacedDigit())
                                .foregroundStyle(
                                    isQueuedMod
                                        ? queuedTint
                                        : (lv >= 3 ? Color.orange : (lv > 0 ? Color.accentColor : Color.secondary))
                                )
                                .padding(.horizontal, 5)
                                .padding(.vertical, 2)
                                .background(
                                    isQueuedMod
                                        ? queuedTint.opacity(0.20)
                                        : (lv >= 3
                                            ? Color.orange.opacity(0.14)
                                            : (lv > 0 ? Color.accentColor.opacity(0.12) : LaPlumaPalette.cardMutedFill(colorScheme))),
                                    in: RoundedRectangle(cornerRadius: 5, style: .continuous)
                                )
                                .opacity(lv == 0 && !isQueuedMod ? 0.55 : 1)
                        }
                    }
                }

                if let meta, !meta.isEmpty {
                    Text(meta)
                        .font(.system(size: 10, weight: .medium))
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                }
            }
            .frame(maxWidth: .infinity, minHeight: 148)
            .padding(.horizontal, 6)
            .padding(.vertical, 10)
            .background(
                shouldDim ? LaPlumaPalette.cardMutedFill(colorScheme) : LaPlumaPalette.cardFill(colorScheme),
                in: RoundedRectangle(cornerRadius: 16, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
            )
            .overlay(alignment: .topTrailing) {
                if let cornerIndicator {
                    switch cornerIndicator {
                    case .queued(let tint):
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 13.5, weight: .semibold))
                            .symbolRenderingMode(.hierarchical)
                            .foregroundStyle(tint)
                            .padding(.top, 9)
                            .padding(.trailing, 9)
                    case .running(let tint):
                        ZStack {
                            Circle()
                                .fill(tint.opacity(0.22))
                                .frame(width: 13, height: 13)
                            Circle()
                                .fill(tint)
                                .frame(width: 6.5, height: 6.5)
                        }
                        .padding(.top, 10)
                        .padding(.trailing, 10)
                    }
                }
            }
            .opacity(shouldDim ? 0.68 : 1)
        }
        .buttonStyle(.plain)
        .allowsHitTesting(interactive)
        .disabled(shouldDim)
    }

    private func avatarFallback(_ name: String) -> some View {
        RoundedRectangle(cornerRadius: 13, style: .continuous)
            .fill(LaPlumaPalette.cardMutedFill(colorScheme))
            .frame(width: 54, height: 54)
            .overlay(
                Text(String(name.prefix(1)))
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(.secondary)
            )
    }

    func searchField(placeholder: String, text: Binding<String>) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.caption)
                .foregroundStyle(.secondary)
            TextField(placeholder, text: text)
                .textFieldStyle(.plain)
                .font(.subheadline)
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                .laPlumaAutocapitalization(.never)
                .autocorrectionDisabled()
            if !text.wrappedValue.isEmpty {
                Button { text.wrappedValue = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 9)
        .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
    }

    func rarityMenu(selection: Binding<Int?>) -> some View {
        Menu {
            Button { selection.wrappedValue = nil } label: {
                HStack {
                    Text("全部星级")
                    if selection.wrappedValue == nil { Image(systemName: "checkmark") }
                }
            }
            ForEach([6, 5, 4, 3], id: \.self) { star in
                Button { selection.wrappedValue = star } label: {
                    HStack {
                        Text("\(star)★")
                        if selection.wrappedValue == star { Image(systemName: "checkmark") }
                    }
                }
            }
        } label: {
            filterPillLabel(title: selection.wrappedValue.map { "\($0)★" } ?? "全部星级", icon: "star")
        }
        .laPlumaCleanMenu()
    }

    func filterPillLabel(title: String, icon: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon)
                .font(.system(size: 11, weight: .semibold))
            Text(title)
                .font(.system(size: 12, weight: .semibold))
            Image(systemName: "chevron.up.chevron.down")
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(LaPlumaPalette.cardFill(colorScheme), in: Capsule())
        .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
        .foregroundStyle(.primary)
    }

    private func settingsSelectLabel(_ title: String) -> some View {
        HStack {
            Text(title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.primary)
                .lineLimit(1)
            Spacer(minLength: 4)
            Image(systemName: "chevron.up.chevron.down")
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func inlineIconButton(_ systemName: String, tint: Color = .secondary, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(disabled ? Color.secondary.opacity(0.35) : tint)
                .frame(width: 28, height: 28)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
    }

    func paginationFooter(visible: Int, total: Int, step: Int, onLoadMore: @escaping () -> Void) -> some View {
        let remaining = max(total - visible, 0)
        return VStack(spacing: 5) {
            Button("继续显示 \(min(step, remaining)) 个", action: onLoadMore)
                .buttonStyle(.glass)
                .controlSize(.small)
            Text("已显示 \(visible) / \(total)")
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 4)
    }

    func catalogErrorCard(title: String, message: String, onRetry: @escaping () -> Void) -> some View {
        LaPlumaCard {
            VStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 22))
                    .foregroundStyle(.orange)
                Text(title).font(.subheadline.weight(.bold))
                Text(message).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button("重新加载", action: onRetry)
                    .buttonStyle(.glass)
                    .controlSize(.small)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 16)
        }
    }

    // MARK: - Helpers

    static func formatProfession(_ raw: String?) -> String {
        switch (raw ?? "").uppercased() {
        case "PIONEER": return "先锋"
        case "WARRIOR": return "近卫"
        case "TANK": return "重装"
        case "SNIPER": return "狙击"
        case "CASTER": return "术师"
        case "MEDIC": return "医疗"
        case "SUPPORT": return "辅助"
        case "SPECIAL": return "特种"
        default: return if let raw, !raw.isEmpty { raw } else { "干员" }
        }
    }

    private static func masteryDisabledLabel(_ code: String?) -> String {
        switch code ?? "" {
        case "unowned": return "未拥有"
        case "state_unknown": return "状态未识别"
        case "not_elite2": return "未精二"
        case "missing_mastery_data": return "暂无专精数据"
        case "no_skills": return "无技能数据"
        case "invalid_skill": return "技能无效"
        default: return if let code, !code.isEmpty { code } else { "不可专精" }
        }
    }

    private func masteryCampaignLabel(_ raw: String) -> String {
        switch raw {
        case "running": return "自动执行中"
        case "paused": return "已暂停"
        case "blocked": return "待处理"
        case "completed": return "已完成"
        case "interrupted": return "待复核"
        default: return "空闲"
        }
    }

    private func masteryPhaseText(_ raw: String) -> String {
        switch raw {
        case "queued": return "等待执行"
        case "starting": return "正在启动"
        case "running": return "执行中"
        case "training": return "训练中"
        case "verifying": return "复核中"
        case "blocked": return "受阻"
        case "skipped": return "已跳过"
        case "completed": return "已完成"
        case "failed": return "需复核"
        case "interrupted": return "已中断"
        default: return raw
        }
    }

    private func masteryPhaseColor(_ raw: String) -> Color {
        switch raw {
        case "running", "training", "starting", "verifying": return .blue
        case "blocked", "failed", "interrupted": return .orange
        case "completed": return .green
        default: return .secondary
        }
    }

    // MARK: - Data Loading & Actions

    private func consumePendingTrainingMode() {
        guard let pending = appState.pendingTrainingMode else { return }
        appState.pendingTrainingMode = nil
        switch pending {
        case "elite": mode = .elite
        case "mastery": mode = .mastery
        case "module": mode = .module
        default: break
        }
    }

    private func loadAll() async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await loadEliteQueue() }
            group.addTask { await loadEliteCatalog() }
            group.addTask { await loadMasteryData() }
            group.addTask { await loadMasteryCatalog() }
            group.addTask { await loadModuleQueue() }
            group.addTask { await loadModuleCatalog() }
        }
    }

    private func loadEliteQueue() async {
        if let qRes = try? await appState.client.fetchTrainingQueueFull() {
            trainingQueue = qRes.queue
            if let s = qRes.settings { trainingSettings = s }
            await refreshPlanSilently()
        }
    }

    private func loadEliteCatalog() async {
        eliteLoading = true
        eliteError = nil
        defer { eliteLoading = false }
        do {
            eliteOperators = try await appState.client.fetchTrainingOperators(status: eliteStatusFilter.rawValue)
        } catch {
            eliteError = error.localizedDescription
        }
    }

    private func loadMasteryData() async {
        async let m = try? appState.client.fetchMasteryStatus()
        async let pf = try? appState.client.fetchMasteryPreflight()
        let (mRes, pfRes) = await (m, pf)
        if let mRes { masteryStatus = mRes }
        if let pfRes { masteryPreflight = pfRes }
    }

    private func loadMasteryCatalog() async {
        masteryLoading = true
        masteryCatalogError = nil
        defer { masteryLoading = false }
        do {
            let resp = try await appState.client.fetchMasteryCatalog(status: masteryStatusFilter.rawValue)
            masteryCatalog = resp.operators
        } catch {
            masteryCatalogError = error.localizedDescription
        }
    }

    private func addEliteOperator(_ op: TrainingOperatorCandidate) async {
        guard !pendingEliteIDs.contains(op.id) else { return }
        pendingEliteIDs.insert(op.id)
        defer { pendingEliteIDs.remove(op.id) }
        do {
            try await appState.client.addToTrainingQueue(
                operatorId: op.id,
                currentElite: op.currentElite ?? 0,
                targetElite: 2
            )
            appState.showToast("已将「\(op.name)」加入精英化队列")
            await loadEliteQueue()
        } catch {
            appState.showToast("添加失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func removeTrainingOperator(_ item: TrainingQueueDetailedItem) async {
        do {
            try await appState.client.removeTrainingOperator(id: item.operatorId)
            appState.showToast("已移除「\(item.displayName)」")
            await loadEliteQueue()
        } catch {
            appState.showToast("移除失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func moveTrainingItem(from: Int, to: Int) async {
        guard trainingQueue.indices.contains(from), trainingQueue.indices.contains(to), from != to else { return }
        let backup = trainingQueue
        let moved = trainingQueue.remove(at: from)
        trainingQueue.insert(moved, at: to)
        do {
            try await appState.client.reorderTrainingQueue(operatorIds: trainingQueue.map(\.operatorId))
            await refreshPlanSilently()
        } catch {
            trainingQueue = backup
            appState.showToast("排序失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func moveTrainingOffsets(from source: IndexSet, to destination: Int) {
        let backup = trainingQueue
        trainingQueue.move(fromOffsets: source, toOffset: destination)
        let ids = trainingQueue.map(\.operatorId)
        Task {
            do {
                try await appState.client.reorderTrainingQueue(operatorIds: ids)
                await refreshPlanSilently()
            } catch {
                trainingQueue = backup
                appState.showToast("排序失败：\(error.localizedDescription)", isError: true)
            }
        }
    }

    private func updateTrainingSettings(_ next: TrainingAutomationSettings) async {
        let prev = trainingSettings
        trainingSettings = next
        do {
            trainingSettings = try await appState.client.updateTrainingSettings(next)
        } catch {
            trainingSettings = prev
            appState.showToast("保存设置失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func refreshPlanSilently() async {
        planRequestToken += 1
        let token = planRequestToken
        guard !trainingQueue.isEmpty else {
            currentPlan = nil
            isGeneratingPlan = false
            return
        }
        isGeneratingPlan = true
        defer {
            if token == planRequestToken {
                isGeneratingPlan = false
            }
        }
        if let plan = try? await appState.client.generateTrainingPlan(mode: "all"),
           token == planRequestToken {
            currentPlan = plan
        }
    }

    private func pauseMastery() async {
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        do {
            masteryStatus = try await appState.client.pauseMastery()
            appState.showToast("已暂停自动专精")
        } catch {
            appState.showToast("暂停失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func resumeMastery() async {
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        do {
            masteryStatus = try await appState.client.resumeMastery()
            appState.showToast("已恢复自动专精")
        } catch {
            appState.showToast("恢复失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func saveMasterySettings(_ next: MasterySettings) async {
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        do {
            _ = try await appState.client.updateMasterySettings(next)
            await loadMasteryData()
        } catch {
            appState.showToast("更新专精设置失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func moveMasteryItem(ids: [String], from: Int, to: Int) async {
        guard ids.indices.contains(from), ids.indices.contains(to), from != to else { return }
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        var reordered = ids
        let moved = reordered.remove(at: from)
        reordered.insert(moved, at: to)
        do {
            try await appState.client.reorderMasteryItems(order: reordered)
            await loadMasteryData()
        } catch {
            appState.showToast("排序失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func moveMasteryOffsets(items: [MasteryQueueItem], from source: IndexSet, to destination: Int) {
        var reordered = items
        reordered.move(fromOffsets: source, toOffset: destination)
        let ids = reordered.map(\.id)
        Task {
            masteryActionBusy = true
            defer { masteryActionBusy = false }
            do {
                try await appState.client.reorderMasteryItems(order: ids)
                await loadMasteryData()
            } catch {
                appState.showToast("排序失败：\(error.localizedDescription)", isError: true)
            }
        }
    }

    private func toggleMasteryEnabled(_ item: MasteryQueueItem) async {
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        do {
            try await appState.client.updateMasteryItem(id: item.id, enabled: !item.enabled)
            await loadMasteryData()
        } catch {
            appState.showToast("更新失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func retryMasteryItem(_ item: MasteryQueueItem) async {
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        do {
            _ = try await appState.client.retryMasteryItem(id: item.id)
            appState.showToast("已重置该专精目标")
            await loadMasteryData()
        } catch {
            appState.showToast("重试失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func removeMasteryItem(_ item: MasteryQueueItem) async {
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        do {
            try await appState.client.removeMasteryItem(id: item.id)
            appState.showToast("已移除「\(item.operatorName) · \(item.skillName)」")
            await loadMasteryData()
        } catch {
            appState.showToast("移除失败：\(error.localizedDescription)", isError: true)
        }
    }
}

// MARK: - Mastery Target Picker Sheet (Matches Web MasteryTargetModal)

private struct MasteryPipsView: View {
    let level: Int
    var size: CGFloat = 12

    var body: some View {
        let clamped = max(0, min(3, level))
        let litColor: Color = clamped == 3 ? .orange : Color.accentColor
        let dimColor = Color.secondary.opacity(0.24)
        let dot = size * 0.31

        ZStack {
            Circle()
                .fill(clamped >= 1 ? litColor : dimColor)
                .frame(width: dot, height: dot)
                .offset(x: 0, y: -size * 0.27)
            Circle()
                .fill(clamped >= 2 ? litColor : dimColor)
                .frame(width: dot, height: dot)
                .offset(x: -size * 0.26, y: size * 0.21)
            Circle()
                .fill(clamped >= 3 ? litColor : dimColor)
                .frame(width: dot, height: dot)
                .offset(x: size * 0.26, y: size * 0.21)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

private struct MasteryRangeSlider: View {
    @Environment(\.colorScheme) private var colorScheme
    @Binding var currentLevel: Int
    @Binding var targetLevel: Int
    var onTargetChanged: ((Int) -> Void)? = nil

    @State private var activeThumb: Thumb? = nil

    private enum Thumb {
        case current
        case target
    }

    private let labels = ["7级", "专一", "专二", "专三"]

    var body: some View {
        VStack(spacing: 8) {
            GeometryReader { geo in
                let pad: CGFloat = 14
                let usable = max(1, geo.size.width - pad * 2)
                let step = usable / 3.0
                let curX = pad + CGFloat(currentLevel) * step
                let tgtX = pad + CGFloat(targetLevel) * step

                ZStack(alignment: .leading) {
                    // Base rail
                    Capsule()
                        .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                        .frame(height: 6)
                        .padding(.horizontal, pad)

                    // Active range fill
                    Capsule()
                        .fill(
                            LinearGradient(
                                colors: [Color.accentColor.opacity(0.75), Color.accentColor],
                                startPoint: .leading,
                                endPoint: .trailing
                            )
                        )
                        .frame(width: max(6, tgtX - curX), height: 6)
                        .offset(x: curX)

                    // Stop dots on the rail
                    ForEach(0..<4, id: \.self) { idx in
                        let inRange = idx >= currentLevel && idx <= targetLevel
                        Circle()
                            .fill(inRange ? Color.accentColor : Color.secondary.opacity(0.32))
                            .frame(width: 8, height: 8)
                            .position(x: pad + CGFloat(idx) * step, y: geo.size.height / 2)
                    }

                    // Left thumb (currentLevel)
                    Circle()
                        .fill(colorScheme == .dark ? Color(white: 0.16) : Color.white)
                        .overlay(Circle().strokeBorder(Color.accentColor, lineWidth: 2.5))
                        .shadow(color: Color.black.opacity(0.22), radius: 4, y: 2)
                        .frame(width: 24, height: 24)
                        .scaleEffect(activeThumb == .current ? 1.12 : 1.0)
                        .position(x: curX, y: geo.size.height / 2)

                    // Right thumb (targetLevel)
                    Circle()
                        .fill(Color.accentColor)
                        .overlay(
                            Circle()
                                .fill(Color.white)
                                .frame(width: 8, height: 8)
                        )
                        .shadow(color: Color.accentColor.opacity(0.4), radius: 6, y: 2)
                        .frame(width: 26, height: 26)
                        .scaleEffect(activeThumb == .target ? 1.12 : 1.0)
                        .position(x: tgtX, y: geo.size.height / 2)
                }
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { value in
                            let x = value.location.x
                            let chosen: Thumb
                            if let existing = activeThumb {
                                chosen = existing
                            } else {
                                chosen = abs(x - curX) <= abs(x - tgtX) ? .current : .target
                                activeThumb = chosen
                            }
                            let rawStop = Int(round((x - pad) / step))
                            let stop = max(0, min(3, rawStop))
                            switch chosen {
                            case .current:
                                let clamped = min(stop, targetLevel - 1)
                                if clamped >= 0 && clamped != currentLevel {
                                    withAnimation(.snappy(duration: 0.18)) {
                                        currentLevel = clamped
                                    }
                                }
                            case .target:
                                let clamped = max(stop, currentLevel + 1)
                                if clamped <= 3 && clamped != targetLevel {
                                    withAnimation(.snappy(duration: 0.18)) {
                                        targetLevel = clamped
                                    }
                                    onTargetChanged?(clamped)
                                }
                            }
                        }
                        .onEnded { _ in
                            withAnimation(.snappy(duration: 0.18)) {
                                activeThumb = nil
                            }
                        }
                )
            }
            .frame(height: 32)

            HStack {
                ForEach(0..<4, id: \.self) { idx in
                    let isEndpoint = idx == currentLevel || idx == targetLevel
                    let isTarget = idx == targetLevel
                    Button {
                        withAnimation(.snappy(duration: 0.18)) {
                            if idx < currentLevel {
                                currentLevel = idx
                            } else if idx > targetLevel {
                                targetLevel = idx
                                onTargetChanged?(idx)
                            } else if idx == currentLevel || idx == targetLevel {
                                // already selected endpoint
                            } else {
                                // Between current and target: snap closer thumb
                                if idx - currentLevel <= targetLevel - idx {
                                    currentLevel = idx
                                } else {
                                    targetLevel = idx
                                    onTargetChanged?(idx)
                                }
                            }
                        }
                    } label: {
                        Text(labels[idx])
                            .font(.system(size: 11, weight: isEndpoint ? .semibold : .regular))
                            .foregroundStyle(isTarget ? Color.accentColor : (isEndpoint ? Color.primary : Color.secondary))
                            .frame(maxWidth: .infinity, alignment: idx == 0 ? .leading : (idx == 3 ? .trailing : .center))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 4)
        }
        .sensoryFeedback(.selection, trigger: currentLevel * 10 + targetLevel)
    }
}

struct MasteryTargetPickerSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    let candidate: MasteryCandidate
    let queuedItems: [MasteryQueueItem]
    let onAdded: () -> Void
    var onClose: (() -> Void)? = nil

    private func closeSheet() {
        if let onClose {
            onClose()
        } else {
            dismiss()
        }
    }

    private struct SkillDraft {
        var selected: Bool
        var currentLevel: Int
        var targetLevel: Int
    }

    @State private var detail: MasteryOperatorDetail?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var drafts: [Int: SkillDraft] = [:]
    @State private var previewLevels: [Int: Int] = [:]
    @State private var isSubmitting = false

    private var selectedInputs: [MasteryAddItemInput] {
        guard let detail else { return [] }
        let queuedSkillSet = Set(queuedItems.map(\.skillIndex))
        return detail.skills.compactMap { skill in
            guard !queuedSkillSet.contains(skill.index),
                  skill.currentMastery != 3,
                  let d = drafts[skill.index],
                  d.selected,
                  d.targetLevel > d.currentLevel
            else { return nil }
            return MasteryAddItemInput(
                operatorId: detail.id,
                skillIndex: skill.index,
                targetLevel: d.targetLevel,
                declaredLevel: d.currentLevel
            )
        }
    }

    var body: some View {
        #if os(macOS)
        macSheetBody
            .buttonBorderShape(.capsule)
            .task { await loadDetail() }
        #else
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if isLoading {
                        LaPlumaCard {
                            ProgressView("正在读取技能和材料…")
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 32)
                        }
                    } else if let detail {
                        operatorHeroHeader(detail)
                            .padding(.horizontal, 4)
                            .padding(.top, 2)

                        ForEach(detail.skills) { skill in
                            skillCard(skill)
                        }

                        if let errorMessage {
                            errorBanner(errorMessage)
                        }

                        Text("当前等级仅作材料估算，实际专精等级以游戏内识别为准。")
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.top, 2)
                    } else if let errorMessage {
                        errorRetryCard(errorMessage)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 20)
            }
            .scrollIndicators(.never)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .safeAreaInset(edge: .bottom) {
                if detail != nil && !isLoading {
                    Button {
                        Task { await submit() }
                    } label: {
                        HStack(spacing: 6) {
                            if isSubmitting { ProgressView().tint(.white).scaleEffect(0.78) }
                            Text(isSubmitting ? "加入中…" : (selectedInputs.isEmpty ? "请选择要专精的技能" : "加入专精队列 (\(selectedInputs.count))"))
                                .font(.system(size: 15, weight: .semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 40)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(isSubmitting || selectedInputs.isEmpty)
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 10)
                }
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("设置专精目标")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
            .task { await loadDetail() }
        }
        #endif
    }

    #if os(macOS)
    private var macSheetBody: some View {
        VStack(spacing: 0) {
            // Unified macOS Header (Hero Operator Info + Skill Pips + Close Circle)
            HStack(spacing: 12) {
                if let detail {
                    operatorHeroHeader(detail)
                } else {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("设置专精目标")
                            .font(.system(size: 16, weight: .bold))
                        Text(candidate.name)
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 8)
                }

                Button("关闭", systemImage: "xmark") {
                    closeSheet()
                }
                .labelStyle(.iconOnly)
                .font(.system(size: 11.5, weight: .bold))
                .foregroundStyle(.secondary)
                .frame(width: 28, height: 28)
                .contentShape(.circle)
                .buttonStyle(.plain)
                .glassEffect(.regular.interactive(), in: .circle)
                .keyboardShortcut(.cancelAction)
                .help("关闭 (Esc)")
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 14)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            // Scrollable Skill Cards Area
            ScrollView {
                VStack(spacing: 12) {
                    if isLoading {
                        LaPlumaCard {
                            ProgressView("正在读取技能和材料…")
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 48)
                        }
                    } else if let detail {
                        ForEach(detail.skills) { skill in
                            skillCard(skill)
                        }

                        if let errorMessage {
                            errorBanner(errorMessage)
                        }
                    } else if let errorMessage {
                        errorRetryCard(errorMessage)
                    }
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 14)
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            // Single Clean Bottom Action Bar (Never overlaps skill cards)
            HStack(spacing: 10) {
                Text("当前等级仅作材料估算，实际以游戏内识别为准")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)

                Spacer(minLength: 8)

                Button {
                    closeSheet()
                } label: {
                    Text("取消")
                        .font(.system(size: 13, weight: .medium))
                        .padding(.horizontal, 10)
                        .frame(height: 24)
                }
                .buttonStyle(.glass)

                Button {
                    Task { await submit() }
                } label: {
                    HStack(spacing: 6) {
                        if isSubmitting { ProgressView().controlSize(.mini).tint(.white) }
                        Text(isSubmitting ? "加入中…" : (selectedInputs.isEmpty ? "请选择技能" : "加入专精队列 (\(selectedInputs.count))"))
                            .font(.system(size: 13, weight: .semibold))
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 24)
                }
                .buttonStyle(.glassProminent)
                .disabled(isLoading || detail == nil || isSubmitting || selectedInputs.isEmpty)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
        }
        .glassEffect(.regular, in: .rect(cornerRadius: 22))
        .overlay {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .strokeBorder(
                    colorScheme == .dark ? Color.white.opacity(0.16) : Color.white.opacity(0.45),
                    lineWidth: 0.75
                )
        }
        .shadow(
            color: Color.black.opacity(colorScheme == .dark ? 0.45 : 0.16),
            radius: 28,
            y: 12
        )
    }
    #endif

    private func operatorHeroHeader(_ detail: MasteryOperatorDetail) -> some View {
        HStack(spacing: 12) {
            if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: detail.id) {
                AsyncImage(url: url) { phase in
                    if let img = phase.image { img.resizable().scaledToFill() }
                    else { RoundedRectangle(cornerRadius: 12).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                }
                .frame(width: 46, height: 46)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 0.75)
                )
            }

            VStack(alignment: .leading, spacing: 2.5) {
                Text(detail.name)
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(.primary)
                Text("\(detail.profession) · \(detail.rarity)★ · 精二")
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
            }

            Spacer(minLength: 8)

            if detail.skills.contains(where: { $0.currentMastery != nil }) {
                HStack(spacing: 4) {
                    ForEach(detail.skills) { sk in
                        let lv = sk.currentMastery ?? 0
                        HStack(spacing: 2.5) {
                            Text("\(sk.index)")
                                .font(.system(size: 10, weight: .bold, design: .rounded))
                                .monospacedDigit()
                                .foregroundStyle(lv == 3 ? Color.orange : (lv > 0 ? Color.accentColor : Color.secondary))
                            MasteryPipsView(level: lv, size: 11)
                        }
                        .padding(.horizontal, 6)
                        .padding(.vertical, 4)
                        .background(
                            lv == 3
                                ? Color.orange.opacity(0.14)
                                : (lv > 0 ? Color.accentColor.opacity(0.12) : LaPlumaPalette.cardFill(colorScheme)),
                            in: RoundedRectangle(cornerRadius: 7, style: .continuous)
                        )
                    }
                }
            }
        }
    }

    private func errorBanner(_ message: String) -> some View {
        Text(message)
            .font(.caption)
            .foregroundStyle(.red)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func errorRetryCard(_ message: String) -> some View {
        LaPlumaCard {
            VStack(spacing: 10) {
                Text("读取干员技能失败").font(.headline)
                Text(message).font(.caption).foregroundStyle(.secondary)
                Button("重试") { Task { await loadDetail() } }
                    .buttonStyle(.glassProminent)
                    .controlSize(.small)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 20)
        }
    }

    private func skillCard(_ skill: MasterySkillDetail) -> some View {
        let queuedItem = queuedItems.first { $0.skillIndex == skill.index }
        let knownLevel = skill.currentMastery
        let isMaxed = knownLevel == 3
        let isDisabled = queuedItem != nil || isMaxed
        let draft = drafts[skill.index] ?? SkillDraft(selected: false, currentLevel: min(2, knownLevel ?? 0), targetLevel: 3)
        let isSelected = draft.selected && !isDisabled
        let nodes = skill.materialNodes(forDeclaredLevel: draft.currentLevel)
        let defaultPreview = isMaxed ? 3 : (isSelected ? draft.targetLevel : 3)
        let activePreviewLevel = previewLevels[skill.index] ?? defaultPreview
        let activeDetail = skill.levelDetails.first(where: { $0.masteryLevel == activePreviewLevel })
            ?? skill.levelDetails.last
        let typeSubtitle = Self.skillTypeSubtitle(skill: skill)

        return VStack(alignment: .leading, spacing: 12) {
            // 1. Clean Skill Header (Tap entire header to toggle selection)
            Button {
                guard !isDisabled else { return }
                withAnimation(.snappy(duration: 0.22)) {
                    var next = draft
                    next.selected.toggle()
                    drafts[skill.index] = next
                }
            } label: {
                HStack(spacing: 11) {
                    // Official 44x44 skill icon
                    if let rawURL = skill.iconUrl, let url = URL(string: rawURL) {
                        AsyncImage(url: url) { phase in
                            if let img = phase.image {
                                img.resizable().scaledToFill()
                            } else {
                                RoundedRectangle(cornerRadius: 11, style: .continuous)
                                    .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                                    .overlay {
                                        Image(systemName: "sparkles")
                                            .font(.system(size: 15))
                                            .foregroundStyle(.secondary)
                                    }
                            }
                        }
                        .frame(width: 44, height: 44)
                        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 11, style: .continuous)
                                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 0.75)
                        )
                    }

                    VStack(alignment: .leading, spacing: 3) {
                        Text(skill.name)
                            .font(.system(size: 15.5, weight: .bold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)

                        HStack(spacing: 5) {
                            Text("\(skill.index)技能")
                                .fontWeight(.semibold)
                                .foregroundStyle(Color.accentColor)
                            if !typeSubtitle.isEmpty {
                                Text("·").foregroundStyle(.tertiary)
                                Text(typeSubtitle)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .font(.system(size: 11.5))
                        .lineLimit(1)
                    }

                    Spacer(minLength: 6)

                    // Mastery status + selection indicator
                    HStack(spacing: 8) {
                        if let q = queuedItem {
                            LaPlumaBadge(text: "队列 M\(q.confirmedLevel)→M\(q.targetLevel)", tint: .purple)
                        } else if let knownLevel {
                            HStack(spacing: 4) {
                                MasteryPipsView(level: knownLevel, size: 13)
                                Text(Self.masteryStatusShort(knownLevel))
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(knownLevel == 3 ? Color.orange : (knownLevel > 0 ? Color.accentColor : Color.secondary))
                            }
                        }

                        Image(systemName: isMaxed ? "checkmark.seal.fill" : (isSelected ? "checkmark.circle.fill" : "circle"))
                            .font(.system(size: 21))
                            .foregroundStyle(isMaxed ? Color.orange : (queuedItem != nil ? Color.secondary.opacity(0.5) : (isSelected ? Color.accentColor : Color.secondary.opacity(0.45))))
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(isDisabled)

            // 2. Skill Effect & Clean Capsule Level Preview
            if let activeDetail {
                VStack(alignment: .leading, spacing: 8) {
                    if skill.levelDetails.count > 1 {
                        HStack(spacing: 6) {
                            Text("等级预览")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(.secondary)
                            Spacer(minLength: 4)
                            HStack(spacing: 3) {
                                ForEach(skill.levelDetails) { lv in
                                    let active = activeDetail.masteryLevel == lv.masteryLevel
                                    Button {
                                        withAnimation(.easeInOut(duration: 0.16)) {
                                            previewLevels[skill.index] = lv.masteryLevel
                                        }
                                    } label: {
                                        Text(Self.previewLevelLabel(lv.masteryLevel))
                                            .font(.system(size: 11.5, weight: active ? .semibold : .medium))
                                            .foregroundStyle(active ? .white : .secondary)
                                            .padding(.horizontal, 9)
                                            .frame(height: 24)
                                            .background(
                                                active ? Color.accentColor : Color.clear,
                                                in: .capsule
                                            )
                                            .contentShape(.capsule)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(2.5)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .capsule)
                            .overlay {
                                Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 0.75)
                            }
                        }
                    }

                    // Clean inline SP & Duration strip
                    let stats = Self.skillStatItems(skill: skill, detail: activeDetail)
                    if !stats.isEmpty {
                        HStack(spacing: 12) {
                            ForEach(stats, id: \.label) { st in
                                HStack(spacing: 4) {
                                    Image(systemName: st.icon)
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .foregroundStyle(st.tint)
                                    Text(st.label)
                                        .font(.system(size: 12, weight: .medium))
                                        .monospacedDigit()
                                        .foregroundStyle(.secondary)
                                }
                            }
                            Spacer(minLength: 0)
                        }
                    }

                    if !activeDetail.description.isEmpty {
                        Text(activeDetail.description)
                            .font(.system(size: 13))
                            .foregroundStyle(.primary.opacity(0.86))
                            .lineSpacing(3.5)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }

            // 3. Selected State: Dual-Thumb Mastery Range Slider + Material Row
            if isSelected {
                Rectangle()
                    .fill(LaPlumaPalette.divider(colorScheme))
                    .frame(height: 0.75)

                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("专精区间")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text("\(Self.previewLevelLabel(draft.currentLevel)) → \(Self.previewLevelLabel(draft.targetLevel))")
                            .font(.system(size: 12.5, weight: .bold))
                            .foregroundStyle(Color.accentColor)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 2.5)
                            .background(Color.accentColor.opacity(0.14), in: Capsule())
                    }

                    MasteryRangeSlider(
                        currentLevel: Binding(
                            get: { draft.currentLevel },
                            set: { lv in
                                drafts[skill.index] = SkillDraft(
                                    selected: true,
                                    currentLevel: lv,
                                    targetLevel: max(lv + 1, min(draft.targetLevel, 3))
                                )
                            }
                        ),
                        targetLevel: Binding(
                            get: { draft.targetLevel },
                            set: { lv in
                                drafts[skill.index] = SkillDraft(
                                    selected: true,
                                    currentLevel: min(draft.currentLevel, lv - 1),
                                    targetLevel: lv
                                )
                            }
                        ),
                        onTargetChanged: { newTarget in
                            previewLevels[skill.index] = newTarget
                        }
                    )
                }

                if !nodes.isEmpty {
                    VStack(alignment: .leading, spacing: 7) {
                        Text("M\(draft.currentLevel) → M\(draft.currentLevel + 1) 本级所需材料")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(.secondary)

                        HStack(spacing: 8) {
                            ForEach(nodes) { mat in
                                HStack(spacing: 6) {
                                    if let iconID = mat.iconId,
                                       let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconID) {
                                        AsyncImage(url: url) { phase in
                                            if let img = phase.image { img.resizable().scaledToFit() }
                                        }
                                        .frame(width: 24, height: 24)
                                    }
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(mat.name)
                                            .font(.system(size: 11, weight: .medium))
                                            .foregroundStyle(.primary)
                                            .lineLimit(1)
                                        Text(mat.stillNeeded > 0 ? "缺 \(mat.stillNeeded)" : "已齐 \(mat.needed)")
                                            .font(.system(size: 10.5, weight: .semibold))
                                            .monospacedDigit()
                                            .foregroundStyle(mat.stillNeeded > 0 ? Color.red : Color.green)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 6)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                        }
                    }
                }
            }
        }
        .padding(14)
        .background(
            {
                #if os(macOS)
                Color.primary.opacity(colorScheme == .dark ? 0.055 : 0.04)
                #else
                LaPlumaPalette.cardFill(colorScheme)
                #endif
            }(),
            in: RoundedRectangle(cornerRadius: 16, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(
                    isSelected ? Color.accentColor.opacity(0.60) : Color.primary.opacity(colorScheme == .dark ? 0.10 : 0.08),
                    lineWidth: isSelected ? 1.25 : 0.75
                )
        )
        .opacity(queuedItem != nil ? 0.6 : (isMaxed ? 0.76 : 1))
    }

    private struct SkillStatItem {
        let icon: String
        let label: String
        let tint: Color
    }

    private static func masteryStatusShort(_ level: Int) -> String {
        switch level {
        case 3: return "专三"
        case 2: return "专二"
        case 1: return "专一"
        default: return "未专精"
        }
    }

    private static func previewLevelLabel(_ level: Int) -> String {
        switch level {
        case 0: return "7级"
        case 1: return "专一"
        case 2: return "专二"
        case 3: return "专三"
        default: return "M\(level)"
        }
    }

    private static func skillTypeSubtitle(skill: MasterySkillDetail) -> String {
        let spText: String = {
            switch skill.spType ?? "" {
            case "auto": return "自动回复"
            case "attack": return "攻击回复"
            case "hit": return "受击回复"
            case "passive": return "被动"
            default: return ""
            }
        }()
        let typeText: String = {
            switch skill.skillType ?? "" {
            case "manual": return "手动触发"
            case "auto": return "自动触发"
            case "passive": return "被动"
            default: return ""
            }
        }()
        var parts: [String] = []
        if !spText.isEmpty { parts.append(spText) }
        if !typeText.isEmpty && typeText != spText { parts.append(typeText) }
        return parts.joined(separator: " · ")
    }

    private static func skillStatItems(skill: MasterySkillDetail, detail: MasterySkillDetailLevel) -> [SkillStatItem] {
        var items: [SkillStatItem] = []
        if skill.spType != "passive" && detail.spCost > 0 {
            let spLabel = detail.initSp > 0 ? "初始 \(detail.initSp) · 消耗 \(detail.spCost)" : "消耗 \(detail.spCost)"
            items.append(SkillStatItem(icon: "bolt.fill", label: spLabel, tint: .orange))
        }
        if let charge = detail.maxChargeTime, charge > 1 {
            items.append(SkillStatItem(icon: "square.stack.3d.up.fill", label: "充能 ×\(charge)", tint: .accentColor))
        }
        if skill.skillType != "passive" {
            let durLabel: String
            if detail.duration < 0 {
                durLabel = "持续无限"
            } else if detail.duration == 0 {
                durLabel = "瞬发"
            } else {
                let durStr = detail.duration.rounded() == detail.duration
                    ? "\(Int(detail.duration))s"
                    : "\(detail.duration.formatted(.number.precision(.fractionLength(1))))s"
                durLabel = "持续 \(durStr)"
            }
            items.append(SkillStatItem(icon: "clock", label: durLabel, tint: .secondary))
        }
        return items
    }

    private func loadDetail() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            let loaded = try await appState.client.fetchMasteryOperatorDetail(operatorId: candidate.id, declaredLevel: 0)
            detail = loaded
            let queuedSet = Set(queuedItems.map(\.skillIndex))
            let firstAvailable = loaded.skills.first { !queuedSet.contains($0.index) && $0.currentMastery != 3 }?.index
            var next: [Int: SkillDraft] = [:]
            for s in loaded.skills {
                let known = min(2, max(0, s.currentMastery ?? 0))
                next[s.index] = SkillDraft(selected: s.index == firstAvailable, currentLevel: known, targetLevel: 3)
            }
            drafts = next
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func submit() async {
        let items = selectedInputs
        guard !items.isEmpty else { return }
        isSubmitting = true
        errorMessage = nil
        defer { isSubmitting = false }
        do {
            try await appState.client.addMasteryItems(items)
            appState.showToast("已将「\(candidate.name)」加入专精队列")
            onAdded()
            closeSheet()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
