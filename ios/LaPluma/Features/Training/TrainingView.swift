import LaPlumaCore
import SwiftUI

struct TrainingView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum Mode: String, CaseIterable, Identifiable {
        case elite = "精英化"
        case mastery = "技能专精"
        var id: String { rawValue }
        var icon: String { self == .elite ? PrtsGlyph.training.assetName : PrtsGlyph.mastery.assetName }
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

    private enum PlanModeOption: String, CaseIterable, Identifiable {
        case current = "current"
        case all = "all"
        var id: String { rawValue }
        var label: String { self == .current ? "仅当前目标" : "全部队列" }
    }

    @State private var mode: Mode = .elite
    @State private var editMode: EditMode = .inactive
    @State private var hapticTrigger = false

    // MARK: - Elite State
    @State private var trainingQueue: [TrainingQueueDetailedItem] = []
    @State private var trainingSettings = TrainingAutomationSettings()
    @State private var eliteOperators: [TrainingOperatorCandidate] = []
    @State private var eliteLoading = false
    @State private var eliteError: String?
    @State private var eliteSearch = ""
    @State private var eliteRarity: Int? = nil
    @State private var eliteStatusFilter: EliteStatusFilter = .trainable
    @State private var eliteNeedsElite2 = false
    @State private var eliteVisibleCount = 18
    @State private var pendingEliteIDs: Set<String> = []
    @State private var planMode: PlanModeOption = .current
    @State private var currentPlan: TrainingPlanResponse?
    @State private var isGeneratingPlan = false
    @State private var isApplyingPlan = false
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
    @State private var masteryStatusFilter: MasteryStatusFilter = .eligible
    @State private var masteryVisibleCount = 18
    @State private var showMasteryCatalogSheet = false
    @State private var selectedMasteryCandidate: MasteryCandidate?
    @State private var masteryActionBusy = false
    @State private var showStopMasteryConfirm = false
    @State private var pendingRemoveMastery: MasteryQueueItem?

    private let catalogColumns = [
        GridItem(.flexible(), spacing: 10),
        GridItem(.flexible(), spacing: 10),
        GridItem(.flexible(), spacing: 10),
    ]

    private var activeQueueCount: Int {
        mode == .elite ? trainingQueue.count : (masteryStatus?.items?.count ?? 0)
    }

