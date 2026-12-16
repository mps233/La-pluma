import LaPlumaCore
import SwiftUI

struct TrainingView: View {
    @Environment(AppState.self) private var appState

    private enum Mode: String, CaseIterable, Identifiable {
        case elite = "精二养成"
        case mastery = "自动专精"
        var id: String { rawValue }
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
                Picker("模块", selection: $mode) {
                    ForEach(Mode.allCases) { m in
                        Text(m.rawValue).tag(m)
                    }
                }
                .pickerStyle(.segmented)

                if mode == .elite && !trainingQueue.isEmpty {
                    Button {
                        showPlanSheet = true
                    } label: {
                        Label("生成刷图规划并应用到今日流程", systemImage: "wand.and.stars")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                    }
                    .buttonStyle(.glassProminent)
                }

                if isLoading && trainingQueue.isEmpty && masteryStatus == nil {
                    ProgressView("加载养成数据…")
                        .padding(.top, 40)
                } else if mode == .elite {
                    eliteQueueSection
                } else {
                    masteryQueueSection
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 28)
        }
        .background(Color(.systemGroupedBackground))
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
            AddTrainingOperatorSheet {
                Task { await loadAll() }
            }
        }
        .sheet(isPresented: $showPlanSheet) {
            TrainingPlanSheet()
        }
    }

    // MARK: - Elite 2 Queue

    @ViewBuilder
    private var eliteQueueSection: some View {
        if trainingQueue.isEmpty {
            ContentUnavailableView(
                "养成队列为空",
                systemImage: "target",
                description: Text("点击右上角 + 添加待培养干员或生成刷图规划")
            )
            .padding(.top, 28)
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

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                operatorAvatar(item.operatorId, fallback: item.displayName)

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(item.displayName)
                            .font(.headline)
                        Text(String(repeating: "★", count: max(1, min(6, item.rarity))))
                            .font(.caption2)
                            .foregroundStyle(.orange)
                    }
                    Text("精\(item.currentElite ?? 0) → 精\(item.targetElite ?? 2) · 材料进度 \(Int(pct.rounded()))%")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Spacer()

                Button(role: .destructive) {
                    Task {
                        try? await appState.client.removeTrainingOperator(id: item.operatorId)
                        await loadAll()
                    }
                } label: {
                    Image(systemName: "trash")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(8)
                        .background(Color(.tertiarySystemFill), in: Circle())
                }
                .buttonStyle(.plain)
            }

            ProgressView(value: pct, total: 100)
                .tint(pct >= 100 ? .green : Color.accentColor)

            if !missing.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(missing.prefix(6)) { mat in
                            HStack(spacing: 5) {
                                if let iconId = mat.iconId,
                                   let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconId) {
                                    AsyncImage(url: url) { phase in
                                        if let img = phase.image {
                                            img.resizable().scaledToFit()
                                        } else {
                                            Color(.tertiarySystemFill)
                                        }
                                    }
                                    .frame(width: 20, height: 20)
                                }
                                Text("\(mat.name) 缺\(mat.stillNeeded ?? 0)")
                                    .font(.caption2.weight(.medium))
                                    .foregroundStyle(.secondary)
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(Color(.tertiarySystemFill), in: Capsule())
                        }
                    }
                }
            }
        }
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    // MARK: - Mastery Queue

    @ViewBuilder
    private var masteryQueueSection: some View {
        let status = masteryStatus
        let items = status?.items ?? []
        let campaignStatus = status?.campaign.status ?? "idle"

        VStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label("自动专精调度", systemImage: "sparkles")
                        .font(.headline)
                    Spacer()
                    Text(masteryStatusText(campaignStatus))
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(
                            (campaignStatus == "running" ? Color.green : Color(.tertiarySystemFill))
                                .opacity(campaignStatus == "running" ? 0.16 : 1),
                            in: Capsule()
                        )
                        .foregroundStyle(campaignStatus == "running" ? .green : .secondary)
                }

                HStack(spacing: 10) {
                    if campaignStatus == "running" {
                        Button("暂停") {
                            Task {
                                masteryStatus = try? await appState.client.pauseMastery()
                                appState.showToast("已暂停自动专精")
                            }
                        }
                        .buttonStyle(.glass)

                        Button("停止", role: .destructive) {
                            Task {
                                masteryStatus = try? await appState.client.stopMastery()
                                appState.showToast("已停止自动专精")
                            }
                        }
                        .buttonStyle(.glassProminent)
                        .tint(.red)
                    } else if campaignStatus == "paused" {
                        Button("恢复运行") {
                            Task {
                                masteryStatus = try? await appState.client.resumeMastery()
                                appState.showToast("已恢复自动专精")
                            }
                        }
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
                        .buttonStyle(.glassProminent)
                        .disabled(items.isEmpty)
                    }
                }
            }
            .padding(14)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))

            if items.isEmpty {
                ContentUnavailableView(
                    "暂无专精目标",
                    systemImage: "sparkles",
                    description: Text("点击右上角 + 添加技能专精队列")
                )
            } else {
                ForEach(items) { item in
                    HStack(spacing: 12) {
                        operatorAvatar(item.operatorId, fallback: item.operatorName)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(item.operatorName) · \(item.skillName)")
                                .font(.subheadline.weight(.semibold))
                            Text("当前 M\(item.confirmedLevel) · 阶段：\(item.phase)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .padding(12)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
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
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(Color(.tertiarySystemFill))
                            .overlay(Text(String(fallback.prefix(1))).font(.headline))
                    }
                }
                .frame(width: 44, height: 44)
                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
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
    @Environment(\.dismiss) private var dismiss
    let onAdded: () -> Void

    @State private var operators: [TrainingOperatorCandidate] = []
    @State private var searchText = ""
    @State private var rarityFilter: Int? = nil
    @State private var isLoading = false

    private var filtered: [TrainingOperatorCandidate] {
        operators.filter { op in
            if let rarityFilter, op.rarity != rarityFilter { return false }
            let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !q.isEmpty { return op.name.localizedCaseInsensitiveContains(q) }
            return true
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("星级", selection: $rarityFilter) {
                    Text("全部").tag(Int?.none)
                    Text("6★").tag(Int?.some(6))
                    Text("5★").tag(Int?.some(5))
                    Text("4★").tag(Int?.some(4))
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
                .padding(.vertical, 8)

                List(filtered) { op in
                    HStack(spacing: 12) {
                        if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: op.id) {
                            AsyncImage(url: url) { phase in
                                if let img = phase.image {
                                    img.resizable().scaledToFill()
                                } else {
                                    RoundedRectangle(cornerRadius: 8).fill(Color(.tertiarySystemFill))
                                }
                            }
                            .frame(width: 38, height: 38)
                            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                        }

                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 5) {
                                Text(op.name).font(.subheadline.weight(.semibold))
                                Text("\(op.rarity)★").font(.caption2).foregroundStyle(.orange)
                            }
                            Text("当前精\(op.currentElite ?? 0) · Lv.\(op.currentLevel ?? 1)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("加入队列") {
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
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                    }
                }
                .overlay {
                    if isLoading && operators.isEmpty {
                        ProgressView("加载干员列表…")
                    }
                }
            }
            .searchable(text: $searchText, prompt: "搜索干员名称")
            .navigationTitle("添加培养干员")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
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
    @Environment(\.dismiss) private var dismiss
    @State private var planMode = "current"
    @State private var plan: TrainingPlanResponse?
    @State private var isLoading = false
    @State private var isApplying = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Picker("规划范围", selection: $planMode) {
                        Text("当前首位干员").tag("current")
                        Text("全部队列干员").tag("all")
                    }
                    .pickerStyle(.segmented)
                }

                if isLoading {
                    Section {
                        HStack {
                            Spacer()
                            ProgressView("正在计算最优刷图路线…")
                            Spacer()
                        }
                        .padding(.vertical, 20)
                    }
                } else if let plan {
                    Section("预计消耗") {
                        LabeledContent("总理智需求", value: "\(plan.totalSanity ?? plan.summary?.totalSanity ?? 0)")
                        if let est = plan.estimatedTime, !est.isEmpty {
                            LabeledContent("预计恢复耗时", value: est)
                        }
                    }

                    let openList = plan.openStages ?? (plan.stages ?? []).filter { $0.isOpen != false }
                    if !openList.isEmpty {
                        Section("今日开放推荐关卡 (\(openList.count))") {
                            ForEach(openList) { st in
                                HStack {
                                    Text(st.stage)
                                        .font(.subheadline.weight(.bold))
                                        .foregroundStyle(Color.accentColor)
                                    if let name = st.stageName {
                                        Text(name).font(.caption).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if let times = st.totalTimes {
                                        Text("约 \(times) 次").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }

                    Section {
                        Button {
                            Task { await apply(plan) }
                        } label: {
                            HStack {
                                Spacer()
                                if isApplying { ProgressView().padding(.trailing, 6) }
                                Text(isApplying ? "应用中…" : "应用到今日自动化流程")
                                    .font(.headline)
                                Spacer()
                            }
                            .padding(.vertical, 4)
                        }
                        .disabled(isApplying)
                    }
                }
            }
            .navigationTitle("刷图规划")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
            .task(id: planMode) {
                isLoading = true
                defer { isLoading = false }
                plan = try? await appState.client.generateTrainingPlan(mode: planMode)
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
