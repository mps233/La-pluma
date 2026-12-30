import Charts
import LaPlumaCore
import SwiftUI

struct StatisticsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    private enum StatsTab: String, CaseIterable, Identifiable {
        case operbox = "干员识别"
        case depot = "仓库识别"
        case drops = "掉落记录"
        var id: String { rawValue }
        var icon: String {
            switch self {
            case .operbox: return PrtsGlyph.users.assetName
            case .depot: return PrtsGlyph.packageBox.assetName
            case .drops: return PrtsGlyph.statistics.assetName
            }
        }
    }

    private enum Period: Int, CaseIterable, Identifiable {
        case threeDays = 3, week = 7, twoWeeks = 14, month = 30
        var id: Int { rawValue }
        var label: String {
            switch self {
            case .threeDays: return "3 天"
            case .week: return "7 天"
            case .twoWeeks: return "14 天"
            case .month: return "30 天"
            }
        }
    }

    private enum OwnershipFilter: String, CaseIterable, Identifiable {
        case all = "全部"
        case owned = "已拥有"
        case unowned = "未拥有"
        var id: String { rawValue }
    }

    private enum OperSortMode: String, CaseIterable, Identifiable {
        case level = "等级"
        case rarity = "稀有度"
        case potential = "潜能"
        case mastery = "专精"
        var id: String { rawValue }
    }

    #if os(macOS)
    @State private var activeTab: StatsTab = .operbox
    #else
    @State private var activeTab: StatsTab = .drops
    #endif

    // Drops state
    @State private var period: Period = .week
    @State private var stats: DropStatisticsResponse?
    @State private var isLoadingDrops = false
    @State private var dropsError: String?
    @State private var selectedDailyDate: String?
    @State private var selectedDropItemName: String?

    // OperBox state
    @State private var operBox: OperBoxDataResponse?
    @State private var isLoadingOperBox = false
    @State private var operBoxError: String?
    @State private var operSearch = ""
    @State private var ownershipFilter: OwnershipFilter = .owned
    @State private var rarityFilter: Int? = nil
    @State private var professionFilter: String? = nil
    @State private var eliteFilter: Int? = nil
    @State private var operSort: OperSortMode = .level
    @State private var operSortAscending = false
    @State private var isRunningOperBoxRecog = false

    private let professions: [(id: String, label: String)] = [
        ("PIONEER", "先锋"),
        ("WARRIOR", "近卫"),
        ("TANK", "重装"),
        ("SNIPER", "狙击"),
        ("CASTER", "术师"),
        ("MEDIC", "医疗"),
        ("SUPPORT", "辅助"),
        ("SPECIAL", "特种"),
    ]

    // Depot state
    @State private var depot: DepotDataResponse?
    @State private var isLoadingDepot = false
    @State private var depotError: String?
    @State private var depotSearch = ""
    @State private var depotCategory = "ALL"
    @State private var hideEmptyDepot = true
    @State private var isRunningDepotRecog = false

    private let depotCategories: [(id: String, label: String)] = [
        ("ALL", "全部"),
        ("MATERIAL", "材料"),
        ("CARD_EXP", "经验书"),
        ("CONSUME", "消耗品"),
        ("NORMAL", "基础资源"),
        ("OTHER", "其他"),
    ]

    var body: some View {
        Group {
            #if os(macOS)
            macStatisticsWorkspace
            #else
            ScrollView {
                VStack(spacing: LaPlumaMetrics.sectionGap) {
                    LaPlumaSegmentedBar(
                        options: StatsTab.allCases,
                        selection: $activeTab,
                        label: { $0.rawValue },
                        icon: { $0.icon }
                    )

                    switch activeTab {
                    case .drops:
                        dropsTabContent
                    case .operbox:
                        operBoxTabContent
                    case .depot:
                        depotTabContent
                    }
                }
                .laPlumaDesktopReadable()
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .refreshable { await refreshActiveTab() }
            #endif
        }
        .background { LaPlumaBackdrop() }
        .navigationTitle("数据统计")
        .laPlumaInlineNavigationTitle()
        .task(id: activeTab) { await loadTabIfNeeded(activeTab) }
        .task(id: period) {
            if activeTab == .drops {
                await loadStats()
            }
        }
    }

    // MARK: - macOS Single-Screen DataStatistics Workspace (1:1 with Web DataStatistics.tsx & DropRecords.tsx)

    #if os(macOS)
    private var macStatisticsWorkspace: some View {
        let g = LaPlumaMetrics.sectionGap
        return VStack(alignment: .leading, spacing: g) {
            HStack(spacing: 12) {
                LaPlumaSegmentedBar(
                    options: StatsTab.allCases,
                    selection: $activeTab,
                    label: { $0.rawValue },
                    icon: { $0.icon }
                )

                Spacer()

                if activeTab == .drops {
                    LaPlumaSegmentedBar(options: Period.allCases, selection: $period, label: { $0.label })
                    Button {
                        Task { await loadStats() }
                    } label: {
                        Label("刷新", systemImage: "arrow.clockwise")
                            .font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.glass)
                    .disabled(isLoadingDrops)
                }
            }

            switch activeTab {
            case .operbox:
                macOperBoxPanel
            case .depot:
                macDepotPanel
            case .drops:
                macDropsWorkspace
            }
        }
        .padding(g)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func statisticsSummaryBand(
        primaryLabel: String,
        primaryValue: String,
        primarySub: String? = nil,
        progress: Double? = nil,
        tint: Color,
        secondaryMetrics: [(String, String)],
        meta: String?
    ) -> some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(primaryLabel)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    if let primarySub {
                        Text(primarySub)
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                    }
                }
                Text(primaryValue)
                    .font(.system(size: 24, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(tint)
                if let progress {
                    ProgressView(value: min(1, max(0, progress)))
                        .tint(tint)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(width: 1)

            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 14) {
                    ForEach(secondaryMetrics, id: \.0) { label, val in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(label)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            Text(val)
                                .font(.subheadline.bold())
                                .monospacedDigit()
                        }
                    }
                    Spacer(minLength: 0)
                }
                if let meta, !meta.isEmpty {
                    Text(meta)
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.55), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private var macOperBoxPanel: some View {
        let list = filteredOperators
        let ownedCount = operBox?.operCount ?? 0
        let totalCount = max(1, operBox?.totalOperCount ?? 1)
        let pct = Double(ownedCount) / Double(totalCount)
        let meta = [operBox?.source.map { "来源：\($0)" }, operBox?.timestamp.map { "更新于 \($0)" }].compactMap { $0 }.joined(separator: " · ")

        return LaPlumaSectionCard(
            icon: PrtsGlyph.users.assetName,
            title: "干员识别",
            subtitle: "查看全部干员练度、精英化与潜能数据",
            tint: .accentColor
        ) {
            HStack(spacing: 8) {
                Button {
                    if appState.snapshot.skland.configured {
                        Task {
                            await appState.syncSkland()
                            await loadOperBox()
                        }
                    } else {
                        appState.showSklandBindSheet = true
                    }
                } label: {
                    Text(appState.isSyncingSkland ? "同步中…" : "同步森空岛")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.glass)
                .disabled(appState.isSyncingSkland)

                Button {
                    Task { await runOperBoxRecognition() }
                } label: {
                    HStack(spacing: 4) {
                        if isRunningOperBoxRecog { ProgressView().controlSize(.mini) }
                        Text(isRunningOperBoxRecog ? "识别中…" : "干员识别")
                            .font(.caption.weight(.semibold))
                    }
                }
                .buttonStyle(.glassProminent)
                .disabled(isRunningOperBoxRecog)
            }
        } bodyContent: {
            VStack(spacing: 12) {
                if let operBox {
                    statisticsSummaryBand(
                        primaryLabel: "收集率",
                        primaryValue: "\(Int((pct * 100).rounded()))%",
                        primarySub: "\(operBox.operCount) / \(operBox.totalOperCount)",
                        progress: pct,
                        tint: .accentColor,
                        secondaryMetrics: [
                            ("已拥有", "\(operBox.operCount)"),
                            ("全干员", "\(operBox.totalOperCount)"),
                            ("当前筛选", "\(list.count)"),
                        ],
                        meta: meta
                    )
                }

                // Single-row compact desktop filter/sort bar (matching Web ark-sortbar-row)
                HStack(spacing: 8) {
                    HStack(spacing: 6) {
                        Image(systemName: "magnifyingglass").font(.caption).foregroundStyle(.secondary)
                        TextField("搜索干员…", text: $operSearch)
                            .textFieldStyle(.plain)
                            .font(.caption)
                            .frame(minWidth: 110, maxWidth: 170)
                        if !operSearch.isEmpty {
                            Button("清除", systemImage: "xmark.circle.fill") { operSearch = "" }
                                .labelStyle(.iconOnly)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 9)
                    .frame(height: 28)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))

                    Picker("状态", selection: $ownershipFilter) {
                        ForEach(OwnershipFilter.allCases) { opt in Text(opt.rawValue).tag(opt) }
                    }
                    .labelsHidden()
                    .frame(width: 90)

                    Picker("职业", selection: $professionFilter) {
                        Text("全部职业").tag(Optional<String>.none)
                        ForEach(professions, id: \.id) { p in Text(p.label).tag(Optional<String>.some(p.id)) }
                    }
                    .labelsHidden()
                    .frame(width: 96)

                    Picker("星级", selection: $rarityFilter) {
                        Text("全部星级").tag(Optional<Int>.none)
                        ForEach([6, 5, 4, 3, 2, 1], id: \.self) { s in Text("\(s)★").tag(Optional<Int>.some(s)) }
                    }
                    .labelsHidden()
                    .frame(width: 92)

                    Picker("精英", selection: $eliteFilter) {
                        Text("全部精英").tag(Optional<Int>.none)
                        Text("精 2").tag(Optional<Int>.some(2))
                        Text("精 1").tag(Optional<Int>.some(1))
                        Text("精 0").tag(Optional<Int>.some(0))
                    }
                    .labelsHidden()
                    .frame(width: 92)

                    Spacer(minLength: 4)

                    Picker("排序", selection: $operSort) {
                        ForEach(OperSortMode.allCases) { s in Text("按\(s.rawValue)").tag(s) }
                    }
                    .labelsHidden()
                    .frame(width: 96)

                    Button {
                        operSortAscending.toggle()
                    } label: {
                        Image(systemName: operSortAscending ? "arrow.up" : "arrow.down")
                            .font(.caption.bold())
                            .frame(width: 26, height: 26)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .help(operSortAscending ? "升序" : "降序")

                    if !operSearch.isEmpty || professionFilter != nil || rarityFilter != nil || eliteFilter != nil || ownershipFilter != .owned {
                        Button("重置") {
                            operSearch = ""
                            professionFilter = nil
                            rarityFilter = nil
                            eliteFilter = nil
                            ownershipFilter = .owned
                        }
                        .font(.caption.weight(.semibold))
                        .buttonStyle(.glass)
                    }
                }

                ScrollView {
                    if isLoadingOperBox && operBox == nil {
                        ProgressView("加载干员练度…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else if let operBoxError, operBox == nil {
                        errorCard(title: "暂无干员识别数据", message: operBoxError) { Task { await loadOperBox() } }
                    } else if list.isEmpty {
                        Text("没有匹配条件的干员")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 102), spacing: 10)], spacing: 10) {
                            ForEach(list) { op in
                                operatorGridCard(op)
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

    private var dynamicDepotCategories: [(id: String, label: String, count: Int)] {
        let items = depot?.items ?? []
        let filtered = hideEmptyDepot ? items.filter { $0.count > 0 } : items
        var counts: [String: Int] = [:]
        for it in filtered {
            let key = it.classifyType.isEmpty ? "OTHER" : it.classifyType
            counts[key, default: 0] += 1
        }
        var out: [(String, String, Int)] = [("ALL", "全部", filtered.count)]
        let labelMap: [String: String] = [
            "MATERIAL": "养成材料",
            "CARD_EXP": "作战记录",
            "CONSUME": "消耗品",
            "NORMAL": "基础资源",
            "CHIP": "芯片",
            "SKILL": "技巧概要",
            "MEMENTO": "纪念品",
            "ACTIVITY_ITEM": "活动道具",
            "VOUCHER_PICK": "自选凭证",
            "TKT_RECRUIT": "招募凭证",
            "OTHER": "其他",
        ]
        for (k, c) in counts.sorted(by: { $0.value > $1.value }) {
            out.append((k, labelMap[k] ?? k, c))
        }
        return out
    }

    private var macDepotPanel: some View {
        let list = filteredDepotItems
        let totalQty = list.reduce(0) { $0 + $1.count }
        let meta = [depot?.source.map { "来源：\($0)" }, depot?.timestamp.map { "更新于 \($0)" }].compactMap { $0 }.joined(separator: " · ")

        return LaPlumaSectionCard(
            icon: PrtsGlyph.packageBox.assetName,
            title: "仓库识别",
            subtitle: "查看仓库全部养成材料与消耗品库存",
            tint: .blue
        ) {
            HStack(spacing: 8) {
                Button {
                    if appState.snapshot.skland.configured {
                        Task {
                            await appState.syncSkland()
                            await loadDepot()
                        }
                    } else {
                        appState.showSklandBindSheet = true
                    }
                } label: {
                    Text(appState.isSyncingSkland ? "同步中…" : "同步森空岛")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.glass)
                .disabled(appState.isSyncingSkland)

                Button {
                    Task { await runDepotRecognition() }
                } label: {
                    HStack(spacing: 4) {
                        if isRunningDepotRecog { ProgressView().controlSize(.mini) }
                        Text(isRunningDepotRecog ? "识别中…" : "仓库识别")
                            .font(.caption.weight(.semibold))
                    }
                }
                .buttonStyle(.glassProminent)
                .disabled(isRunningDepotRecog)
            }
        } bodyContent: {
            VStack(spacing: 10) {
                if depot?.complete == false {
                    HStack(spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                        Text("当前仓库数据标记为不完整扫描，建议重新执行一次完整仓库识别。")
                            .font(.caption)
                            .foregroundStyle(.orange)
                        Spacer()
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                if let depot {
                    statisticsSummaryBand(
                        primaryLabel: "当前筛选库存总量",
                        primaryValue: "\(totalQty.formatted())",
                        tint: .blue,
                        secondaryMetrics: [
                            ("记录物品", "\(depot.itemCount) 种"),
                            ("当前显示", "\(list.count) 种"),
                        ],
                        meta: meta
                    )
                }

                HStack(spacing: 8) {
                    HStack(spacing: 6) {
                        Image(systemName: "magnifyingglass").font(.caption).foregroundStyle(.secondary)
                        TextField("搜索材料名称或 ID…", text: $depotSearch)
                            .textFieldStyle(.plain)
                            .font(.caption)
                            .frame(minWidth: 130, maxWidth: 200)
                        if !depotSearch.isEmpty {
                            Button("清除", systemImage: "xmark.circle.fill") { depotSearch = "" }
                                .labelStyle(.iconOnly)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 9)
                    .frame(height: 28)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))

                    ScrollView(.horizontal) {
                        HStack(spacing: 6) {
                            ForEach(dynamicDepotCategories, id: \.id) { cat in
                                filterChip(title: "\(cat.label) \(cat.count)", active: depotCategory == cat.id) {
                                    depotCategory = cat.id
                                }
                            }
                        }
                    }
                    .scrollIndicators(.never)

                    Toggle("仅看有库存", isOn: $hideEmptyDepot)
                        .font(.caption)
                        .fixedSize()
                }

                ScrollView {
                    if isLoadingDepot && depot == nil {
                        ProgressView("加载仓库库存…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else if let depotError, depot == nil {
                        errorCard(title: "暂无仓库识别数据", message: depotError) { Task { await loadDepot() } }
                    } else if list.isEmpty {
                        Text("没有匹配条件的材料")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 76), spacing: 10)], spacing: 12) {
                            ForEach(list) { item in
                                VStack(spacing: 5) {
                                    ZStack(alignment: .bottomTrailing) {
                                        if let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: item.resolvedIconID) {
                                            AsyncImage(url: url) { phase in
                                                if let img = phase.image { img.resizable().scaledToFit() }
                                                else { RoundedRectangle(cornerRadius: 10).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                            }
                                            .frame(width: 48, height: 48)
                                        } else {
                                            RoundedRectangle(cornerRadius: 10)
                                                .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                                                .frame(width: 48, height: 48)
                                        }
                                        Text(formatCompactCount(item.count))
                                            .font(.system(size: 10, weight: .bold, design: .rounded))
                                            .monospacedDigit()
                                            .foregroundStyle(.white)
                                            .padding(.horizontal, 5)
                                            .padding(.vertical, 1)
                                            .background(.black.opacity(0.78), in: Capsule())
                                            .offset(x: 3, y: 2)
                                    }
                                    Text(item.name)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                .opacity(item.count > 0 ? 1 : 0.45)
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

    @ViewBuilder
    private var macDropsWorkspace: some View {
        let g = LaPlumaMetrics.sectionGap
        if isLoadingDrops && stats == nil {
            ProgressView("统计掉落数据…")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let dropsError, stats == nil {
            errorCard(title: "加载掉落统计失败", message: dropsError) { Task { await loadStats() } }
        } else if let stats {
            VStack(spacing: g) {
                // Top Pinned Summary + Compact 15-col Heatmap Calendar Card
                macDropsTopSummaryCard(stats)

                // Bottom 2-Column Equal-Height Split: Left (Top-10 Bar Chart + Items Grid) | Right (Stage Breakdown w/ Per-Stage Drops)
                GeometryReader { geo in
                    let leftW = floor((geo.size.width - g) * 0.58)
                    let rightW = geo.size.width - g - leftW
                    HStack(alignment: .top, spacing: g) {
                        macDropsItemsPanel(stats.items, stages: stats.stages)
                            .frame(width: leftW, height: geo.size.height)
                        macDropsStagesPanel(stats.stages)
                            .frame(width: rightW, height: geo.size.height)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            LaPlumaCard {
                VStack(spacing: 8) {
                    LaPlumaGlyphView(.statistics, size: 30).foregroundStyle(.secondary)
                    Text("暂无掉落统计").font(.headline)
                    Text("完成作战后将自动记录理智消耗与材料掉落")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private func macDropsTopSummaryCard(_ stats: DropStatisticsResponse) -> some View {
        let total = stats.total
        let avg = total.battles > 0 ? String(format: "%.1f", Double(total.sanity) / Double(total.battles)) : "0"
        let trend = stats.dailyTrend ?? []
        let maxSanity = trend.map(\.sanity).max() ?? 0
        let resolvedDate = selectedDailyDate.flatMap { d in trend.contains(where: { $0.date == d }) ? d : nil }
            ?? trend.last(where: { $0.battles > 0 || $0.sanity > 0 })?.date
            ?? trend.last?.date
        let activeDay = resolvedDate.flatMap { d in trend.first(where: { $0.date == d }) }

        return LaPlumaCard(cornerRadius: LaPlumaMetrics.cardCornerRadius, padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                statisticsSummaryBand(
                    primaryLabel: "总理智消耗",
                    primaryValue: "\(total.sanity)",
                    primarySub: "场均 \(avg) 理智",
                    tint: .accentColor,
                    secondaryMetrics: [
                        ("作战次数", "\(total.battles)"),
                        ("理智药", "\(total.medicine)"),
                        ("源石", "\(total.stone)"),
                    ],
                    meta: "统计周期：近 \(period.rawValue) 天"
                )

                if !trend.isEmpty {
                    let colCount = min(max(trend.count, 7), 15)
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 5), count: colCount), spacing: 5) {
                        ForEach(trend) { day in
                            let isSelected = day.date == resolvedDate
                            let shortDate = day.date.count >= 10 ? String(day.date.suffix(5)) : day.date
                            let intensity: Double = {
                                guard maxSanity > 0, day.sanity > 0 else { return 0 }
                                return max(0.18, min(1.0, Double(day.sanity) / Double(maxSanity)))
                            }()
                            Button {
                                selectedDailyDate = day.date
                            } label: {
                                VStack(spacing: 1) {
                                    Text(shortDate)
                                        .font(.system(size: 8.5, weight: .medium).monospacedDigit())
                                        .foregroundStyle(intensity >= 0.55 ? .white.opacity(0.88) : .secondary)
                                    Text(day.sanity > 0 ? "\(day.sanity)" : "—")
                                        .font(.system(size: 10, weight: .bold).monospacedDigit())
                                        .foregroundStyle(intensity >= 0.55 ? .white : (day.sanity > 0 ? .primary : .secondary.opacity(0.5)))
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 5)
                                .background(
                                    intensity > 0 ? Color.accentColor.opacity(intensity) : LaPlumaPalette.cardMutedFill(colorScheme),
                                    in: RoundedRectangle(cornerRadius: 7, style: .continuous)
                                )
                                .overlay {
                                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                                        .strokeBorder(isSelected ? Color.white.opacity(0.9) : .clear, lineWidth: 1.5)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    if let day = activeDay {
                        HStack(spacing: 8) {
                            Text("\(day.date) 日报")
                                .font(.caption.bold())
                            Text("\(day.battles) 次 · \(day.sanity) 理智")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(Color.accentColor)
                            if !day.items.isEmpty {
                                ScrollView(.horizontal) {
                                    HStack(spacing: 5) {
                                        ForEach(day.items.sorted { $0.value > $1.value }.prefix(8), id: \.key) { name, cnt in
                                            Text("\(name) ×\(cnt)")
                                                .font(.caption2.monospacedDigit())
                                                .foregroundStyle(.secondary)
                                                .padding(.horizontal, 7)
                                                .padding(.vertical, 2)
                                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                        }
                                    }
                                }
                                .scrollIndicators(.never)
                            }
                        }
                    }
                }
            }
        }
    }

    private func macDropsItemsPanel(_ items: [String: DropStatItemEntry], stages: [String: DropStatStageEntry]) -> some View {
        let sorted = items.sorted { $0.value.count > $1.value.count }
        let currencyNames: Set<String> = ["龙门币", "合成玉"]
        let nonCurrency = sorted.filter { !currencyNames.contains($0.key) }
        let topTen = Array((nonCurrency.isEmpty ? sorted : nonCurrency).prefix(10))
        let maxCount = max(1, topTen.map(\.value.count).max() ?? 1)

        return LaPlumaSectionCard(
            icon: PrtsGlyph.packageOpen.assetName,
            title: "材料掉落统计",
            subtitle: selectedDropItemName.map { "已筛选「\($0)」" } ?? "Top 10 材料掉落排行与明细",
            tint: .purple
        ) {
            if selectedDropItemName != nil {
                Button("清除筛选") { selectedDropItemName = nil }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.glass)
            }
        } bodyContent: {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if !topTen.isEmpty {
                        VStack(spacing: 6) {
                            ForEach(topTen, id: \.key) { name, entry in
                                let active = selectedDropItemName == name
                                let ratio = min(1.0, max(0.06, Double(entry.count) / Double(maxCount)))
                                Button {
                                    selectedDropItemName = active ? nil : name
                                } label: {
                                    HStack(spacing: 8) {
                                        Text(name)
                                            .font(.caption.weight(active ? .bold : .medium))
                                            .foregroundStyle(active ? Color.accentColor : .primary)
                                            .lineLimit(1)
                                            .frame(width: 96, alignment: .trailing)

                                        GeometryReader { geo in
                                            ZStack(alignment: .leading) {
                                                Capsule()
                                                    .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                                                Capsule()
                                                    .fill(active ? Color.orange.gradient : Color.accentColor.gradient)
                                                    .frame(width: max(8, geo.size.width * ratio))
                                            }
                                        }
                                        .frame(height: 10)

                                        Text("×\(entry.count)")
                                            .font(.caption.bold().monospacedDigit())
                                            .foregroundStyle(active ? Color.accentColor : .secondary)
                                            .frame(width: 48, alignment: .leading)
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(10)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.45), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                        ForEach(Array(sorted.prefix(20)), id: \.key) { name, entry in
                            let active = selectedDropItemName == name
                            Button {
                                selectedDropItemName = active ? nil : name
                            } label: {
                                HStack(spacing: 7) {
                                    if let iconId = entry.iconId,
                                       let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconId) {
                                        AsyncImage(url: url) { phase in
                                            if let img = phase.image { img.resizable().scaledToFit() }
                                            else { RoundedRectangle(cornerRadius: 6).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                        }
                                        .frame(width: 24, height: 24)
                                    }
                                    Text(name)
                                        .font(.caption.weight(active ? .bold : .medium))
                                        .lineLimit(1)
                                    Spacer(minLength: 2)
                                    Text("×\(entry.count)")
                                        .font(.caption.bold().monospacedDigit())
                                        .foregroundStyle(active ? Color.accentColor : .secondary)
                                }
                                .padding(.horizontal, 8)
                                .padding(.vertical, 6)
                                .background(
                                    active ? Color.accentColor.opacity(0.16) : LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6),
                                    in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                                )
                                .overlay {
                                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                                        .strokeBorder(active ? Color.accentColor : .clear, lineWidth: 1)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func macDropsStagesPanel(_ stages: [String: DropStatStageEntry]) -> some View {
        let activeName = selectedDropItemName
        let filtered = stages.filter { _, info in
            guard let activeName else { return true }
            return (info.items?[activeName] ?? 0) > 0
        }
        let sorted = filtered.sorted { $0.value.battles > $1.value.battles }

        return LaPlumaSectionCard(
            icon: PrtsGlyph.target.assetName,
            title: "关卡统计",
            subtitle: activeName.map { "包含「\($0)」的关卡（\(sorted.count)）" } ?? "共 \(sorted.count) 个关卡与产出明细",
            tint: .orange
        ) {
            EmptyView()
        } bodyContent: {
            ScrollView {
                if sorted.isEmpty {
                    Text("暂无匹配关卡记录")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 32)
                } else {
                    VStack(spacing: 8) {
                        ForEach(sorted, id: \.key) { stage, info in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(stage)
                                        .font(.subheadline.bold())
                                        .foregroundStyle(Color.accentColor)
                                    Spacer()
                                    Text("\(info.battles) 次 · \(info.sanity) 理智")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                                if let itemMap = info.items, !itemMap.isEmpty {
                                    FlowWrapLayout() {
                                        ForEach(itemMap.sorted { $0.value > $1.value }.prefix(10), id: \.key) { itemName, cnt in
                                            let highlight = itemName == activeName
                                            Text("\(itemName) ×\(cnt)")
                                                .font(.caption2.monospacedDigit().weight(highlight ? .bold : .regular))
                                                .foregroundStyle(highlight ? Color.accentColor : .secondary)
                                                .padding(.horizontal, 7)
                                                .padding(.vertical, 2)
                                                .background(
                                                    highlight ? Color.accentColor.opacity(0.16) : LaPlumaPalette.cardFill(colorScheme),
                                                    in: Capsule()
                                                )
                                        }
                                    }
                                }
                            }
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                        }
                    }
                }
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }
    #endif

    // MARK: - 1. Drops Tab

    @ViewBuilder
    private var dropsTabContent: some View {
        LaPlumaSegmentedBar(options: Period.allCases, selection: $period, label: { $0.label })

        if isLoadingDrops && stats == nil {
            LaPlumaCard {
                ProgressView("统计掉落数据…")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 28)
            }
        } else if let dropsError, stats == nil {
            errorCard(title: "加载掉落统计失败", message: dropsError) {
                Task { await loadStats() }
            }
        } else if let stats {
            kpiGrid(stats.total)

            if let trend = stats.dailyTrend, !trend.isEmpty {
                dailyReportCalendarCard(trend)
                trendChartCard(trend)
            }

            topItemsCard(stats.items, stages: stats.stages)

            stageBreakdownCard(stats.stages)
        } else {
            LaPlumaCard {
                VStack(spacing: 8) {
                    LaPlumaGlyphView(.statistics, size: 30).foregroundStyle(.secondary)
                    Text("暂无掉落统计").font(.headline)
                    Text("完成作战后将自动记录理智消耗与材料掉落")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 28)
            }
        }
    }

    // MARK: - 2. OperBox Tab

    private var filteredOperators: [OperBoxOperatorItem] {
        guard let list = operBox?.operators else { return [] }
        let q = operSearch.trimmingCharacters(in: .whitespacesAndNewlines)
        let filtered = list.filter { op in
            switch ownershipFilter {
            case .all: break
            case .owned: if !op.own { return false }
            case .unowned: if op.own { return false }
            }
            if let rarityFilter, op.rarity != rarityFilter { return false }
            if let professionFilter, op.profession?.uppercased() != professionFilter { return false }
            if let eliteFilter, (op.elite ?? 0) != eliteFilter { return false }
            if !q.isEmpty, !op.name.localizedStandardContains(q), !op.id.localizedStandardContains(q) {
                return false
            }
            return true
        }
        return filtered.sorted { a, b in
            if a.own != b.own { return a.own }
            let asc = operSortAscending
            let res: Bool
            switch operSort {
            case .level:
                let ea = a.elite ?? -1, eb = b.elite ?? -1
                if ea != eb { res = ea > eb }
                else if (a.level ?? -1) != (b.level ?? -1) { res = (a.level ?? -1) > (b.level ?? -1) }
                else if a.rarity != b.rarity { res = a.rarity > b.rarity }
                else { return a.name < b.name }
            case .rarity:
                if a.rarity != b.rarity { res = a.rarity > b.rarity }
                else if (a.elite ?? -1) != (b.elite ?? -1) { res = (a.elite ?? -1) > (b.elite ?? -1) }
                else { res = (a.level ?? 0) > (b.level ?? 0) }
            case .potential:
                let pa = a.potential ?? 0, pb = b.potential ?? 0
                if pa != pb { res = pa > pb }
                else { res = a.rarity > b.rarity }
            case .mastery:
                if a.maxMastery != b.maxMastery { res = a.maxMastery > b.maxMastery }
                else { res = a.rarity > b.rarity }
            }
            return asc ? !res : res
        }
    }

    @ViewBuilder
    private var operBoxTabContent: some View {
        LaPlumaSectionCard(
            icon: PrtsGlyph.users.assetName,
            title: "干员练度库",
            subtitle: operBox.map { "已拥有 \($0.operCount) / \($0.totalOperCount) 名干员" } ?? "尚未同步干员数据",
            tint: .accentColor
        ) {
            HStack(spacing: 6) {
                if appState.snapshot.skland.configured {
                    Button {
                        Task {
                            await appState.syncSkland()
                            await loadOperBox()
                        }
                    } label: {
                        Text("森空岛同步")
                            .font(.system(size: 11, weight: .semibold))
                            .padding(.horizontal, 9)
                            .padding(.vertical, 5)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(appState.isSyncingSkland)
                }
                Button {
                    Task { await runOperBoxRecognition() }
                } label: {
                    HStack(spacing: 4) {
                        if isRunningOperBoxRecog { ProgressView().scaleEffect(0.65) }
                        Text(isRunningOperBoxRecog ? "识别中" : "识别干员")
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)
                    .background(Color.accentColor.opacity(0.16), in: Capsule())
                    .foregroundStyle(Color.accentColor)
                }
                .buttonStyle(.plain)
                .disabled(isRunningOperBoxRecog)
            }
        } bodyContent: {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    TextField("搜索干员名称…", text: $operSearch)
                        .font(.subheadline)
                        .laPlumaAutocapitalization(.never)
                        .autocorrectionDisabled()
                    if !operSearch.isEmpty {
                        Button("清除搜索", systemImage: "xmark.circle.fill") { operSearch = "" }
                            .labelStyle(.iconOnly)
                            .foregroundStyle(.secondary)
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))

                HStack(spacing: 8) {
                    Picker("拥有状态", selection: $ownershipFilter) {
                        ForEach(OwnershipFilter.allCases) { opt in
                            Text(opt.rawValue).tag(opt)
                        }
                    }
                    .pickerStyle(.segmented)

                    Menu {
                        ForEach(OperSortMode.allCases) { s in
                            Button {
                                operSort = s
                            } label: {
                                HStack {
                                    Text("按\(s.rawValue)排序")
                                    if operSort == s { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    } label: {
                        Label(operSort.rawValue, systemImage: "arrow.up.arrow.down")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                    }
                }

                ScrollView(.horizontal) {
                    HStack(spacing: 6) {
                        filterChip(title: "全部星级", active: rarityFilter == nil) { rarityFilter = nil }
                        ForEach([6, 5, 4, 3, 2, 1], id: \.self) { star in
                            filterChip(title: "\(star)★", active: rarityFilter == star) { rarityFilter = star }
                        }
                    }
                }
                .scrollIndicators(.never)
            }
        }

        if isLoadingOperBox && operBox == nil {
            LaPlumaCard {
                ProgressView("加载干员练度…")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 28)
            }
        } else if let operBoxError, operBox == nil {
            errorCard(title: "暂无干员识别数据", message: operBoxError) {
                Task { await loadOperBox() }
            }
        } else {
            let list = filteredOperators
            if list.isEmpty {
                LaPlumaCard {
                    Text("没有匹配条件的干员")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 20)
                }
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 98), spacing: 10)], spacing: 10) {
                    ForEach(Array(list.prefix(240))) { op in
                        operatorGridCard(op)
                    }
                }
            }
        }
    }

    private func operatorGridCard(_ op: OperBoxOperatorItem) -> some View {
        VStack(spacing: 6) {
            ZStack(alignment: .topTrailing) {
                if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: op.id) {
                    AsyncImage(url: url) { phase in
                        if let img = phase.image { img.resizable().scaledToFill() }
                        else { RoundedRectangle(cornerRadius: 12).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                    }
                    .frame(height: 80)
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                } else {
                    RoundedRectangle(cornerRadius: 12)
                        .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                        .frame(height: 80)
                }

                if op.rarity > 0 {
                    Text("\(min(op.rarity, 6))★")
                        .font(.system(size: 9.5, weight: .bold, design: .rounded))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(.black.opacity(0.68), in: Capsule())
                        .padding(4)
                }
            }

            Text(op.name)
                .font(.system(size: 12.5, weight: .bold))
                .lineLimit(1)

            if op.own {
                HStack(spacing: 4) {
                    if let elite = op.elite {
                        Text("精\(elite)")
                            .font(.system(size: 9.5, weight: .semibold))
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                    }
                    if let lv = op.level {
                        Text("Lv.\(lv)")
                            .font(.system(size: 9.5, weight: .semibold))
                            .monospacedDigit()
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                    }
                }
                HStack(spacing: 4) {
                    if op.maxMastery > 0 {
                        Text("专\(op.maxMastery)")
                            .font(.system(size: 9.5, weight: .bold))
                            .foregroundStyle(Color.accentColor)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(Color.accentColor.opacity(0.14), in: Capsule())
                    }
                    if op.maxEquipLevel > 0 {
                        Text("模\(op.maxEquipLevel)")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(.orange)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(Color.orange.opacity(0.14), in: Capsule())
                    }
                    if op.maxMastery == 0 && op.maxEquipLevel == 0, let pot = op.potential {
                        Text("潜能 \(pot)")
                            .font(.system(size: 9.5))
                            .foregroundStyle(.secondary)
                    }
                }
            } else {
                Text("未拥有")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(8)
        .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 15, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
        .opacity(op.own ? 1 : 0.62)
    }

    // MARK: - 3. Depot Tab

    private var filteredDepotItems: [DepotItemEntry] {
        guard let list = depot?.items else { return [] }
        let q = depotSearch.trimmingCharacters(in: .whitespacesAndNewlines)
        let knownCats = Set(["MATERIAL", "CARD_EXP", "CONSUME", "NORMAL"])
        return list.filter { item in
            if hideEmptyDepot && item.count <= 0 { return false }
            if depotCategory == "OTHER" {
                if knownCats.contains(item.classifyType) { return false }
            } else if depotCategory != "ALL" && item.classifyType != depotCategory {
                return false
            }
            if !q.isEmpty, !item.name.localizedStandardContains(q), !item.id.localizedStandardContains(q) {
                return false
            }
            return true
        }
        .sorted { a, b in
            if a.sortId != b.sortId { return a.sortId < b.sortId }
            return a.count > b.count
        }
    }

    @ViewBuilder
    private var depotTabContent: some View {
        LaPlumaSectionCard(
            icon: PrtsGlyph.packageBox.assetName,
            title: "仓库材料库存",
            subtitle: depot.map { "共记录 \($0.itemCount) 种物品" } ?? "尚未同步仓库数据",
            tint: .blue
        ) {
            Button {
                Task { await runDepotRecognition() }
            } label: {
                HStack(spacing: 4) {
                    if isRunningDepotRecog { ProgressView().scaleEffect(0.65) }
                    Text(isRunningDepotRecog ? "识别中" : "识别仓库")
                        .font(.system(size: 11, weight: .semibold))
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Color.blue.opacity(0.16), in: Capsule())
                .foregroundStyle(.blue)
            }
            .buttonStyle(.plain)
            .disabled(isRunningDepotRecog)
        } bodyContent: {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    TextField("搜索材料名称或 ID…", text: $depotSearch)
                        .font(.subheadline)
                        .laPlumaAutocapitalization(.never)
                        .autocorrectionDisabled()
                    if !depotSearch.isEmpty {
                        Button("清除搜索", systemImage: "xmark.circle.fill") { depotSearch = "" }
                            .labelStyle(.iconOnly)
                            .foregroundStyle(.secondary)
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))

                ScrollView(.horizontal) {
                    HStack(spacing: 6) {
                        ForEach(depotCategories, id: \.id) { cat in
                            filterChip(title: cat.label, active: depotCategory == cat.id) {
                                depotCategory = cat.id
                            }
                        }
                    }
                }
                .scrollIndicators(.never)

                Toggle("仅显示有库存物品", isOn: $hideEmptyDepot)
                    .font(.caption)
                    .tint(Color.accentColor)
            }
        }

        if isLoadingDepot && depot == nil {
            LaPlumaCard {
                ProgressView("加载仓库库存…")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 28)
            }
        } else if let depotError, depot == nil {
            errorCard(title: "暂无仓库识别数据", message: depotError) {
                Task { await loadDepot() }
            }
        } else {
            let list = filteredDepotItems
            if list.isEmpty {
                LaPlumaCard {
                    Text("没有匹配条件的材料")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 20)
                }
            } else {
                LaPlumaCard(cornerRadius: 18, padding: 14) {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 70), spacing: 10)], spacing: 12) {
                        ForEach(Array(list.prefix(240))) { item in
                            VStack(spacing: 5) {
                                ZStack(alignment: .bottomTrailing) {
                                    if let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: item.resolvedIconID) {
                                        AsyncImage(url: url) { phase in
                                            if let img = phase.image { img.resizable().scaledToFit() }
                                            else { RoundedRectangle(cornerRadius: 10).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                        }
                                        .frame(width: 48, height: 48)
                                    } else {
                                        RoundedRectangle(cornerRadius: 10)
                                            .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                                            .frame(width: 48, height: 48)
                                    }
                                    Text(formatCompactCount(item.count))
                                        .font(.system(size: 10, weight: .bold, design: .rounded))
                                        .monospacedDigit()
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 5)
                                        .padding(.vertical, 1)
                                        .background(.black.opacity(0.78), in: Capsule())
                                        .offset(x: 3, y: 2)
                                }
                                Text(item.name)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            .opacity(item.count > 0 ? 1 : 0.45)
                        }
                    }
                }
            }
        }
    }

    // MARK: - Shared Drop Cards & Helpers

    private func filterChip(title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11.5, weight: .semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                .foregroundStyle(active ? .white : .secondary)
        }
        .buttonStyle(.plain)
    }

    private func errorCard(title: String, message: String, onRetry: @escaping () -> Void) -> some View {
        LaPlumaCard {
            VStack(spacing: 10) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 26))
                    .foregroundStyle(.orange)
                Text(title).font(.headline)
                Text(message)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                Button("重试", action: onRetry)
                    .buttonStyle(.glassProminent)
                    .controlSize(.small)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 24)
        }
    }

    private func formatCompactCount(_ n: Int) -> String {
        if n >= 100_000 { return "\((Double(n) / 10_000.0).formatted(.number.precision(.fractionLength(1))))W" }
        if n >= 10_000 { return "\((Double(n) / 10_000.0).formatted(.number.precision(.fractionLength(2))))W" }
        return "×\(n)"
    }

    private func kpiGrid(_ total: DropStatTotal) -> some View {
        #if os(macOS)
        let colCount = 4
        #else
        let colCount = horizontalSizeClass == .regular ? 4 : 2
        #endif
        let columns = Array(repeating: GridItem(.flexible(), spacing: LaPlumaMetrics.sectionGap), count: colCount)
        return LazyVGrid(columns: columns, spacing: LaPlumaMetrics.sectionGap) {
            kpiTile(title: "总作战次数", value: "\(total.battles)", icon: PrtsGlyph.combat.assetName, tint: .accentColor)
            kpiTile(title: "消耗理智", value: "\(total.sanity)", icon: PrtsGlyph.sanity.assetName, tint: .blue)
            kpiTile(title: "使用理智药", value: "\(total.medicine)", icon: PrtsGlyph.packageBox.assetName, tint: .green)
            kpiTile(title: "消耗源石", value: "\(total.stone)", icon: PrtsGlyph.credit.assetName, tint: .orange)
        }
    }

    private func kpiTile(title: String, value: String, icon: String, tint: Color) -> some View {
        LaPlumaCard(cornerRadius: LaPlumaMetrics.cardCornerRadius, padding: LaPlumaMetrics.cardPadding) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 14.5 : 12, weight: .semibold)
                        .foregroundStyle(tint)
                        .frame(width: 24, height: 24)
                        .background(tint.opacity(0.16), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    Text(title)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.secondary)
                }
                Text(value)
                    .font(.system(size: 26, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(tint)
            }
        }
    }

    private func dailyReportCalendarCard(_ trend: [DropDailyTrendPoint]) -> some View {
        let maxSanity = trend.map(\.sanity).max() ?? 0
        let resolvedDate = selectedDailyDate.flatMap { d in trend.contains(where: { $0.date == d }) ? d : nil }
            ?? trend.last(where: { $0.battles > 0 || $0.sanity > 0 })?.date
            ?? trend.last?.date
        let activeDay = resolvedDate.flatMap { d in trend.first(where: { $0.date == d }) }

        return LaPlumaSectionCard(
            icon: "calendar",
            title: "作战日报",
            subtitle: "点选日期查看当日理智消耗与掉落明细",
            tint: .accentColor
        ) {
            VStack(alignment: .leading, spacing: 12) {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 7), spacing: 6) {
                    ForEach(trend) { day in
                        let isSelected = day.date == resolvedDate
                        let shortDate = day.date.count >= 10 ? String(day.date.suffix(5)) : day.date
                        let intensity: Double = {
                            guard maxSanity > 0, day.sanity > 0 else { return 0 }
                            return max(0.16, min(1.0, Double(day.sanity) / Double(maxSanity)))
                        }()
                        Button {
                            withAnimation(.snappy(duration: 0.2)) {
                                selectedDailyDate = day.date
                            }
                        } label: {
                            VStack(spacing: 2) {
                                Text(shortDate)
                                    .font(.system(size: 9.5, weight: .medium).monospacedDigit())
                                    .foregroundStyle(intensity >= 0.55 ? .white.opacity(0.88) : .secondary)
                                Text(day.sanity > 0 ? "\(day.sanity)" : "—")
                                    .font(.system(size: 11, weight: .bold).monospacedDigit())
                                    .foregroundStyle(intensity >= 0.55 ? Color.white : (day.sanity > 0 ? Color.primary : Color.secondary.opacity(0.55)))
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 7)
                            .background(
                                intensity > 0
                                    ? Color.accentColor.opacity(intensity)
                                    : LaPlumaPalette.cardMutedFill(colorScheme),
                                in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .strokeBorder(isSelected ? Color.accentColor : .clear, lineWidth: 1.5)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }

                if let activeDay {
                    Divider().opacity(0.35)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .firstTextBaseline) {
                            Text("\(activeDay.date) 日报")
                                .font(.system(size: 13.5, weight: .bold).monospacedDigit())
                            Spacer()
                            Text("\(activeDay.battles) 次 · \(activeDay.sanity) 理智")
                                .font(.caption.weight(.semibold).monospacedDigit())
                                .foregroundStyle(Color.accentColor)
                        }

                        if (activeDay.medicine ?? 0) > 0 || (activeDay.stone ?? 0) > 0 {
                            HStack(spacing: 10) {
                                if let med = activeDay.medicine, med > 0 {
                                    Text("理智药 ×\(med)")
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(.green)
                                }
                                if let st = activeDay.stone, st > 0 {
                                    Text("源石 ×\(st)")
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(.orange)
                                }
                            }
                        }

                        let sortedDayItems = activeDay.items.sorted { $0.value > $1.value }
                        if sortedDayItems.isEmpty {
                            Text("当日暂无材料掉落记录")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        } else {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 6) {
                                    ForEach(Array(sortedDayItems.prefix(12)), id: \.key) { name, count in
                                        let isPicked = selectedDropItemName == name
                                        Button {
                                            withAnimation(.snappy(duration: 0.2)) {
                                                selectedDropItemName = isPicked ? nil : name
                                            }
                                        } label: {
                                            Text("\(name) ×\(count)")
                                                .font(.system(size: 11, weight: isPicked ? .bold : .medium).monospacedDigit())
                                                .padding(.horizontal, 9)
                                                .padding(.vertical, 5)
                                                .background(isPicked ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                                .foregroundStyle(isPicked ? .white : .secondary)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func trendChartCard(_ trend: [DropDailyTrendPoint]) -> some View {
        LaPlumaSectionCard(icon: PrtsGlyph.statistics.assetName, title: "每日理智消耗趋势", tint: .accentColor) {
            Chart(trend) { point in
                BarMark(
                    x: .value("日期", String(point.date.suffix(5))),
                    y: .value("理智", point.sanity)
                )
                .foregroundStyle(Color.accentColor.gradient)
                .cornerRadius(6)
            }
            .frame(height: 165)
        }
    }

    private func topItemsCard(_ items: [String: DropStatItemEntry], stages: [String: DropStatStageEntry]) -> some View {
        let sorted = items.sorted { $0.value.count > $1.value.count }
        let activeName = selectedDropItemName.flatMap { items[$0] != nil ? $0 : nil }
        let breakdown: [(String, Int)] = {
            guard let activeName, let entry = items[activeName] else { return [] }
            if !entry.stages.isEmpty {
                return entry.stages.sorted { $0.value > $1.value }
            }
            return stages
                .compactMap { stName, st -> (String, Int)? in
                    guard let c = st.items?[activeName], c > 0 else { return nil }
                    return (stName, c)
                }
                .sorted { $0.1 > $1.1 }
        }()

        return LaPlumaSectionCard(
            icon: PrtsGlyph.packageBox.assetName,
            title: "主要材料掉落",
            subtitle: sorted.isEmpty ? nil : "点击材料查看关卡掉落分布",
            tint: .blue
        ) {
            LaPlumaBadge(text: "\(sorted.count) 种", tint: .blue)
        } bodyContent: {
            if sorted.isEmpty {
                Text("当前时间段暂无掉落记录").font(.caption).foregroundStyle(.secondary)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    if let activeName, let entry = items[activeName] {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text("「\(activeName)」掉落来源 · 共 ×\(entry.count)")
                                    .font(.system(size: 12.5, weight: .bold).monospacedDigit())
                                    .foregroundStyle(Color.accentColor)
                                Spacer()
                                Button {
                                    withAnimation(.snappy(duration: 0.2)) { selectedDropItemName = nil }
                                } label: {
                                    Label("清除", systemImage: "xmark.circle.fill")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                }
                                .buttonStyle(.plain)
                            }
                            if breakdown.isEmpty {
                                Text("暂无关卡分布记录")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            } else {
                                ScrollView(.horizontal, showsIndicators: false) {
                                    HStack(spacing: 6) {
                                        ForEach(breakdown, id: \.0) { stageName, count in
                                            let pct = entry.count > 0 ? Int((Double(count) / Double(entry.count) * 100).rounded()) : 0
                                            HStack(spacing: 4) {
                                                Text(stageName)
                                                    .font(.system(size: 11.5, weight: .bold))
                                                    .foregroundStyle(Color.accentColor)
                                                Text("×\(count)")
                                                    .font(.system(size: 11, weight: .semibold).monospacedDigit())
                                                Text("\(pct)%")
                                                    .font(.system(size: 10.5).monospacedDigit())
                                                    .foregroundStyle(.secondary)
                                            }
                                            .padding(.horizontal, 9)
                                            .padding(.vertical, 5)
                                            .background(Color.accentColor.opacity(0.12), in: Capsule())
                                        }
                                    }
                                }
                            }
                        }
                        Divider().opacity(0.35)
                    }

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 68), spacing: 10)], spacing: 10) {
                        ForEach(Array(sorted.prefix(16)), id: \.key) { name, entry in
                            let isSelected = activeName == name
                            Button {
                                withAnimation(.snappy(duration: 0.2)) {
                                    selectedDropItemName = isSelected ? nil : name
                                }
                            } label: {
                                VStack(spacing: 5) {
                                    ZStack(alignment: .bottomTrailing) {
                                        if let iconId = entry.iconId,
                                           let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconId) {
                                            AsyncImage(url: url) { phase in
                                                if let img = phase.image { img.resizable().scaledToFit() }
                                                else { RoundedRectangle(cornerRadius: 10).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                            }
                                            .frame(width: 44, height: 44)
                                        } else {
                                            RoundedRectangle(cornerRadius: 10)
                                                .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                                                .overlay {
                                                    let lower = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                                                    if lower == "furni" || lower == "furn" || lower == "furniture" || name == "家具" {
                                                        Image(systemName: "sofa.fill")
                                                            .font(.system(size: 16, weight: .medium))
                                                            .foregroundStyle(.secondary)
                                                    } else {
                                                        Text(String(name.prefix(2)))
                                                            .font(.system(size: 11, weight: .bold))
                                                            .foregroundStyle(.secondary)
                                                    }
                                                }
                                                .frame(width: 44, height: 44)
                                        }
                                        Text(verbatim: "×\(entry.count)")
                                            .font(.system(size: 10, weight: .bold, design: .rounded))
                                            .monospacedDigit()
                                            .lineLimit(1)
                                            .fixedSize()
                                            .foregroundStyle(.white)
                                            .padding(.horizontal, 5)
                                            .padding(.vertical, 1)
                                            .background(.black.opacity(0.78), in: Capsule())
                                            .offset(x: 3, y: 2)
                                    }
                                    Text(name)
                                        .font(.caption2.weight(isSelected ? .bold : .regular))
                                        .foregroundStyle(isSelected ? Color.accentColor : .secondary)
                                        .lineLimit(1)
                                }
                                .padding(.vertical, 4)
                                .frame(maxWidth: .infinity)
                                .background(
                                    isSelected ? Color.accentColor.opacity(0.14) : .clear,
                                    in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }

    private func stageBreakdownCard(_ stages: [String: DropStatStageEntry]) -> some View {
        let activeName = selectedDropItemName
        let filtered = stages.filter { _, info in
            guard let activeName else { return true }
            return (info.items?[activeName] ?? 0) > 0
        }
        let sorted = filtered.sorted { $0.value.battles > $1.value.battles }
        return LaPlumaSectionCard(
            icon: PrtsGlyph.target.assetName,
            title: "关卡明细",
            subtitle: activeName.map { "已按「\($0)」筛选" },
            tint: .orange
        ) {
            if sorted.isEmpty {
                Text(activeName.map { "暂无掉落「\($0)」的关卡记录" } ?? "暂无记录")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(sorted.enumerated()), id: \.element.key) { idx, pair in
                        let (stage, info) = pair
                        HStack {
                            Text(stage)
                                .font(.system(size: 14, weight: .bold, design: .rounded))
                                .foregroundStyle(Color.accentColor)
                            Spacer()
                            if let activeName, let itemCnt = info.items?[activeName], itemCnt > 0 {
                                Text("\(activeName) ×\(itemCnt)")
                                    .font(.caption2.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(Color.accentColor)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(Color.accentColor.opacity(0.12), in: Capsule())
                            }
                            Text("\(info.battles) 次 · \(info.sanity) 理智")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 10)
                        if idx < sorted.count - 1 {
                            Divider().opacity(0.32)
                        }
                    }
                }
            }
        }
    }

    // MARK: - Loaders & Actions

    private func loadTabIfNeeded(_ tab: StatsTab) async {
        switch tab {
        case .drops: if stats == nil { await loadStats() }
        case .operbox: if operBox == nil { await loadOperBox() }
        case .depot: if depot == nil { await loadDepot() }
        }
    }

    private func refreshActiveTab() async {
        switch activeTab {
        case .drops: await loadStats()
        case .operbox: await loadOperBox()
        case .depot: await loadDepot()
        }
    }

    private func loadStats() async {
        isLoadingDrops = true
        dropsError = nil
        defer { isLoadingDrops = false }
        do {
            stats = try await appState.client.fetchDropStatistics(days: period.rawValue)
        } catch {
            dropsError = error.localizedDescription
            if stats != nil {
                appState.showToast("刷新掉落统计失败：\(error.localizedDescription)", isError: true)
            }
        }
    }

    private func loadOperBox() async {
        isLoadingOperBox = true
        operBoxError = nil
        defer { isLoadingOperBox = false }
        do {
            operBox = try await appState.client.fetchOperBoxData()
        } catch {
            operBoxError = error.localizedDescription
        }
    }

    private func loadDepot() async {
        isLoadingDepot = true
        depotError = nil
        defer { isLoadingDepot = false }
        do {
            depot = try await appState.client.fetchDepotData()
        } catch {
            depotError = error.localizedDescription
        }
    }

    private func runOperBoxRecognition() async {
        guard !isRunningOperBoxRecog else { return }
        isRunningOperBoxRecog = true
        defer { isRunningOperBoxRecog = false }
        do {
            try await appState.client.runOperBoxRecognition()
            appState.showToast("干员识别已完成")
            await loadOperBox()
        } catch {
            appState.showToast("干员识别失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func runDepotRecognition() async {
        guard !isRunningDepotRecog else { return }
        isRunningDepotRecog = true
        defer { isRunningDepotRecog = false }
        do {
            try await appState.client.runDepotRecognition()
            appState.showToast("仓库识别已完成")
            await loadDepot()
        } catch {
            appState.showToast("仓库识别失败：\(error.localizedDescription)", isError: true)
        }
    }
}
