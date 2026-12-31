import LaPlumaCore
import SwiftUI

extension TrainingView {
    enum ModuleStatusFilter: String, CaseIterable, Identifiable {
        case upgradable = "upgradable"
        case owned = "owned"
        case all = "all"
        var id: String { rawValue }
        var label: String {
            switch self {
            case .upgradable: return "已精二"
            case .owned: return "已拥有"
            case .all: return "全部"
            }
        }
    }

    enum ModuleStateFilter: String, CaseIterable, Identifiable {
        case all = "all"
        case locked = "locked"
        case incomplete = "incomplete"
        case unlocked = "unlocked"
        case maxed = "maxed"
        var id: String { rawValue }
        var label: String {
            switch self {
            case .all: return "全部模组"
            case .locked: return "未开模组"
            case .incomplete: return "未满级"
            case .unlocked: return "已有模组"
            case .maxed: return "已全3级"
            }
        }
    }

    var filteredModuleOperators: [ModuleOperatorCandidate] {
        let q = moduleSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return moduleOperators.filter { op in
            if let r = moduleRarity, op.rarity != r { return false }
            switch moduleStateFilter {
            case .all: break
            case .locked: if op.unlockedCount > 0 { return false }
            case .incomplete: if op.maxedCount >= op.totalModules { return false }
            case .unlocked: if op.unlockedCount == 0 { return false }
            case .maxed: if op.maxedCount < op.totalModules { return false }
            }
            if !q.isEmpty {
                let matchOp = op.name.lowercased().contains(q) || op.id.lowercased().contains(q)
                let matchMod = op.modules.contains { $0.name.lowercased().contains(q) }
                if !matchOp && !matchMod { return false }
            }
            return true
        }
    }

    // MARK: - macOS Module Workspace Panels

