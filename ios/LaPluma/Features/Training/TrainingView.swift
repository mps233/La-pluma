import LaPlumaCore
import SwiftUI

struct TrainingView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum Mode: String, CaseIterable, Identifiable {
        case elite = "精二养成"
        case mastery = "自动专精"
        var id: String { rawValue }
        var icon: String { self == .elite ? "target" : "sparkles" }
    }

    @State private var mode: Mode = .elite
    @State private var trainingQueue: [TrainingQueueDetailedItem] = []
    @State private var masteryStatus: MasteryQueueStatus?
    @State private var isLoading = false
    @State private var showAddOperatorSheet = false
    @State private var showPlanSheet = false

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                LaPlumaSegmentedBar(
                    options: Mode.allCases,
                    selection: $mode,
                    label: { $0.rawValue },
                    icon: { $0.icon }
                )

                if mode == .elite && !trainingQueue.isEmpty {
                    Button {
                        showPlanSheet = true
                    } label: {
                        Label("生成最优刷图规划并应用到今日流程", systemImage: "wand.and.stars")
                            .font(.system(size: 13.5, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 32)
                    }
                    .buttonStyle(.glassProminent)
                }

                if isLoading && trainingQueue.isEmpty && masteryStatus == nil {
                    LaPlumaCard {
                        ProgressView("加载养成数据…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 24)
                    }
                } else if mode == .elite {
                    eliteQueueSection
                } else {
                    masteryQueueSection
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .background { LaPlumaBackdrop() }
        .refreshable { await loadAll() }
        .navigationTitle("干员养成")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    showAddOperatorSheet = true
                } label: {
                    Image(systemName: "plus.circle")
                }
                .accessibilityLabel("添加待培养干员")
            }
        }
        .task { await loadAll() }
        .sheet(isPresented: $showAddOperatorSheet) {
            AddTrainingOperatorSheet { Task { await loadAll() } }
        }
        .sheet(isPresented: $showPlanSheet) {
            TrainingPlanSheet()
        }
    }

    // MARK: - Elite 2 Queue

    @ViewBuilder
    private var eliteQueueSection: some View {
        if trainingQueue.isEmpty {
            LaPlumaCard {
                VStack(spacing: 10) {
                    Image(systemName: "target")
                        .font(.title)
                        .foregroundStyle(Color.accentColor)
                    Text("养成队列为空")
                        .font(.headline)
                    Text("点右上角 + 添加待精二干员并自动计算材料缺口")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Button("添加干员") { showAddOperatorSheet = true }
                        .buttonStyle(.glassProminent)
                        .controlSize(.small)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
            }
        } else {
            VStack(spacing: 12) {
                ForEach(trainingQueue) { item in
                    trainingCard(item)
                }
            }
        }
    }

    private func trainingCard(_ item: TrainingQueueDetailedItem) -> some View {
        let pct = max(0, min(100, item.progress ?? 0))
        let missing = (item.materials ?? []).filter { ($0.stillNeeded ?? 0) > 0 }

        return LaPlumaCard(cornerRadius: 20, padding: 14) {
            VStack(alignment: .leading, spacing: 11) {
                HStack(spacing: 12) {
                    operatorAvatar(item.operatorId, fallback: item.displayName)

                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(item.displayName)
                                .font(.system(size: 16, weight: .bold))
                            Text(String(repeating: "★", count: max(1, min(6, item.rarity))))
                                .font(.caption2)
                                .foregroundStyle(.orange)
                        }
                        Text("精\(item.currentElite ?? 0) → 精\(item.targetElite ?? 2) · 材料完成度 \(Int(pct.rounded()))%")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    Spacer()

                    Button {
                        Task {
                            try? await appState.client.removeTrainingOperator(id: item.operatorId)
                            await loadAll()
                        }
                    } label: {
                        Image(systemName: "trash")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .frame(width: 30, height: 30)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Circle())
                    }
                    .buttonStyle(.plain)
                }

                // Custom crisp progress bar
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(LaPlumaPalette.cardMutedFill(colorScheme))
                        Capsule()
                            .fill(pct >= 100 ? Color.green : Color.accentColor)
                            .frame(width: max(4, geo.size.width * (pct / 100.0)))
                    }
                }
                .frame(height: 5)

                if !missing.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(missing.prefix(6)) { mat in
                                HStack(spacing: 5) {
                                    if let iconId = mat.iconId,
                                       let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconId) {
                                        AsyncImage(url: url) { phase in
                                            if let img = phase.image { img.resizable().scaledToFit() }
                                            else { Color.clear }
                                        }
                                        .frame(width: 20, height: 20)
                                    }
                                    Text("\(mat.name) ×\(mat.stillNeeded ?? 0)")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(.secondary)
                                }
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                            }
                        }
                    }
                }
            }
        }
    }

    // MARK: - Mastery Queue

    @ViewBuilder
    private var masteryQueueSection: some View {
        let status = masteryStatus
        let items = status?.items ?? []
        let campaignStatus = status?.campaign.status ?? "idle"

        VStack(spacing: 12) {
            LaPlumaSectionCard(
                icon: "sparkles",
                title: "自动专精调度",
                subtitle: "自动轮询训练室并按队列接力专精",
                tint: campaignStatus == "running" ? .green : .purple
            ) {
                LaPlumaBadge(
                    text: masteryStatusText(campaignStatus),
                    dotColor: campaignStatus == "running" ? .green : .secondary,
                    tint: campaignStatus == "running" ? .green : .secondary
                )
            } bodyContent: {
                HStack(spacing: 10) {
                    if campaignStatus == "running" {
                        Button("暂停") {
                            Task {
                                masteryStatus = try? await appState.client.pauseMastery()
                                appState.showToast("已暂停自动专精")
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                        .buttonStyle(.glass)

                        Button("停止") {
                            Task {
                                masteryStatus = try? await appState.client.stopMastery()
                                appState.showToast("已停止自动专精")
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                        .buttonStyle(.glassProminent)
                        .tint(.red)
                    } else if campaignStatus == "paused" {
                        Button("恢复运行") {
                            Task {
                                masteryStatus = try? await appState.client.resumeMastery()
                                appState.showToast("已恢复自动专精")
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                        .buttonStyle(.glassProminent)
                    } else {
                        Button("启动自动专精") {
                            Task {
                                do {
                                    masteryStatus = try await appState.client.startMastery()
                                    appState.showToast("自动专精已启动")
                                } catch {
                                    appState.showToast(error.localizedDescription, isError: true)
                                }
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                        .buttonStyle(.glassProminent)
                        .disabled(items.isEmpty)
                    }
                }
            }

            if items.isEmpty {
                LaPlumaCard {
                    Text("暂无专精队列目标")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 18)
                }
            } else {
                ForEach(items) { item in
                    LaPlumaCard(cornerRadius: 16, padding: 12) {
                        HStack(spacing: 12) {
                            operatorAvatar(item.operatorId, fallback: item.operatorName)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(item.operatorName) · \(item.skillName)")
                                    .font(.system(size: 14, weight: .bold))
                                Text("已确认 M\(item.confirmedLevel) · 阶段：\(item.phase)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                        }
                    }
                }
            }
        }
    }

    private func operatorAvatar(_ id: String, fallback: String) -> some View {
        Group {
            if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: id) {
                AsyncImage(url: url) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    } else {
                        RoundedRectangle(cornerRadius: 11, style: .continuous)
                            .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                            .overlay(Text(String(fallback.prefix(1))).font(.headline))
                    }
                }
                .frame(width: 44, height: 44)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
    }

    private func masteryStatusText(_ raw: String) -> String {
        switch raw {
        case "running": return "运行中"
        case "paused": return "已暂停"
        case "blocked": return "阻塞"
        case "completed": return "已完成"
        default: return "待命"
        }
    }

    private func loadAll() async {
        isLoading = true
        defer { isLoading = false }
        async let q = try? appState.client.fetchTrainingQueueFull()
        async let m = try? appState.client.fetchMasteryStatus()
        let (qRes, mRes) = await (q, m)
        if let qRes { trainingQueue = qRes.queue }
        if let mRes { masteryStatus = mRes }
    }
}

private struct AddTrainingOperatorSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss
    let onAdded: () -> Void

    private enum RarityChoice: Int, CaseIterable, Identifiable {
        case all = 0, six = 6, five = 5, four = 4
        var id: Int { rawValue }
        var label: String { rawValue == 0 ? "全部" : "\(rawValue)★" }
    }

    @State private var operators: [TrainingOperatorCandidate] = []
    @State private var searchText = ""
    @State private var rarity: RarityChoice = .all
    @State private var isLoading = false

    private var filtered: [TrainingOperatorCandidate] {
        operators.filter { op in
            if rarity != .all && op.rarity != rarity.rawValue { return false }
            let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !q.isEmpty { return op.name.localizedCaseInsensitiveContains(q) }
            return true
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    LaPlumaSegmentedBar(options: RarityChoice.allCases, selection: $rarity, label: { $0.label })

                    if isLoading && operators.isEmpty {
                        ProgressView("加载可培养干员…").padding(.top, 40)
                    } else {
                        LazyVStack(spacing: 8) {
                            ForEach(filtered) { op in
                                LaPlumaCard(cornerRadius: 15, padding: 11) {
                                    HStack(spacing: 11) {
                                        if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: op.id) {
                                            AsyncImage(url: url) { phase in
                                                if let img = phase.image { img.resizable().scaledToFill() }
                                                else { RoundedRectangle(cornerRadius: 9).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                            }
                                            .frame(width: 40, height: 40)
                                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                        }
                                        VStack(alignment: .leading, spacing: 2) {
                                            HStack(spacing: 5) {
                                                Text(op.name).font(.system(size: 14, weight: .bold))
                                                Text("\(op.rarity)★").font(.caption2).foregroundStyle(.orange)
                                            }
                                            Text("当前精\(op.currentElite ?? 0) · Lv.\(op.currentLevel ?? 1)")
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                        }
                                        Spacer()
                                        Button("加入") {
                                            Task {
                                                do {
                                                    try await appState.client.addToTrainingQueue(
                                                        operatorId: op.id,
                                                        currentElite: op.currentElite ?? 0,
                                                        targetElite: op.targetElite ?? 2
                                                    )
                                                    appState.showToast("已将「\(op.name)」加入养成队列")
                                                    onAdded()
                                                    dismiss()
                                                } catch {
                                                    appState.showToast("添加失败：\(error.localizedDescription)", isError: true)
                                                }
                                            }
                                        }
                                        .font(.system(size: 12, weight: .semibold))
                                        .padding(.horizontal, 12)
                                        .frame(height: 26)
                                        .buttonStyle(.glassProminent)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }
            .background { LaPlumaBackdrop() }
            .searchable(text: $searchText, prompt: "搜索干员名称")
            .navigationTitle("添加培养干员")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
            }
            .task {
                isLoading = true
                defer { isLoading = false }
                if let list = try? await appState.client.fetchTrainingOperators(status: "trainable") {
                    operators = list
                }
            }
        }
    }
}

private struct TrainingPlanSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    private enum PlanScope: String, CaseIterable, Identifiable {
        case current = "current"
        case all = "all"
        var id: String { rawValue }
        var label: String { self == .current ? "当前首位干员" : "全部队列干员" }
    }

    @State private var scope: PlanScope = .current
    @State private var plan: TrainingPlanResponse?
    @State private var isLoading = false
    @State private var isApplying = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    LaPlumaSegmentedBar(options: PlanScope.allCases, selection: $scope, label: { $0.label })

                    if isLoading {
                        LaPlumaCard {
                            ProgressView("计算最优刷图路线…").frame(maxWidth: .infinity).padding(.vertical, 24)
                        }
                    } else if let plan {
                        LaPlumaSectionCard(icon: "brain.head.profile", title: "预计消耗", tint: .blue) {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("总理智需求").font(.caption).foregroundStyle(.secondary)
                                    Text("\(plan.totalSanity ?? plan.summary?.totalSanity ?? 0)")
                                        .font(.system(size: 24, weight: .bold, design: .rounded))
                                        .foregroundStyle(Color.accentColor)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                if let est = plan.estimatedTime, !est.isEmpty {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("预计耗时").font(.caption).foregroundStyle(.secondary)
                                        Text(est).font(.system(size: 16, weight: .bold))
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                        }

                        let openList = plan.openStages ?? (plan.stages ?? []).filter { $0.isOpen != false }
                        if !openList.isEmpty {
                            LaPlumaSectionCard(icon: "map.fill", title: "今日开放推荐关卡", tint: .green) {
                                VStack(spacing: 8) {
                                    ForEach(openList) { st in
                                        HStack {
                                            Text(st.stage).font(.system(size: 14, weight: .bold)).foregroundStyle(Color.accentColor)
                                            if let name = st.stageName { Text(name).font(.caption).foregroundStyle(.secondary) }
                                            Spacer()
                                            if let times = st.totalTimes {
                                                Text("约 \(times) 次").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                                            }
                                        }
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 8)
                                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                    }
                                }
                            }
                        }

                        Button {
                            Task { await apply(plan) }
                        } label: {
                            HStack {
                                if isApplying { ProgressView().tint(.white).scaleEffect(0.8) }
                                Text(isApplying ? "应用中…" : "应用到今日自动化流程")
                                    .font(.system(size: 14.5, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 34)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isApplying)
                    }
                }
                .padding(16)
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("刷图规划")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
            }
            .task(id: scope) {
                isLoading = true
                defer { isLoading = false }
                plan = try? await appState.client.generateTrainingPlan(mode: scope.rawValue)
            }
        }
    }

    private func apply(_ plan: TrainingPlanResponse) async {
        isApplying = true
        defer { isApplying = false }
        do {
            let res = try await appState.client.applyTrainingPlan(plan)
            appState.showToast("已写入 \(res.stageCount ?? 0) 个刷图关卡到今日流程")
            dismiss()
        } catch {
            appState.showToast("应用失败：\(error.localizedDescription)", isError: true)
        }
    }
}