    var body: some View {
        List {
            // Segmented mode selector (transparent full-bleed header section)
            Section {
                LaPlumaSegmentedBar(
                    options: Mode.allCases,
                    selection: $mode,
                    label: { $0.rawValue },
                    icon: { $0.icon }
                )
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }

            if mode == .elite {
                eliteListSections
            } else {
                masteryListSections
            }
        }
        .listStyle(.insetGrouped)
        .listSectionSpacing(14)
        .scrollContentBackground(.hidden)
        .scrollIndicators(.hidden)
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .environment(\.editMode, $editMode)
        .refreshable { await loadAll() }
        .navigationTitle("干员养成")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if activeQueueCount > 1 {
                    Button(editMode.isEditing ? "完成" : "排序") {
                        withAnimation(.snappy) {
                            editMode = editMode.isEditing ? .inactive : .active
                        }
                    }
                    .fontWeight(editMode.isEditing ? .semibold : .regular)
                }

                Button {
                    hapticTrigger.toggle()
                    if mode == .elite {
                        eliteVisibleCount = max(eliteVisibleCount, 18)
                        showEliteCatalogSheet = true
                    } else {
                        masteryVisibleCount = max(masteryVisibleCount, 18)
                        showMasteryCatalogSheet = true
                    }
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel(mode == .elite ? "添加养成目标" : "添加专精目标")
            }
        }
        .onChange(of: mode) { _, _ in
            if editMode.isEditing {
                editMode = .inactive
            }
        }
        .task {
            await loadAll()
            while !Task.isCancelled {
                let st = masteryStatus?.campaign.status ?? "idle"
                let active = ["running", "probing", "starting", "waiting"].contains(st)
                try? await Task.sleep(for: .seconds(active ? 5 : 20))
                guard !Task.isCancelled else { break }
                if mode == .mastery || active {
                    if let updated = try? await appState.client.fetchMasteryStatus() {
                        masteryStatus = updated
                    }
                }
            }
        }
        .onChange(of: eliteStatusFilter) { _, _ in
            eliteVisibleCount = 18
            Task { await loadEliteCatalog() }
        }
        .onChange(of: masteryStatusFilter) { _, _ in
            masteryVisibleCount = 18
            Task { await loadMasteryCatalog() }
        }
        .onChange(of: planMode) { _, _ in
            Task { await refreshPlanSilently() }
        }
        .sheet(isPresented: $showEliteCatalogSheet) {
            eliteCatalogSheet
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .scrollIndicators(.hidden)
        }
        .sheet(isPresented: $showMasteryCatalogSheet) {
            masteryCatalogSheet
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .scrollIndicators(.hidden)
        }
        .sheet(isPresented: $showPlanDetailSheet) {
            if let plan = currentPlan {
                TrainingPlanDetailSheet(plan: plan) {
                    Task { await applyCurrentPlan() }
                }
                .scrollIndicators(.hidden)
            }
        }
        .alert("停止专精队列", isPresented: $showStopMasteryConfirm) {
            Button("停止自动执行", role: .destructive) {
                Task { await stopMastery() }
            }
            Button("取消", role: .cancel) {}
        } message: {
            Text("停止后不会取消已经在游戏内开始的训练，材料也不会返还；下次继续时会先复核当前等级。")
        }
        .alert(
            "移除专精目标",
            isPresented: Binding(
                get: { pendingRemoveMastery != nil },
                set: { if !$0 { pendingRemoveMastery = nil } }
            ),
            presenting: pendingRemoveMastery
        ) { item in
            Button("移除目标", role: .destructive) {
                Task { await removeMasteryItem(item) }
            }
            Button("取消", role: .cancel) {}
        } message: { item in
            Text("将从队列移除「\(item.operatorName) · \(item.skillName)」，已确认的专精等级会一起清空。")
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    // MARK: - 1A. Elite Catalog Sheet (Web 3-Column Grid)

    private var filteredEliteOperators: [TrainingOperatorCandidate] {
        let q = eliteSearch.trimmingCharacters(in: .whitespacesAndNewlines)
        return eliteOperators.filter { op in
            if let eliteRarity, op.rarity != eliteRarity { return false }
            if eliteNeedsElite2 && (op.currentElite ?? 0) >= 2 { return false }
            if !q.isEmpty, !op.name.localizedCaseInsensitiveContains(q), !op.id.localizedCaseInsensitiveContains(q) {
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
                                let levelSummary: String? = owned ? "精\(op.currentElite ?? 0)\((op.currentLevel ?? 0) > 0 ? " · \(op.currentLevel!)级" : "")" : nil
                                let statusLabel: String = {
                                    if pending { return "添加中…" }
                                    if inQueue { return "已在队列" }
                                    if !owned { return "未拥有" }
                                    if op.hasMaterialData == false { return "暂无数据" }
                                    if op.disabledReason == "already_elite2" || (op.currentElite ?? 0) >= 2 { return "已精二" }
                                    return "不可养成"
                                }()
                                let badgeText = canAdd ? (levelSummary ?? "可养成") : statusLabel
                                let badgeTint: Color = (pending || canAdd) ? .accentColor : (inQueue ? .green : .secondary)

                                operatorCatalogTile(
                                    id: op.id,
                                    name: op.name,
                                    subtitle: "\(Self.formatProfession(op.profession)) · \(op.rarity)★",
                                    badgeText: badgeText,
                                    badgeTint: badgeTint,
                                    meta: (!canAdd ? levelSummary : nil),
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
            .scrollIndicators(.hidden)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("添加养成目标")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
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

    // MARK: - 1B. Elite Native iOS InsetGrouped List Sections

    @ViewBuilder
    private var eliteListSections: some View {
        let currentTarget = trainingQueue.first
        let currentMissing = (currentTarget?.materials ?? []).filter { ($0.stillNeeded ?? 0) > 0 }
        let openStages = (currentPlan?.stages ?? []).filter { $0.isOpen != false }
        let todayRuns = openStages.reduce(0) { $0 + $1.resolvedTimes }
        let rowBg = LaPlumaPalette.cardFill(colorScheme)

        // Section 1: Today's Recommended Plan (right at top when queue is non-empty)
        if !trainingQueue.isEmpty {
            Section {
                if let plan = currentPlan {
                    let planFocusName: String = {
                        if case .object(let o) = plan.operators?.first, let n = o["name"]?.stringValue, !n.isEmpty {
                            return n
                        }
                        return currentTarget?.displayName ?? "当前目标"
                    }()

                    Button {
                        showPlanDetailSheet = true
                    } label: {
                        HStack(alignment: .center, spacing: 10) {
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(spacing: 6) {
                                    Text("今日推荐 · \(planFocusName)")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Spacer(minLength: 4)
                                    Text(isGeneratingPlan ? "更新中…" : "约 \(plan.totalSanity ?? 0) 理智")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }

                                if openStages.isEmpty {
                                    Text("今日无开放关卡")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                } else {
                                    FlowPillWrap(items: Array(openStages.prefix(6))) { st in
                                        Text("\(st.stage) ×\(st.resolvedTimes)")
                                            .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                                            .monospacedDigit()
                                            .foregroundStyle(Color.accentColor)
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 3.5)
                                            .background(Color.accentColor.opacity(0.14), in: Capsule())
                                    }
                                }
                            }

                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.tertiary)
                        }
                        .padding(.vertical, 2)
                    }
                    .listRowBackground(rowBg)
                } else {
                    HStack(spacing: 8) {
                        ProgressView().scaleEffect(0.8)
                        Text("正在计算今日推荐关卡…")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .listRowBackground(rowBg)
                }

                Picker("计划范围", selection: $planMode) {
                    ForEach(PlanModeOption.allCases) { opt in
                        Text(opt.label).tag(opt)
                    }
                }
                .pickerStyle(.menu)
                .listRowBackground(rowBg)

                Button {
                    hapticTrigger.toggle()
                    Task { await applyCurrentPlan() }
                } label: {
                    HStack(spacing: 6) {
                        Spacer()
                        if isApplyingPlan {
                            ProgressView().scaleEffect(0.8)
                        } else {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.subheadline.weight(.semibold))
                        }
                        Text(isApplyingPlan ? "正在加入今日流程…" : "加入今日流程")
                            .font(.subheadline.weight(.semibold))
                        Spacer()
                    }
                    .foregroundStyle(
                        (isApplyingPlan || isGeneratingPlan || openStages.isEmpty)
                            ? Color.secondary
                            : Color.accentColor
                    )
                    .padding(.vertical, 2)
                }
                .disabled(isApplyingPlan || isGeneratingPlan || openStages.isEmpty)
                .listRowBackground(rowBg)
            } header: {
                HStack {
                    Text("今日刷图计划")
                    Spacer()
                    if currentPlan != nil {
                        Text(openStages.isEmpty ? "今日无开放关" : "可刷 \(openStages.count) 关 · 预计 \(todayRuns) 次")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(openStages.isEmpty ? Color.secondary : Color.accentColor)
                    }
                }
            }
        }

        // Section 2: Elite Queue (Native List rows with avatar, swipe actions & drag reorder)
        Section {
            if trainingQueue.isEmpty {
                VStack(spacing: 10) {
                    Image(systemName: "list.bullet.clipboard")
                        .font(.system(size: 28))
                        .foregroundStyle(.secondary)
                    Text("养成队列为空")
                        .font(.subheadline.weight(.semibold))
                    Text("添加目标干员后自动计算今日刷图路线")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Button {
                        hapticTrigger.toggle()
                        eliteVisibleCount = max(eliteVisibleCount, 18)
                        showEliteCatalogSheet = true
                    } label: {
                        Label("添加养成目标", systemImage: "plus")
                            .font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 14)
                            .frame(height: 34)
                    }
                    .buttonStyle(.glassProminent)
                    .padding(.top, 4)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 22)
                .listRowBackground(rowBg)
            } else {
                ForEach(Array(trainingQueue.enumerated()), id: \.element.id) { idx, item in
                    eliteQueueRow(item: item, index: idx)
                        .listRowBackground(rowBg)
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            Button(role: .destructive) {
                                hapticTrigger.toggle()
                                Task { await removeTrainingOperator(item) }
                            } label: {
                                Label("移除", systemImage: "trash")
                            }
                        }
                        .swipeActions(edge: .leading, allowsFullSwipe: true) {
                            if idx > 0 {
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await moveTrainingItem(from: idx, to: 0) }
                                } label: {
                                    Label("置顶", systemImage: "arrow.up.to.line")
                                }
                                .tint(Color.accentColor)
                            }
                        }
                        .contextMenu {
                            if idx > 0 {
                                Button {
                                    Task { await moveTrainingItem(from: idx, to: 0) }
                                } label: {
                                    Label("置顶为当前目标", systemImage: "arrow.up.to.line")
                                }
                                Button {
                                    Task { await moveTrainingItem(from: idx, to: idx - 1) }
                                } label: {
                                    Label("上移一位", systemImage: "chevron.up")
                                }
                            }
                            if idx < trainingQueue.count - 1 {
                                Button {
                                    Task { await moveTrainingItem(from: idx, to: idx + 1) }
                                } label: {
                                    Label("下移一位", systemImage: "chevron.down")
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
                .onMove { source, destination in
                    hapticTrigger.toggle()
                    moveTrainingOffsets(from: source, to: destination)
                }
            }
        } header: {
            HStack {
                Text("精英化队列")
                Spacer()
                if !trainingQueue.isEmpty {
                    Text("\(trainingQueue.count) 位干员 · 缺口 \(currentMissing.count) 种")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
        } footer: {
            if !trainingQueue.isEmpty {
                Text("左滑可移除，右滑可置顶为当前目标；点右上角「排序」可拖动调整顺序。")
            }
        }

        // Section 3: Native iOS Automation Settings
        Section("自动化设置") {
            Toggle(isOn: Binding(
                get: { trainingSettings.autoSwitch },
                set: { v in
                    var next = trainingSettings
                    next.autoSwitch = v
                    Task { await updateTrainingSettings(next) }
                }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("自动切换")
                        .font(.body)
                    Text("当前目标集齐后自动切换队列下一位")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .tint(Color.accentColor)
            .listRowBackground(rowBg)

            Toggle(isOn: Binding(
                get: { trainingSettings.notifyOnComplete },
                set: { v in
                    var next = trainingSettings
                    next.notifyOnComplete = v
                    Task { await updateTrainingSettings(next) }
                }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("完成通知")
                        .font(.body)
                    Text("养成目标材料集齐后推送提醒")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .tint(Color.accentColor)
            .listRowBackground(rowBg)
        }
    }

    private func eliteQueueRow(item: TrainingQueueDetailedItem, index: Int) -> some View {
        let isCurrent = index == 0
        let pct = max(0, min(100, item.progress ?? 0))
        let missing = (item.materials ?? []).filter { ($0.stillNeeded ?? 0) > 0 }
        let visibleMissing = isCurrent ? Array(missing.prefix(3)) : []
        let hiddenMissing = max(missing.count - visibleMissing.count, 0)

        return HStack(alignment: .top, spacing: 12) {
            queueOperatorAvatar(
                id: item.operatorId,
                name: item.displayName,
                rank: index + 1,
                highlighted: isCurrent
            )

            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Text(item.displayName)
                        .font(.body.weight(.semibold))
                        .lineLimit(1)
                    if isCurrent {
                        LaPlumaBadge(text: "当前目标", tint: .accentColor)
                    }
                    Spacer(minLength: 4)
                    Text("\(item.rarity)★")
                        .font(.caption.weight(.semibold).monospacedDigit())
                        .foregroundStyle(.secondary)
                }

                HStack(spacing: 6) {
                    Text("精\(item.currentElite ?? 0) → 精\(item.targetElite ?? 2)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Text("·")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                    Text("\(Int(pct.rounded()))%")
                        .font(.caption.weight(.semibold).monospacedDigit())
                        .foregroundStyle(pct >= 100 ? Color.green : Color.accentColor)
                    if isCurrent {
                        Text("·")
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                        Text(missing.isEmpty ? "材料已集齐" : "缺 \(missing.count) 种")
                            .font(.caption)
                            .foregroundStyle(missing.isEmpty ? Color.green : Color.secondary)
                    }
                }

                ProgressView(value: pct, total: 100)
                    .tint(pct >= 100 ? .green : Color.accentColor)
                    .scaleEffect(x: 1, y: 0.85, anchor: .center)

                if !visibleMissing.isEmpty {
                    FlowPillWrap(items: visibleMissing) { mat in
                        HStack(spacing: 3) {
                            Text(mat.name)
                                .foregroundStyle(.secondary)
                            Text("-\(mat.stillNeeded ?? 0)")
                                .fontWeight(.semibold)
                                .foregroundStyle(.red)
                        }
                        .font(.caption2.monospacedDigit())
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2.5)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                    }
                    .padding(.top, 2)
                    if hiddenMissing > 0 {
                        Text("另有 \(hiddenMissing) 种材料不足")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func queueOperatorAvatar(id: String, name: String, rank: Int, highlighted: Bool) -> some View {
        ZStack(alignment: .bottomTrailing) {
            if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: id) {
                AsyncImage(url: url) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    } else {
                        smallAvatarFallback(name)
                    }
                }
                .frame(width: 44, height: 44)
                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            } else {
                smallAvatarFallback(name)
            }

            Text("\(rank)")
                .font(.system(size: 10, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.white)
                .padding(.horizontal, 5)
                .padding(.vertical, 1.5)
                .background(highlighted ? Color.accentColor : Color.black.opacity(0.72), in: Capsule())
                .offset(x: 3, y: 3)
        }
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .strokeBorder(highlighted ? Color.accentColor.opacity(0.65) : LaPlumaPalette.cardBorder(colorScheme), lineWidth: highlighted ? 1.5 : 0.75)
        )
    }

    private func smallAvatarFallback(_ name: String) -> some View {
        RoundedRectangle(cornerRadius: 11, style: .continuous)
            .fill(LaPlumaPalette.cardMutedFill(colorScheme))
            .frame(width: 44, height: 44)
            .overlay(
                Text(String(name.prefix(1)))
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.secondary)
            )
    }

    // MARK: - 2A. Mastery Catalog Sheet (Web 3-Column Grid)

    private var filteredMasteryCatalog: [MasteryCandidate] {
        let q = masterySearch.trimmingCharacters(in: .whitespacesAndNewlines)
        return masteryCatalog.filter { op in
            if let masteryRarity, op.rarity != masteryRarity { return false }
            if !q.isEmpty, !op.name.localizedCaseInsensitiveContains(q), !op.id.localizedCaseInsensitiveContains(q) {
                return false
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

                            Spacer(minLength: 0)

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
                                Button("查看全部干员") {
                                    masterySearch = ""
                                    masteryRarity = nil
                                    masteryStatusFilter = .all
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
                                let disabledText = Self.masteryDisabledLabel(op.disabledReason)
                                let badgeText = op.eligible
                                    ? (queued.isEmpty ? "精二 · \(op.skillCount) 技能" : "队列 \(queued.count) · \(op.skillCount) 技能")
                                    : disabledText
                                let badgeTint: Color = op.eligible ? .accentColor : .secondary

                                operatorCatalogTile(
                                    id: op.id,
                                    name: op.name,
                                    subtitle: "\(Self.formatProfession(op.profession)) · \(op.rarity)★",
                                    badgeText: badgeText,
                                    badgeTint: badgeTint,
                                    meta: queued.first.map { "技能\($0.skillIndex) M\($0.confirmedLevel)→M\($0.targetLevel)" },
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
            .scrollIndicators(.hidden)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("添加专精目标")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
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
                .scrollIndicators(.hidden)
            }
            .task {
                if masteryCatalog.isEmpty {
                    await loadMasteryCatalog()
                }
            }
        }
    }

    // MARK: - 2B. Mastery Native iOS InsetGrouped List Sections

    @ViewBuilder
    private var masteryListSections: some View {
        let status = masteryStatus
        let items = (status?.items ?? []).sorted { $0.order < $1.order }
        let campaignStatus = status?.campaign.status ?? "idle"
        let settings = status?.campaign.settings ?? MasterySettings()
        let canResume = ["paused", "blocked", "interrupted"].contains(campaignStatus)
        let canStart = items.contains { $0.enabled && $0.phase != "completed" && $0.phase != "skipped" }
        let startBlocked = masteryPreflight?.isReady == false
        let waitingCount = items.filter { $0.enabled && $0.phase == "queued" }.count
        let runningCount = items.filter { ["starting", "running", "verifying"].contains($0.phase) }.count
        let trainingCount = items.filter { $0.phase == "training" }.count
        let attentionCount = items.filter { ["blocked", "failed", "interrupted"].contains($0.phase) }.count
        let completedCount = items.filter { $0.phase == "completed" }.count
        let rowBg = LaPlumaPalette.cardFill(colorScheme)

        let campaignTint: Color = {
            switch campaignStatus {
            case "running": return .blue
            case "blocked", "interrupted": return .orange
            case "completed": return .green
            default: return .secondary
            }
        }()

        // Section 1: Campaign Status & Primary Controls
        Section {
            if startBlocked, let reason = masteryPreflight?.blockingReason {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.subheadline)
                        .foregroundStyle(.orange)
                    Text(reason)
                        .font(.caption)
                        .foregroundStyle(.orange)
                }
                .listRowBackground(Color.orange.opacity(0.10))
            }

            HStack(spacing: 10) {
                LaPlumaGlyphView(.mastery, size: 18)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 28, height: 28)
                    .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("自动专精")
                        .font(.body.weight(.semibold))
                    Text("等待 \(waitingCount) · 执行 \(runningCount) · 训练 \(trainingCount) · 需处理 \(attentionCount) · 完成 \(completedCount)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 4)
                LaPlumaBadge(text: masteryCampaignLabel(campaignStatus), tint: campaignTint)
            }
            .listRowBackground(rowBg)

            if campaignStatus == "running" {
                Button {
                    hapticTrigger.toggle()
                    Task { await pauseMastery() }
                } label: {
                    HStack {
                        Spacer()
                        Label("暂停执行", systemImage: "pause.fill")
                            .font(.subheadline.weight(.semibold))
                        Spacer()
                    }
                }
                .disabled(masteryActionBusy)
                .listRowBackground(rowBg)

                Button(role: .destructive) {
                    hapticTrigger.toggle()
                    showStopMasteryConfirm = true
                } label: {
                    HStack {
                        Spacer()
                        Label("停止队列", systemImage: "stop.fill")
                            .font(.subheadline.weight(.semibold))
                        Spacer()
                    }
                }
                .disabled(masteryActionBusy)
                .listRowBackground(rowBg)
            } else {
                Button {
                    hapticTrigger.toggle()
                    Task {
                        if canResume { await resumeMastery() }
                        else { await startMastery() }
                    }
                } label: {
                    HStack {
                        Spacer()
                        Label(canResume ? "继续执行" : "开始专精队列", systemImage: "play.fill")
                            .font(.subheadline.weight(.semibold))
                        Spacer()
                    }
                    .foregroundStyle((masteryActionBusy || !canStart || startBlocked) ? Color.secondary : Color.accentColor)
                }
                .disabled(masteryActionBusy || !canStart || startBlocked)
                .listRowBackground(rowBg)

                if canResume {
                    Button(role: .destructive) {
                        showStopMasteryConfirm = true
                    } label: {
                        HStack {
                            Spacer()
                            Label("停止队列", systemImage: "stop.fill")
                                .font(.subheadline.weight(.semibold))
                            Spacer()
                        }
                    }
                    .disabled(masteryActionBusy)
                    .listRowBackground(rowBg)
                }
            }
        } footer: {
            Text("队列在服务端运行，关闭页面不影响执行。")
        }

        // Section 2: Mastery Queue Rows
        Section {
            if items.isEmpty {
                VStack(spacing: 10) {
                    LaPlumaGlyphView(.mastery, size: 28).foregroundStyle(.secondary)
                    Text("专精队列为空")
                        .font(.subheadline.weight(.semibold))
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
                            .font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 14)
                            .frame(height: 34)
                    }
                    .buttonStyle(.glassProminent)
                    .padding(.top, 4)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 22)
                .listRowBackground(rowBg)
            } else {
                let allIDs = items.map(\.id)
                ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                    let stepBusy = ["starting", "running", "verifying"].contains(item.phase)
                    let moveLocked = stepBusy || item.phase == "training"
                    let canRetry = ["blocked", "failed", "interrupted"].contains(item.phase)

                    masteryQueueRow(item: item, index: idx)
                        .listRowBackground(rowBg)
                        .moveDisabled(moveLocked || masteryActionBusy)
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            if !stepBusy && !masteryActionBusy {
                                Button(role: .destructive) {
                                    hapticTrigger.toggle()
                                    pendingRemoveMastery = item
                                } label: {
                                    Label("移除", systemImage: "trash")
                                }
                            }
                        }
                        .swipeActions(edge: .leading, allowsFullSwipe: false) {
                            if canRetry && !masteryActionBusy {
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await retryMasteryItem(item) }
                                } label: {
                                    Label("重试", systemImage: "arrow.clockwise")
                                }
                                .tint(.orange)
                            }
                            if !stepBusy && !masteryActionBusy {
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await toggleMasteryEnabled(item) }
                                } label: {
                                    Label(item.enabled ? "暂停" : "恢复", systemImage: item.enabled ? "pause.fill" : "play.fill")
                                }
                                .tint(item.enabled ? .secondary : Color.accentColor)
                            }
                        }
                        .contextMenu {
                            if !stepBusy && !masteryActionBusy {
                                Button {
                                    Task { await toggleMasteryEnabled(item) }
                                } label: {
                                    Label(item.enabled ? "暂停该目标" : "恢复该目标", systemImage: item.enabled ? "pause.fill" : "play.fill")
                                }
                            }
                            if canRetry && !masteryActionBusy {
                                Button {
                                    Task { await retryMasteryItem(item) }
                                } label: {
                                    Label("重置并重试", systemImage: "arrow.clockwise")
                                }
                            }
                            if !moveLocked && !masteryActionBusy {
                                if idx > 0 {
                                    Button {
                                        Task { await moveMasteryItem(ids: allIDs, from: idx, to: idx - 1) }
                                    } label: {
                                        Label("上移一位", systemImage: "chevron.up")
                                    }
                                }
                                if idx < items.count - 1 {
                                    Button {
                                        Task { await moveMasteryItem(ids: allIDs, from: idx, to: idx + 1) }
                                    } label: {
                                        Label("下移一位", systemImage: "chevron.down")
                                    }
                                }
                            }
                            if !stepBusy && !masteryActionBusy {
                                Divider()
                                Button(role: .destructive) {
                                    pendingRemoveMastery = item
                                } label: {
                                    Label("移出队列", systemImage: "trash")
                                }
                            }
                        }
                }
                .onMove { source, destination in
                    hapticTrigger.toggle()
                    moveMasteryOffsets(items: items, from: source, to: destination)
                }
            }
        } header: {
            HStack {
                Text("专精队列")
                Spacer()
                if !items.isEmpty {
                    Text("\(items.count) 项")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
        } footer: {
            if !items.isEmpty {
                Text("左滑可移除，右滑可暂停/恢复或重试；点右上角「排序」可拖动调整顺序。")
            }
        }

        // Section 3: Native iOS Execution Settings
        Section("执行设置") {
            Picker("检查间隔", selection: Binding(
                get: { settings.probeIntervalMinutes },
                set: { mins in
                    var next = settings
                    next.probeIntervalMinutes = mins
                    Task { await saveMasterySettings(next) }
                }
            )) {
                Text("每小时检查").tag(60)
                Text("每 2 小时检查").tag(120)
                Text("每 6 小时检查").tag(360)
            }
            .pickerStyle(.menu)
            .disabled(masteryActionBusy)
            .listRowBackground(rowBg)

            Picker("受阻策略", selection: Binding(
                get: { settings.onItemBlocked == "pause" ? "pause" : "skip" },
                set: { policy in
                    var next = settings
                    next.onItemBlocked = policy
                    Task { await saveMasterySettings(next) }
                }
            )) {
                Text("跳过并继续").tag("skip")
                Text("暂停队列").tag("pause")
            }
            .pickerStyle(.menu)
            .disabled(masteryActionBusy)
            .listRowBackground(rowBg)

            Toggle("运行前启动游戏", isOn: Binding(
                get: { settings.autoStartGame },
                set: { v in
                    var next = settings; next.autoStartGame = v
                    Task { await saveMasterySettings(next) }
                }
            ))
            .tint(Color.accentColor)
            .listRowBackground(rowBg)

            Toggle("完成通知", isOn: Binding(
                get: { settings.notifyOnComplete },
                set: { v in
                    var next = settings; next.notifyOnComplete = v
                    Task { await saveMasterySettings(next) }
                }
            ))
            .tint(Color.accentColor)
            .listRowBackground(rowBg)

            Toggle("受阻通知", isOn: Binding(
                get: { settings.notifyOnBlocked },
                set: { v in
                    var next = settings; next.notifyOnBlocked = v
                    Task { await saveMasterySettings(next) }
                }
            ))
            .tint(Color.accentColor)
            .listRowBackground(rowBg)
        }
    }

    private func masteryQueueRow(item: MasteryQueueItem, index: Int) -> some View {
        let stepBusy = ["starting", "running", "verifying"].contains(item.phase)
        let phaseTint = masteryPhaseColor(item.phase)

        return HStack(alignment: .top, spacing: 12) {
            queueOperatorAvatar(
                id: item.operatorId,
                name: item.operatorName,
                rank: index + 1,
                highlighted: stepBusy || item.phase == "training"
            )

            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Text("\(item.operatorName) · \(item.skillName)")
                        .font(.body.weight(.semibold))
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    LaPlumaBadge(text: masteryPhaseText(item.phase), tint: phaseTint)
                    if !item.enabled {
                        LaPlumaBadge(text: "已暂停", tint: .secondary)
                    }
                }

                HStack(spacing: 6) {
                    Text("技能 \(item.skillIndex)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Text("·")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                    Text("M\(item.confirmedLevel) → M\(item.targetLevel)")
                        .font(.caption.weight(.semibold).monospacedDigit())
                        .foregroundStyle(Color.accentColor)
                }

                if let blockedMsg = item.blocked?.message, !blockedMsg.isEmpty {
                    Text(blockedMsg)
                        .font(.caption2)
                        .foregroundStyle(.orange)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
            }
        }
        .padding(.vertical, 4)
        .opacity(item.enabled ? 1 : 0.6)
    }

    // MARK: - Shared Catalog & Row Components

    private func operatorCatalogTile(
        id: String,
        name: String,
        subtitle: String,
        badgeText: String,
        badgeTint: Color,
        meta: String?,
        interactive: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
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

                if let meta, !meta.isEmpty {
                    Text(meta)
                        .font(.system(size: 9.5))
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 132)
            .padding(.horizontal, 6)
            .padding(.vertical, 10)
            .background(
                interactive ? LaPlumaPalette.cardFill(colorScheme) : LaPlumaPalette.cardMutedFill(colorScheme),
                in: RoundedRectangle(cornerRadius: 16, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
            )
            .opacity(interactive ? 1 : 0.68)
        }
        .buttonStyle(.plain)
        .disabled(!interactive)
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

    private func searchField(placeholder: String, text: Binding<String>) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.caption)
                .foregroundStyle(.secondary)
            TextField(placeholder, text: text)
                .font(.subheadline)
                .textInputAutocapitalization(.never)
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

    private func rarityMenu(selection: Binding<Int?>) -> some View {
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
    }

    private func filterPillLabel(title: String, icon: String) -> some View {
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

    private func paginationFooter(visible: Int, total: Int, step: Int, onLoadMore: @escaping () -> Void) -> some View {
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

    private func catalogErrorCard(title: String, message: String, onRetry: @escaping () -> Void) -> some View {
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

    private static func formatProfession(_ raw: String?) -> String {
        switch (raw ?? "").uppercased() {
        case "PIONEER": return "先锋"
        case "WARRIOR": return "近卫"
        case "TANK": return "重装"
        case "SNIPER": return "狙击"
        case "CASTER": return "术师"
        case "MEDIC": return "医疗"
        case "SUPPORT": return "辅助"
        case "SPECIAL": return "特种"
        default: return raw?.isEmpty == false ? raw! : "干员"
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
        default: return code?.isEmpty == false ? code! : "不可专精"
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

    private func loadAll() async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await loadEliteQueue() }
            group.addTask { await loadEliteCatalog() }
            group.addTask { await loadMasteryData() }
            group.addTask { await loadMasteryCatalog() }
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
        if let plan = try? await appState.client.generateTrainingPlan(mode: planMode.rawValue),
           token == planRequestToken {
            currentPlan = plan
        }
    }

    private func applyCurrentPlan() async {
        guard !trainingQueue.isEmpty, !isApplyingPlan else { return }
        isApplyingPlan = true
        defer { isApplyingPlan = false }
        do {
            let plan: TrainingPlanResponse
            if let existing = currentPlan {
                plan = existing
            } else {
                let fetched = try await appState.client.generateTrainingPlan(mode: planMode.rawValue)
                currentPlan = fetched
                plan = fetched
            }
            let res = try await appState.client.applyTrainingPlan(plan, settings: trainingSettings)
            let count = res.stageCount ?? res.totalStages ?? 0
            appState.showToast(count > 0 ? "已将 \(count) 个推荐关卡加入今日流程" : "已将推荐关卡加入今日流程")
        } catch {
            appState.showToast("应用失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func startMastery() async {
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        do {
            masteryStatus = try await appState.client.startMastery()
            appState.showToast("自动专精已启动")
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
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

    private func stopMastery() async {
        masteryActionBusy = true
        defer { masteryActionBusy = false }
        do {
            masteryStatus = try await appState.client.stopMastery()
            appState.showToast("已停止自动专精")
        } catch {
            appState.showToast("停止失败：\(error.localizedDescription)", isError: true)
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

private struct MasteryTargetPickerSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    let candidate: MasteryCandidate
    let queuedItems: [MasteryQueueItem]
    let onAdded: () -> Void

    private struct SkillDraft {
        var selected: Bool
        var currentLevel: Int
        var targetLevel: Int
    }

    @State private var detail: MasteryOperatorDetail?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var drafts: [Int: SkillDraft] = [:]
    @State private var isSubmitting = false

    private var selectedInputs: [MasteryAddItemInput] {
        guard let detail else { return [] }
        let queuedSkillSet = Set(queuedItems.map(\.skillIndex))
        return detail.skills.compactMap { skill in
            guard !queuedSkillSet.contains(skill.index),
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
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    if isLoading {
                        LaPlumaCard {
                            ProgressView("正在读取技能和材料…")
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 28)
                        }
                    } else if let detail {
                        LaPlumaCard(cornerRadius: 18, padding: 14) {
                            HStack(spacing: 12) {
                                if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: detail.id) {
                                    AsyncImage(url: url) { phase in
                                        if let img = phase.image { img.resizable().scaledToFill() }
                                        else { RoundedRectangle(cornerRadius: 12).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                    }
                                    .frame(width: 46, height: 46)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(detail.name)
                                        .font(.system(size: 16, weight: .bold))
                                    Text("\(detail.profession) · \(detail.rarity)★ · 精二")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                            }
                        }

                        Text("当前等级仅作材料估算，实际以游戏内为准。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)

                        ForEach(detail.skills) { skill in
                            skillCard(skill)
                        }

                        if let errorMessage {
                            Text(errorMessage)
                                .font(.caption)
                                .foregroundStyle(.red)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }

                        Button {
                            Task { await submit() }
                        } label: {
                            HStack(spacing: 6) {
                                if isSubmitting { ProgressView().tint(.white).scaleEffect(0.75) }
                                Text(isSubmitting ? "加入中…" : "加入专精队列\(selectedInputs.isEmpty ? "" : " (\(selectedInputs.count))")")
                                    .font(.system(size: 14, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 36)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isSubmitting || selectedInputs.isEmpty)
                    } else if let errorMessage {
                        LaPlumaCard {
                            VStack(spacing: 10) {
                                Text("读取干员技能失败").font(.headline)
                                Text(errorMessage).font(.caption).foregroundStyle(.secondary)
                                Button("重试") { Task { await loadDetail() } }
                                    .buttonStyle(.glassProminent)
                                    .controlSize(.small)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 20)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 28)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("设置专精目标")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
            .task { await loadDetail() }
        }
    }

    private func skillCard(_ skill: MasterySkillDetail) -> some View {
        let queuedItem = queuedItems.first { $0.skillIndex == skill.index }
        let draft = drafts[skill.index] ?? SkillDraft(selected: false, currentLevel: 0, targetLevel: 3)
        let nodes = skill.materialNodes(forDeclaredLevel: draft.currentLevel)

        return LaPlumaCard(cornerRadius: 16, padding: 12) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Button {
                        guard queuedItem == nil else { return }
                        var next = draft
                        next.selected.toggle()
                        drafts[skill.index] = next
                    } label: {
                        HStack(spacing: 8) {
                            Image(systemName: draft.selected ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(queuedItem != nil ? Color.secondary : (draft.selected ? Color.accentColor : Color.secondary))
                            Text("技能 \(skill.index) · \(skill.name)")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(.primary)
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(queuedItem != nil)

                    Spacer()

                    if let q = queuedItem {
                        LaPlumaBadge(text: "队列中 M\(q.confirmedLevel)→M\(q.targetLevel)", tint: .purple)
                    }
                }

                if draft.selected && queuedItem == nil {
                    HStack(spacing: 10) {
                        Picker("当前", selection: Binding(
                            get: { draft.currentLevel },
                            set: { lv in
                                drafts[skill.index] = SkillDraft(
                                    selected: true,
                                    currentLevel: lv,
                                    targetLevel: max(lv + 1, min(draft.targetLevel, 3))
                                )
                            }
                        )) {
                            Text("当前 M0").tag(0)
                            Text("当前 M1").tag(1)
                            Text("当前 M2").tag(2)
                        }
                        .pickerStyle(.menu)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                        Picker("目标", selection: Binding(
                            get: { draft.targetLevel },
                            set: { lv in
                                drafts[skill.index] = SkillDraft(selected: true, currentLevel: draft.currentLevel, targetLevel: lv)
                            }
                        )) {
                            ForEach((draft.currentLevel + 1)...3, id: \.self) { lv in
                                Text("目标 M\(lv)").tag(lv)
                            }
                        }
                        .pickerStyle(.menu)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    if !nodes.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("M\(draft.currentLevel) → M\(draft.currentLevel + 1) 本级材料")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            FlowPillWrap(items: nodes) { mat in
                                HStack(spacing: 4) {
                                    if let iconID = mat.iconId,
                                       let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconID) {
                                        AsyncImage(url: url) { phase in
                                            if let img = phase.image { img.resizable().scaledToFit() }
                                        }
                                        .frame(width: 16, height: 16)
                                    }
                                    Text(mat.name)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                    Text(mat.stillNeeded > 0 ? "缺 \(mat.stillNeeded)" : "齐")
                                        .font(.caption2.weight(.bold))
                                        .foregroundStyle(mat.stillNeeded > 0 ? Color.red : Color.green)
                                }
                                .padding(.horizontal, 7)
                                .padding(.vertical, 4)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                            }
                        }
                    }
                }
            }
        }
        .opacity(queuedItem != nil ? 0.62 : 1)
    }

    private func loadDetail() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            let loaded = try await appState.client.fetchMasteryOperatorDetail(operatorId: candidate.id, declaredLevel: 0)
            detail = loaded
            let queuedSet = Set(queuedItems.map(\.skillIndex))
            let firstAvailable = loaded.skills.first { !queuedSet.contains($0.index) }?.index
            var next: [Int: SkillDraft] = [:]
            for s in loaded.skills {
                next[s.index] = SkillDraft(selected: s.index == firstAvailable, currentLevel: 0, targetLevel: 3)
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
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - Training Plan Detail Sheet

private struct TrainingPlanDetailSheet: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    let plan: TrainingPlanResponse
    let onApply: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if let warnings = plan.warnings, !warnings.isEmpty {
                        LaPlumaCard(cornerRadius: 16, padding: 12) {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("注意事项")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(.orange)
                                ForEach(warnings, id: \.self) { w in
                                    Text("• \(w)")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }

                    if let stages = plan.stages, !stages.isEmpty {
                        LaPlumaSectionCard(
                            icon: PrtsGlyph.target.assetName,
                            title: "完整关卡列表",
                            subtitle: "约消耗 \(plan.totalSanity ?? 0) 理智\(plan.estimatedTime.map { " · \($0)" } ?? "")",
                            tint: .accentColor
                        ) {
                            VStack(spacing: 8) {
                                ForEach(stages) { st in
                                    VStack(alignment: .leading, spacing: 6) {
                                        HStack {
                                            Text(st.stage)
                                                .font(.system(size: 14, weight: .bold, design: .rounded))
                                                .foregroundStyle(st.isOpen == false ? Color.red : Color.accentColor)
                                            if st.isOpen == false {
                                                LaPlumaBadge(text: "未开放", tint: .red)
                                            }
                                            Spacer()
                                            Text("×\(st.resolvedTimes) · \(st.resolvedSanity) 理智")
                                                .font(.caption.monospacedDigit())
                                                .foregroundStyle(.secondary)
                                        }
                                        if !st.materials.isEmpty {
                                            Text(st.materials.map { "\($0.name) ×\($0.count)" }.joined(separator: "、"))
                                                .font(.caption2)
                                                .foregroundStyle(.secondary)
                                        }
                                    }
                                    .padding(10)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                                }
                            }
                        }
                    }

                    Button {
                        onApply()
                        dismiss()
                    } label: {
                        Label("应用推荐关卡到今日流程", systemImage: "checkmark.circle.fill")
                            .font(.system(size: 14, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 36)
                    }
                    .buttonStyle(.glassProminent)
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 28)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("材料与完整详情")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
    }
}