    #if os(macOS)
    var macModuleCatalogPanel: some View {
        let list = filteredModuleOperators
        let queuedByOp = Dictionary(grouping: moduleQueue, by: \.operatorId)
        let desktopCols = [GridItem(.adaptive(minimum: 122), spacing: 10)]

        return LaPlumaSectionCard(
            icon: "puzzlepiece.extension",
            title: "干员模组",
            subtitle: moduleHasSklandEquips ? "点选干员配置目标 X/Y 模组，加入即自动同步所需关卡" : "请先同步森空岛以获取已解锁模组状态与等级",
            tint: .accentColor
        ) {
            HStack(spacing: 8) {
                if !moduleHasData {
                    Button {
                        Task { await refreshModuleStaticData() }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.down.circle")
                                .font(.caption.weight(.semibold))
                            Text(moduleSyncingGameData ? "同步中…" : "同步模组表")
                                .font(.caption.weight(.semibold))
                        }
                        .padding(.horizontal, 10)
                        .frame(height: 26)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(moduleSyncingGameData)
                }
                LaPlumaBadge(text: "共 \(list.count) 名", tint: .accentColor)
            }
        } bodyContent: {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    searchField(placeholder: "搜索干员或模组", text: $moduleSearch)
                    rarityMenu(selection: $moduleRarity)

                    Menu {
                        ForEach(ModuleStatusFilter.allCases) { opt in
                            Button {
                                moduleStatusFilter = opt
                            } label: {
                                HStack {
                                    Text(opt.label)
                                    if moduleStatusFilter == opt { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    } label: {
                        filterPillLabel(title: moduleStatusFilter.label, icon: "line.3.horizontal.decrease.circle")
                    }
                    .laPlumaCleanMenu()

                    Menu {
                        ForEach(ModuleStateFilter.allCases) { opt in
                            Button {
                                moduleStateFilter = opt
                            } label: {
                                HStack {
                                    Text(opt.label)
                                    if moduleStateFilter == opt { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    } label: {
                        filterPillLabel(title: moduleStateFilter.label, icon: "puzzlepiece.extension")
                    }
                    .laPlumaCleanMenu()
                }

                if !moduleHasData && !moduleLoading {
                    HStack(spacing: 10) {
                        Image(systemName: "info.circle.fill")
                            .foregroundStyle(.orange)
                        Text("本地尚未生成模组静态表，点击「同步模组表」获取全部解锁任务与 1–3 级材料。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button(moduleSyncingGameData ? "同步中…" : "同步模组表") {
                            Task { await refreshModuleStaticData() }
                        }
                        .buttonStyle(.glass)
                        .controlSize(.small)
                        .disabled(moduleSyncingGameData)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }

                ScrollView {
                    if moduleLoading && moduleOperators.isEmpty {
                        ProgressView("正在读取模组干员…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else if let moduleError, moduleOperators.isEmpty {
                        catalogErrorCard(title: "模组列表加载失败", message: moduleError) {
                            Task { await loadModuleCatalog() }
                        }
                    } else if list.isEmpty {
                        VStack(spacing: 8) {
                            Image(systemName: "puzzlepiece.extension")
                                .font(.title2)
                                .foregroundStyle(.secondary)
                            Text("暂无匹配干员").font(.subheadline.weight(.semibold))
                            Button("查看全部干员") {
                                moduleSearch = ""
                                moduleRarity = nil
                                moduleStatusFilter = .all
                                moduleStateFilter = .all
                            }
                            .buttonStyle(.glass)
                            .controlSize(.small)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 36)
                    } else {
                        VStack(spacing: 12) {
                            LazyVGrid(columns: desktopCols, spacing: 10) {
                                ForEach(Array(list.prefix(moduleVisibleCount))) { op in
                                    moduleCatalogTile(op: op, queuedItems: queuedByOp[op.id] ?? [])
                                }
                            }
                            .opacity(moduleLoading ? 0.65 : 1)

                            if list.count > moduleVisibleCount {
                                paginationFooter(visible: min(moduleVisibleCount, list.count), total: list.count, step: 72) {
                                    moduleVisibleCount += 72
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

    var macModuleQueueColumn: some View {
        ScrollView {
            VStack(spacing: LaPlumaMetrics.sectionGap) {
                if let current = moduleQueue.first {
                    let backlog = Array(moduleQueue.dropFirst())
                    moduleHeroCard(for: current)
                    if !backlog.isEmpty {
                        moduleBacklogCard(backlog: backlog)
                    }
                } else {
                    moduleEmptyStateCard
                }
                moduleAutomationSettingsCard
            }
        }
        .scrollIndicators(.never)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
    #endif

    // MARK: - iOS Module Workspace & Sheet

    var moduleWorkspaceContent: some View {
        VStack(spacing: LaPlumaMetrics.sectionGap) {
            if !moduleHasData && !moduleLoading {
                LaPlumaCard(cornerRadius: 16, padding: 12) {
                    HStack(spacing: 10) {
                        Image(systemName: "info.circle.fill").foregroundStyle(.orange)
                        Text("点击「同步模组表」获取全部解锁任务与 1–3 级材料规划")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button(moduleSyncingGameData ? "同步中…" : "同步") {
                            Task { await refreshModuleStaticData() }
                        }
                        .buttonStyle(.glass)
                        .controlSize(.small)
                        .disabled(moduleSyncingGameData)
                    }
                }
            }

            if let current = moduleQueue.first {
                let backlog = Array(moduleQueue.dropFirst())
                moduleHeroCard(for: current)
                if !backlog.isEmpty {
                    moduleBacklogCard(backlog: backlog)
                }
            } else {
                moduleEmptyStateCard
            }
            moduleAutomationSettingsCard
        }
    }

    var moduleCatalogSheet: some View {
        let list = filteredModuleOperators
        let queuedByOp = Dictionary(grouping: moduleQueue, by: \.operatorId)

        return NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    VStack(spacing: 8) {
                        searchField(placeholder: "搜索干员或模组", text: $moduleSearch)
                        HStack(spacing: 8) {
                            rarityMenu(selection: $moduleRarity)
                            Menu {
                                ForEach(ModuleStatusFilter.allCases) { opt in
                                    Button(opt.label) { moduleStatusFilter = opt }
                                }
                            } label: {
                                filterPillLabel(title: moduleStatusFilter.label, icon: "line.3.horizontal.decrease.circle")
                            }
                            .laPlumaCleanMenu()
                            Menu {
                                ForEach(ModuleStateFilter.allCases) { opt in
                                    Button(opt.label) { moduleStateFilter = opt }
                                }
                            } label: {
                                filterPillLabel(title: moduleStateFilter.label, icon: "puzzlepiece.extension")
                            }
                            .laPlumaCleanMenu()
                            Spacer()
                        }
                    }

                    if moduleLoading && moduleOperators.isEmpty {
                        ProgressView("正在读取模组干员…").padding(.vertical, 36)
                    } else if list.isEmpty {
                        Text("暂无匹配干员")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 32)
                    } else {
                        LazyVGrid(columns: catalogColumns, spacing: 10) {
                            ForEach(Array(list.prefix(moduleVisibleCount))) { op in
                                moduleCatalogTile(op: op, queuedItems: queuedByOp[op.id] ?? [])
                            }
                        }
                        if list.count > moduleVisibleCount {
                            paginationFooter(visible: min(moduleVisibleCount, list.count), total: list.count, step: 18) {
                                moduleVisibleCount += 18
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 28)
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("添加模组目标")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { showModuleCatalogSheet = false }
                }
            }
        }
    }

    // MARK: - Module Components (Reusing Elite/Mastery Primitives)

    private func moduleCatalogTile(op: ModuleOperatorCandidate, queuedItems: [ModuleQueueItem]) -> some View {
        let inQueue = !queuedItems.isEmpty
        let notElite2 = op.owned && (op.disabledReason == "not_elite2" || op.currentElite < 2)
        let allMaxed = op.owned && !notElite2 && op.totalModules > 0 && op.maxedCount >= op.totalModules
        let queuedTint = Color.laPlumaMasteryAccent(colorScheme)
        let badgeText: String = {
            if inQueue { return queuedItems.count > 1 ? "队列 \(queuedItems.count)" : "已在队列" }
            if !op.owned { return "未拥有" }
            if notElite2 { return "未精二" }
            if allMaxed { return "已全3级" }
            return "已开 \(op.unlockedCount)/\(op.totalModules)"
        }()
        let badgeTint: Color = {
            if inQueue { return queuedTint }
            if !op.owned || notElite2 { return .secondary }
            if allMaxed { return .orange }
            return op.unlockedCount > 0 ? .accentColor : .secondary
        }()
        return operatorCatalogTile(
            id: op.id,
            name: op.name,
            subtitle: "\(Self.formatProfession(op.profession)) · \(op.rarity)★",
            badgeText: badgeText,
            badgeTint: badgeTint,
            meta: nil,
            modulePills: op.modules,
            queuedModuleIDs: Set(queuedItems.map(\.moduleId)),
            cornerIndicator: inQueue ? .queued(queuedTint) : nil,
            dimWhenDisabled: !inQueue,
            interactive: op.owned && !notElite2
        ) {
            hapticTrigger.toggle()
            showModuleCatalogSheet = false
            selectedModuleOperator = op
        }
    }

    @ViewBuilder
    private func moduleTypeBadge(_ mod: OperatorModuleInfo, tint: Color = .accentColor, iconHeight: CGFloat = 13) -> some View {
        let hint = [mod.typeName1, mod.typeLabel, mod.name]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")

        ModuleTypeGlyphView(
            typeIcon: mod.typeIcon,
            typeLabel: mod.typeLabel,
            baseURL: appState.baseURL,
            tint: tint,
            height: iconHeight
        )
        .padding(.horizontal, 6.5)
        .padding(.vertical, 3)
        .background(tint.opacity(colorScheme == .dark ? 0.18 : 0.12), in: Capsule())
        .fixedSize()
        .accessibilityLabel(hint.isEmpty ? mod.typeLabel : hint)
        #if os(macOS)
        .help(hint.isEmpty ? mod.typeLabel : hint)
        #endif
    }

    @ViewBuilder
    private func moduleRequirementChecks(for item: ModuleQueueItem) -> some View {
        let materialsReady = item.isComplete
        let needsMission = item.currentLevel == 0 && !item.module.missions.isEmpty
        let missionDone = item.currentLevel > 0 || item.missionCompleted
        let matPct = min(99, max(0, Int(item.progress.rounded())))
        let stageCode = item.module.missions.compactMap(\.jumpStageCode).first(where: { !$0.isEmpty })
        let materialHint = materialsReady ? "材料已备齐" : "材料进度 \(matPct)%"
        let missionHint = missionDone
            ? "解锁任务已完成"
            : (stageCode.map { "解锁任务未完成（\($0)）" } ?? "解锁任务未完成")

        HStack(spacing: 5) {
            moduleStatusGlyph(
                glyph: .packageBox,
                lit: materialsReady,
                hint: materialHint
            )

            if needsMission {
                moduleStatusGlyph(
                    glyph: .target,
                    lit: missionDone,
                    hint: missionHint
                )
            }
        }
    }

    private func moduleStatusGlyph(glyph: PrtsGlyph, lit: Bool, hint: String) -> some View {
        LaPlumaGlyphView(glyph, size: 11.5)
            .foregroundStyle(
                lit
                    ? Color.green
                    : Color.secondary.opacity(colorScheme == .dark ? 0.45 : 0.40)
            )
            .frame(width: 20, height: 20)
            .background(
                lit
                    ? Color.green.opacity(colorScheme == .dark ? 0.20 : 0.14)
                    : Color.primary.opacity(colorScheme == .dark ? 0.06 : 0.05),
                in: Circle()
            )
            .overlay {
                if lit {
                    Circle()
                        .strokeBorder(Color.green.opacity(0.35), lineWidth: 0.75)
                }
            }
            .accessibilityLabel(hint)
            #if os(macOS)
            .help(hint)
            #endif
    }

    private func moduleReadinessRing(for current: ModuleQueueItem) -> some View {
        let needsMission = current.currentLevel == 0 && !current.module.missions.isEmpty
        let missionDone = current.currentLevel > 0 || current.missionCompleted
        let materialsReady = current.isComplete
        let allReady = materialsReady && (!needsMission || missionDone)
        let matPct = max(0, min(100, current.progress))

        let trimValue: Double
        let tint: Color
        let centerText: String?

        if allReady {
            trimValue = 1.0
            tint = .green
            centerText = nil
        } else if needsMission {
            if materialsReady || missionDone {
                trimValue = 0.5
                tint = .orange
                centerText = "1/2"
            } else {
                trimValue = (min(99, matPct) / 100.0) * 0.5
                tint = Color.accentColor
                centerText = "0/2"
            }
        } else {
            let capped = min(99, matPct)
            trimValue = capped / 100.0
            tint = Color.accentColor
            centerText = "\(Int(capped.rounded()))%"
        }

        return ZStack {
            Circle()
                .stroke(tint.opacity(colorScheme == .dark ? 0.22 : 0.16), lineWidth: 3.5)
            Circle()
                .trim(from: 0, to: trimValue)
                .stroke(tint, style: StrokeStyle(lineWidth: 3.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if let centerText {
                Text(centerText)
                    .font(.system(size: 11.5, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.primary)
            } else {
                Image(systemName: "checkmark")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(.green)
            }
        }
        .frame(width: 46, height: 46)
    }

    @ViewBuilder
    private func moduleHeroCard(for current: ModuleQueueItem) -> some View {
        let openStages = (modulePlan?.openStages ?? modulePlan?.stages?.filter { $0.isOpen != false }) ?? []
        let closedStages = (modulePlan?.closedStages ?? modulePlan?.stages?.filter { $0.isOpen == false }) ?? []
        let todayRuns = openStages.reduce(0) { $0 + $1.resolvedTimes }
        let missing = current.materials.filter { ($0.stillNeeded ?? 0) > 0 }
        let trueMissing = missing.filter { $0.craftable != true }
        let craftable = missing.filter { $0.craftable == true }
        let isBusy = pendingModuleIDs.contains(current.id)

        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 14) {
                operatorAvatar(id: current.operatorId, name: current.displayName, size: 58, cornerRadius: 16)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(Color.accentColor.opacity(0.45), lineWidth: 1.25)
                    )
                    .shadow(color: Color.accentColor.opacity(colorScheme == .dark ? 0.22 : 0.12), radius: 10, y: 4)

                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(current.displayName)
                            .font(.system(size: 18, weight: .bold))
                            .lineLimit(1)
                        moduleTypeBadge(current.module, tint: .accentColor, iconHeight: 14)
                        if moduleSmartStagesSynced {
                            LaPlumaBadge(text: "已接入 \(moduleSmartStageCount) 关", tint: .green)
                        }
                    }

                    HStack(spacing: 6) {
                        Text("\(Self.moduleLevelLabel(current.currentLevel)) → Lv.\(current.targetLevel)")
                            .font(.system(size: 12.5, weight: .medium).monospacedDigit())
                            .foregroundStyle(.secondary)
                        Text("·").foregroundStyle(.tertiary)
                        moduleRequirementChecks(for: current)
                    }
                    .lineLimit(1)

                    if !missing.isEmpty {
                        FlowPillWrap(items: Array((trueMissing + craftable).prefix(3))) { mat in
                            HStack(spacing: 3) {
                                Text(mat.name).foregroundStyle(.secondary)
                                if mat.craftable == true {
                                    Text("可合成 \(mat.stillNeeded ?? 0)")
                                        .fontWeight(.semibold)
                                        .foregroundStyle(Color.accentColor)
                                } else {
                                    Text("-\(mat.stillNeeded ?? 0)")
                                        .fontWeight(.semibold)
                                        .foregroundStyle(.red)
                                }
                            }
                            .font(.system(size: 10.5).monospacedDigit())
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2.5)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                        }
                        .padding(.top, 2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                VStack(alignment: .trailing, spacing: 6) {
                    moduleReadinessRing(for: current)
                    Button {
                        Task { await removeModuleItem(current) }
                    } label: {
                        Image(systemName: "trash")
                            .font(.caption)
                            .foregroundStyle(.red.opacity(0.85))
                    }
                    .buttonStyle(.plain)
                    .disabled(isBusy)
                    .help("从模组队列移除")
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 14)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)
                .padding(.horizontal, 16)

            if current.currentLevel == 0 && !current.module.missions.isEmpty {
                let stageCodes = current.module.missions.compactMap { ms -> String? in
                    guard let code = ms.jumpStageCode, !code.isEmpty else { return nil }
                    return code
                }
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Text("模组解锁任务")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.secondary)
                        ForEach(stageCodes, id: \.self) { code in
                            LaPlumaBadge(text: "指定关 \(code)", tint: .accentColor)
                        }
                        Spacer()
                        if current.missionCompleted {
                            LaPlumaBadge(text: "已完成", tint: .green)
                        } else if moduleSettings.autoRunMission {
                            LaPlumaBadge(text: "已接入自动导航", tint: .accentColor)
                        } else {
                            LaPlumaBadge(text: "未开启自动执行", tint: .secondary)
                        }
                    }
                    ForEach(Array(current.module.missions.enumerated()), id: \.element.id) { idx, ms in
                        HStack(alignment: .top, spacing: 6) {
                            Text("\(idx + 1). \(ms.desc)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            if let code = ms.jumpStageCode, !code.isEmpty {
                                Text(code)
                                    .font(.caption2.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(Color.accentColor)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(Color.accentColor.opacity(0.14), in: Capsule())
                            }
                        }
                    }
                    if !current.missionCompleted, let err = current.missionLastError, !err.isEmpty {
                        Text("上次自动执行：\(err)")
                            .font(.caption2)
                            .foregroundStyle(.orange)
                            .lineLimit(2)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 11)

                Rectangle()
                    .fill(LaPlumaPalette.divider(colorScheme))
                    .frame(height: 1)
                    .padding(.horizontal, 16)
            }

            Button {
                if modulePlan != nil { showModulePlanDetailSheet = true }
            } label: {
                let meaningfulWarnings = (modulePlan?.warnings ?? []).filter { w in
                    !w.isEmpty && w != "所有模组材料已集齐！" && w != "所有干员的材料已集齐！" && w != "所有材料已集齐！"
                }
                HStack(alignment: .center, spacing: 10) {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            Text("今日自动刷取")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(.secondary)
                            if let plan = modulePlan {
                                if !openStages.isEmpty {
                                    Text("·").foregroundStyle(.tertiary)
                                    Text("可刷 \(openStages.count) 关 · 预计 \(todayRuns) 次")
                                        .font(.system(size: 12, weight: .semibold).monospacedDigit())
                                        .foregroundStyle(Color.accentColor)
                                }
                                Text("·").foregroundStyle(.tertiary)
                                Text("约 \(plan.totalSanity ?? 0) 理智")
                                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }

                        if modulePlan != nil {
                            if !openStages.isEmpty {
                                FlowPillWrap(items: Array(openStages.prefix(6))) { st in
                                    Text("\(st.stage) ×\(st.resolvedTimes)")
                                        .font(.system(size: 12, weight: .semibold, design: .rounded).monospacedDigit())
                                        .foregroundStyle(Color.accentColor)
                                        .padding(.horizontal, 9)
                                        .padding(.vertical, 4)
                                        .background(Color.accentColor.opacity(colorScheme == .dark ? 0.18 : 0.12), in: Capsule())
                                }
                            } else if !closedStages.isEmpty {
                                FlowPillWrap(items: Array(closedStages.prefix(4))) { st in
                                    Text("\(st.stage) 今日未开放")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .foregroundStyle(.orange)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 3.5)
                                        .background(Color.orange.opacity(0.14), in: Capsule())
                                }
                            } else if !craftable.isEmpty {
                                Text("仓库素材充足，去加工站合成即可（无需额外刷材料关）· 点此查看合成拆解")
                                    .font(.caption)
                                    .foregroundStyle(.green)
                            } else {
                                Text("常规刷取材料已集齐，可前往游戏解锁或升级")
                                    .font(.caption)
                                    .foregroundStyle(.green)
                            }

                            if let firstWarning = meaningfulWarnings.first {
                                Text(firstWarning)
                                    .font(.caption2)
                                    .foregroundStyle(.orange)
                                    .lineLimit(2)
                            }
                        } else {
                            Text("加入后自动同步所需关卡")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)

                    if modulePlan != nil {
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.tertiary)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .laPlumaCardSurface(colorScheme: colorScheme)
    }

    private func moduleBacklogCard(backlog: [ModuleQueueItem]) -> some View {
        VStack(spacing: 0) {
            HStack {
                Text("后续模组队列")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Text("\(backlog.count) 项")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 16)
            .padding(.top, 13)
            .padding(.bottom, 10)

            ForEach(Array(backlog.enumerated()), id: \.element.id) { offset, item in
                let fullIndex = offset + 1
                Rectangle()
                    .fill(LaPlumaPalette.divider(colorScheme))
                    .frame(height: 0.75)
                    .padding(.leading, 16)

                HStack(spacing: 10) {
                    operatorAvatar(id: item.operatorId, name: item.displayName, size: 38, cornerRadius: 10)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 5) {
                            Text(item.displayName)
                                .font(.subheadline.weight(.semibold))
                                .lineLimit(1)
                            moduleTypeBadge(item.module, tint: .accentColor, iconHeight: 12.5)
                            if item.currentLevel == 0,
                               let stageCode = item.module.missions.compactMap(\.jumpStageCode).first(where: { !$0.isEmpty }) {
                                LaPlumaBadge(text: stageCode, tint: item.missionCompleted ? .green : .orange)
                                    .fixedSize()
                            }
                        }
                        HStack(spacing: 6) {
                            Text("\(Self.moduleLevelLabel(item.currentLevel)) → Lv.\(item.targetLevel)")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                            Text("·")
                                .font(.caption)
                                .foregroundStyle(.tertiary)
                            moduleRequirementChecks(for: item)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)

                    HStack(spacing: 2) {
                        Button {
                            Task { await pinModuleItem(index: fullIndex) }
                        } label: {
                            Image(systemName: "pin")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .frame(width: 24, height: 24)
                                .contentShape(.circle)
                        }
                        .buttonStyle(.plain)
                        .help("置顶优先刷取")

                        Button {
                            Task { await moveModuleItem(index: fullIndex, delta: -1) }
                        } label: {
                            Image(systemName: "chevron.up")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .frame(width: 24, height: 24)
                                .contentShape(.circle)
                        }
                        .buttonStyle(.plain)

                        Button {
                            Task { await moveModuleItem(index: fullIndex, delta: 1) }
                        } label: {
                            Image(systemName: "chevron.down")
                                .font(.caption)
                                .foregroundStyle(fullIndex == moduleQueue.count - 1 ? .quaternary : .secondary)
                                .frame(width: 24, height: 24)
                                .contentShape(.circle)
                        }
                        .buttonStyle(.plain)
                        .disabled(fullIndex == moduleQueue.count - 1)

                        Button {
                            Task { await removeModuleItem(item) }
                        } label: {
                            Image(systemName: "trash")
                                .font(.caption)
                                .foregroundStyle(.red.opacity(0.85))
                                .frame(width: 24, height: 24)
                                .contentShape(.circle)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
            }
        }
        .laPlumaCardSurface(colorScheme: colorScheme)
    }

    private var moduleEmptyStateCard: some View {
        LaPlumaCard(cornerRadius: 22, padding: 24) {
            VStack(spacing: 10) {
                Image(systemName: "puzzlepiece.extension")
                    .font(.system(size: 28, weight: .medium))
                    .foregroundStyle(.secondary)
                Text("模组队列为空")
                    .font(.headline)
                Text("选择干员 X/Y 模组与目标等级后，自动计算材料缺口并接入今日刷取关卡")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                #if os(iOS)
                Button("添加模组目标") {
                    showModuleCatalogSheet = true
                }
                .buttonStyle(.glassProminent)
                .controlSize(.small)
                .padding(.top, 4)
                #endif
            }
            .frame(maxWidth: .infinity)
        }
    }

    private var moduleAutomationSettingsCard: some View {
        VStack(spacing: 0) {
            HStack {
                Text("自动化设置")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Text("日常流程自动打解锁任务并刷材料")
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 16)
            .padding(.top, 13)
            .padding(.bottom, 10)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            moduleSettingToggleRow(
                title: "自动打解锁任务",
                subtitle: "日常流程自动导航到指定关卡并抄作业完成解锁任务",
                keyPath: \.autoRunMission
            )
            settingsDivider
            moduleSettingToggleRow(
                title: "自动切换",
                subtitle: "模组达到目标等级后自动移出并推进下一项",
                keyPath: \.autoSwitch
            )
            settingsDivider
            moduleSettingToggleRow(
                title: "完成通知",
                subtitle: "模组材料集齐或达到目标等级时通知",
                keyPath: \.notifyOnComplete
            )
        }
        .laPlumaCardSurface(colorScheme: colorScheme)
    }

    private func moduleSettingToggleRow(
        title: String,
        subtitle: String,
        keyPath: WritableKeyPath<TrainingAutomationSettings, Bool>
    ) -> some View {
        cleanSettingToggleRow(
            title: title,
            subtitle: subtitle,
            isOn: Binding(
                get: { moduleSettings[keyPath: keyPath] },
                set: { v in
                    var next = moduleSettings
                    next[keyPath: keyPath] = v
                    Task { await updateModuleAutomationSettings(next) }
                }
            )
        )
    }

    // MARK: - Module Data Loading & Mutations

    func applyModuleQueueResponse(_ res: ModuleQueueResponse) {
        moduleQueue = res.queue
        if let s = res.settings { moduleSettings = s }
        modulePlan = res.plan
        moduleSmartStagesSynced = res.smartStagesSynced
        moduleSmartStageCount = res.smartStageCount
    }

    func loadModuleQueue() async {
        if let res = try? await appState.client.fetchModuleQueue() {
            applyModuleQueueResponse(res)
        }
    }

    func loadModuleCatalog() async {
        moduleLoading = true
        moduleError = nil
        defer { moduleLoading = false }
        do {
            let resp = try await appState.client.fetchModuleOperators(status: moduleStatusFilter.rawValue)
            moduleOperators = resp.operators
            moduleHasData = resp.hasModuleData
            moduleHasSklandEquips = resp.hasSklandEquips
        } catch {
            moduleError = error.localizedDescription
        }
    }

    func refreshModuleStaticData() async {
        guard !moduleSyncingGameData else { return }
        moduleSyncingGameData = true
        defer { moduleSyncingGameData = false }
        do {
            try await appState.client.fetchTrainingMaterialsFromGameData()
            appState.showToast("模组静态表已同步")
            await loadModuleCatalog()
            await loadModuleQueue()
        } catch {
            appState.showToast("同步模组表失败：\(error.localizedDescription)", isError: true)
        }
    }

    func removeModuleItem(_ item: ModuleQueueItem) async {
        guard !pendingModuleIDs.contains(item.id) else { return }
        pendingModuleIDs.insert(item.id)
        defer { pendingModuleIDs.remove(item.id) }
        do {
            let updated = try await appState.client.removeModuleQueueItem(id: item.id)
            applyModuleQueueResponse(updated)
            appState.showToast("已移除「\(item.displayName) · \(item.module.typeLabel)模组」")
        } catch {
            appState.showToast("移除失败：\(error.localizedDescription)", isError: true)
        }
    }

    func moveModuleItem(index: Int, delta: Int) async {
        let target = index + delta
        guard target >= 0 && target < moduleQueue.count else { return }
        var ids = moduleQueue.map(\.id)
        let moved = ids.remove(at: index)
        ids.insert(moved, at: target)
        do {
            let updated = try await appState.client.reorderModuleQueue(ids: ids)
            applyModuleQueueResponse(updated)
        } catch {
            appState.showToast("调整顺序失败：\(error.localizedDescription)", isError: true)
        }
    }

    func pinModuleItem(index: Int) async {
        guard index > 0 && index < moduleQueue.count else { return }
        var ids = moduleQueue.map(\.id)
        let moved = ids.remove(at: index)
        ids.insert(moved, at: 0)
        do {
            let updated = try await appState.client.reorderModuleQueue(ids: ids)
            applyModuleQueueResponse(updated)
            appState.showToast("已置顶优先刷取")
        } catch {
            appState.showToast("置顶失败：\(error.localizedDescription)", isError: true)
        }
    }

    func updateModuleAutomationSettings(_ next: TrainingAutomationSettings) async {
        moduleSettings = next
        do {
            moduleSettings = try await appState.client.updateModuleSettings(next)
        } catch {
            appState.showToast("保存设置失败：\(error.localizedDescription)", isError: true)
            await loadModuleQueue()
        }
    }

    static func moduleLevelLabel(_ level: Int) -> String {
        switch level {
        case ...0: return "未解锁"
        case 1: return "Lv.1"
        case 2: return "Lv.2"
        default: return "Lv.3"
        }
    }
}
