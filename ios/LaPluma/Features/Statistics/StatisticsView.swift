import Charts
import LaPlumaCore
import SwiftUI

struct StatisticsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum StatsTab: String, CaseIterable, Identifiable {
        case drops = "掉落记录"
        case operbox = "干员练度"
        case depot = "仓库库存"
        var id: String { rawValue }
        var icon: String {
            switch self {
            case .drops: return PrtsGlyph.statistics.assetName
            case .operbox: return PrtsGlyph.users.assetName
            case .depot: return PrtsGlyph.packageBox.assetName
            }
        }
    }

    private enum Period: Int, CaseIterable, Identifiable {
        case today = 1, week = 7, month = 30
        var id: Int { rawValue }
        var label: String {
            switch self {
            case .today: return "今日"
            case .week: return "近 7 天"
            case .month: return "近 30 天"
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
        case level = "练度"
        case rarity = "星级"
        case potential = "潜能"
        var id: String { rawValue }
    }

    @State private var activeTab: StatsTab = .drops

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
    @State private var operSort: OperSortMode = .level
    @State private var isRunningOperBoxRecog = false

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
        ScrollView {
            VStack(spacing: 14) {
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
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .refreshable { await refreshActiveTab() }
        .navigationTitle("数据统计")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: activeTab) { await loadTabIfNeeded(activeTab) }
        .task(id: period) {
            if activeTab == .drops {
                await loadStats()
            }
        }
    }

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
            if !q.isEmpty, !op.name.localizedCaseInsensitiveContains(q), !op.id.localizedCaseInsensitiveContains(q) {
                return false
            }
            return true
        }
        return filtered.sorted { a, b in
            if a.own != b.own { return a.own }
            switch operSort {
            case .level:
                let ea = a.elite ?? -1, eb = b.elite ?? -1
                if ea != eb { return ea > eb }
                let la = a.level ?? -1, lb = b.level ?? -1
                if la != lb { return la > lb }
                if a.rarity != b.rarity { return a.rarity > b.rarity }
                return a.name < b.name
            case .rarity:
                if a.rarity != b.rarity { return a.rarity > b.rarity }
                let ea = a.elite ?? -1, eb = b.elite ?? -1
                if ea != eb { return ea > eb }
                return (a.level ?? 0) > (b.level ?? 0)
            case .potential:
                let pa = a.potential ?? 0, pb = b.potential ?? 0
                if pa != pb { return pa > pb }
                return a.rarity > b.rarity
            }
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
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    if !operSearch.isEmpty {
                        Button { operSearch = "" } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                        }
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

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        filterChip(title: "全部星级", active: rarityFilter == nil) { rarityFilter = nil }
                        ForEach([6, 5, 4, 3, 2, 1], id: \.self) { star in
                            filterChip(title: "\(star)★", active: rarityFilter == star) { rarityFilter = star }
                        }
                    }
                }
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
            if !q.isEmpty, !item.name.localizedCaseInsensitiveContains(q), !item.id.localizedCaseInsensitiveContains(q) {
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
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    if !depotSearch.isEmpty {
                        Button { depotSearch = "" } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(depotCategories, id: \.id) { cat in
                            filterChip(title: cat.label, active: depotCategory == cat.id) {
                                depotCategory = cat.id
                            }
                        }
                    }
                }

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
        if n >= 100_000 { return String(format: "%.1fW", Double(n) / 10_000.0) }
        if n >= 10_000 { return String(format: "%.2fW", Double(n) / 10_000.0) }
        return "×\(n)"
    }

    private func kpiGrid(_ total: DropStatTotal) -> some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            kpiTile(title: "总作战次数", value: "\(total.battles)", icon: PrtsGlyph.combat.assetName, tint: .accentColor)
            kpiTile(title: "消耗理智", value: "\(total.sanity)", icon: PrtsGlyph.sanity.assetName, tint: .blue)
            kpiTile(title: "使用理智药", value: "\(total.medicine)", icon: PrtsGlyph.packageBox.assetName, tint: .green)
            kpiTile(title: "消耗源石", value: "\(total.stone)", icon: PrtsGlyph.credit.assetName, tint: .orange)
        }
    }

    private func kpiTile(title: String, value: String, icon: String, tint: Color) -> some View {
        LaPlumaCard(cornerRadius: 18, padding: 14) {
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
