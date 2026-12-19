import LaPlumaCore
import SwiftUI

struct TrainingView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum Mode: String, CaseIterable, Identifiable {
        case elite = "精二养成"
        case mastery = "自动专精"
        var id: String { rawValue }
        var icon: String { self == .elite ? PrtsGlyph.training.assetName : PrtsGlyph.mastery.assetName }
    }

    @State private var mode: Mode = .elite
    @State private var trainingQueue: [TrainingQueueDetailedItem] = []
    @State private var trainingSettings = TrainingAutomationSettings()
    @State private var masteryStatus: MasteryQueueStatus?
    @State private var masteryPreflight: MasteryPreflightResponse?
    @State private var isLoading = false
    @State private var showAddOperatorSheet = false
    @State private var showAddMasterySheet = false
    @State private var showMasterySettingsSheet = false
    @State private var showPlanSheet = false
    @State private var hapticTrigger = false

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
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .refreshable { await loadAll() }
        .navigationTitle("干员养成")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if appState.snapshot.skland.configured {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task {
                            await appState.syncSkland()
                            await loadAll()
                        }
                    } label: {
                        Image(systemName: "arrow.triangle.2.circlepath")
                    }
                    .disabled(appState.isSyncingSkland)
                    .accessibilityLabel("同步森空岛数据")
                }
            }
            if mode == .mastery {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showMasterySettingsSheet = true
                    } label: {
                        Image(systemName: "slider.horizontal.3")
                    }
                    .accessibilityLabel("专精调度设置")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    if mode == .elite {
                        showAddOperatorSheet = true
                    } else {
                        showAddMasterySheet = true
                    }
                } label: {
                    Image(systemName: "plus.circle")
                }
                .accessibilityLabel(mode == .elite ? "添加待培养干员" : "添加专精目标")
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
        .sheet(isPresented: $showAddOperatorSheet) {
            AddTrainingOperatorSheet { Task { await loadAll() } }
                .scrollIndicators(.hidden)
        }
        .sheet(isPresented: $showAddMasterySheet) {
            AddMasteryTargetSheet { Task { await loadAll() } }
                .scrollIndicators(.hidden)
        }
        .sheet(isPresented: $showMasterySettingsSheet) {
            MasterySettingsSheet(
                initial: masteryStatus?.campaign.settings ?? MasterySettings()
            ) {
                Task { await loadAll() }
            }
            .scrollIndicators(.hidden)
        }
        .sheet(isPresented: $showPlanSheet) {
            TrainingPlanSheet()
                .scrollIndicators(.hidden)
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    // MARK: - Elite 2 Queue

    @ViewBuilder
    private var eliteQueueSection: some View {
        if trainingQueue.isEmpty {
            LaPlumaCard {
                VStack(spacing: 10) {
                    LaPlumaGlyphView(.training, size: 30)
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
                LaPlumaCard(cornerRadius: 18, padding: 12) {
                    VStack(spacing: 8) {
                        Toggle("完成后自动切换下一个培养目标", isOn: Binding(
                            get: { trainingSettings.autoSwitch },
                            set: { newVal in
                                var next = trainingSettings
                                next.autoSwitch = newVal
                                Task { await updateTrainingSettings(next) }
                            }
                        ))
                        .font(.system(size: 13.5, weight: .medium))
                        .tint(Color.accentColor)

                        Toggle("材料集齐时发送完成通知", isOn: Binding(
                            get: { trainingSettings.notifyOnComplete },
                            set: { newVal in
                                var next = trainingSettings
                                next.notifyOnComplete = newVal
                                Task { await updateTrainingSettings(next) }
                            }
                        ))
                        .font(.system(size: 13.5, weight: .medium))
                        .tint(Color.accentColor)
                    }
                }

                ForEach(Array(trainingQueue.enumerated()), id: \.element.id) { idx, item in
                    trainingCard(item, index: idx, total: trainingQueue.count)
                }
            }
        }
    }

    private func trainingCard(_ item: TrainingQueueDetailedItem, index: Int, total: Int) -> some View {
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

                    Menu {
                        Button {
                            Task { await moveTrainingItem(from: index, to: index - 1) }
                        } label: {
                            Label("上移优先级", systemImage: "arrow.up")
                        }
                        .disabled(index == 0)

                        Button {
                            Task { await moveTrainingItem(from: index, to: index + 1) }
                        } label: {
                            Label("下移优先级", systemImage: "arrow.down")
                        }
                        .disabled(index >= total - 1)

                        Divider()

                        Button(role: .destructive) {
                            Task {
                                do {
                                    try await appState.client.removeTrainingOperator(id: item.operatorId)
                                    await loadAll()
                                } catch {
                                    appState.showToast("移除失败：\(error.localizedDescription)", isError: true)
                                }
                            }
                        } label: {
                            Label("移除", systemImage: "trash")
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .frame(width: 30, height: 30)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Circle())
                    }
                }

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
                                    if let iconId = mat.resolvedIconID,
                                       let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconId) {
                                        AsyncImage(url: url) { phase in
                                            if let img = phase.image {
                                                img.resizable().scaledToFit().frame(width: 18, height: 18)
                                            }
                                        }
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
        let settings = status?.campaign.settings

        VStack(spacing: 12) {
            if let pf = masteryPreflight, !pf.isReady {
                LaPlumaCard(cornerRadius: 16, padding: 12) {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(.orange)
                        VStack(alignment: .leading, spacing: 3) {
                            Text("专精环境预检未就绪")
                                .font(.system(size: 13.5, weight: .bold))
                            Text(pf.blockingReason ?? "请检查服务端 MAA Core / CLI 版本与专精数据")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            if let rt = pf.runtime, let cli = rt.cli, let core = rt.core {
                                Text("当前 CLI \(cli) · Core \(core)")
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }

            LaPlumaSectionCard(
                icon: PrtsGlyph.mastery.assetName,
                title: "自动专精调度",
                subtitle: settings.map { "每 \($0.probeIntervalMinutes) 分钟巡检 · 阻塞时\($0.onItemBlocked == "pause" ? "暂停" : "跳过")" } ?? "自动轮询训练室并按队列接力专精",
                tint: campaignStatus == "running" ? .green : (campaignStatus == "blocked" ? .orange : .purple)
            ) {
                LaPlumaBadge(
                    text: masteryStatusText(campaignStatus),
                    dotColor: campaignStatus == "running" ? .green : (campaignStatus == "blocked" ? .orange : .secondary),
                    tint: campaignStatus == "running" ? .green : (campaignStatus == "blocked" ? .orange : .secondary)
                )
            } bodyContent: {
                VStack(spacing: 10) {
                    HStack(spacing: 10) {
                        if campaignStatus == "running" {
                            Button("暂停") {
                                hapticTrigger.toggle()
                                Task {
                                    do {
                                        masteryStatus = try await appState.client.pauseMastery()
                                        appState.showToast("已暂停自动专精")
                                    } catch {
                                        appState.showToast("暂停失败：\(error.localizedDescription)", isError: true)
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                            .buttonStyle(.glass)

                            Button("停止") {
                                hapticTrigger.toggle()
                                Task {
                                    do {
                                        masteryStatus = try await appState.client.stopMastery()
                                        appState.showToast("已停止自动专精")
                                    } catch {
                                        appState.showToast("停止失败：\(error.localizedDescription)", isError: true)
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                            .buttonStyle(.glassProminent)
                            .tint(.red)
                        } else if ["paused", "blocked", "interrupted"].contains(campaignStatus) {
                            Button("恢复运行") {
                                hapticTrigger.toggle()
                                Task {
                                    do {
                                        masteryStatus = try await appState.client.resumeMastery()
                                        appState.showToast("已恢复自动专精")
                                    } catch {
                                        appState.showToast("恢复失败：\(error.localizedDescription)", isError: true)
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                            .buttonStyle(.glassProminent)

                            Button("停止") {
                                hapticTrigger.toggle()
                                Task {
                                    do {
                                        masteryStatus = try await appState.client.stopMastery()
                                        appState.showToast("已停止自动专精")
                                    } catch {
                                        appState.showToast("停止失败：\(error.localizedDescription)", isError: true)
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                            .buttonStyle(.glass)
                            .tint(.red)
                        } else {
                            Button {
                                hapticTrigger.toggle()
                                Task {
                                    do {
                                        masteryStatus = try await appState.client.startMastery()
                                        appState.showToast("自动专精已启动")
                                    } catch {
                                        appState.showToast(error.localizedDescription, isError: true)
                                    }
                                }
                            } label: {
                                Label("启动自动专精", systemImage: "play.fill")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 30)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(items.filter(\.enabled).isEmpty || masteryPreflight?.isReady == false)
                        }
                    }

                    HStack(spacing: 8) {
                        Button {
                            showAddMasterySheet = true
                        } label: {
                            Label("添加专精目标", systemImage: "plus")
                                .font(.system(size: 12.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 28)
                        }
                        .buttonStyle(.glass)

                        Button {
                            showMasterySettingsSheet = true
                        } label: {
                            Label("调度设置", systemImage: "slider.horizontal.3")
                                .font(.system(size: 12.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 28)
                        }
                        .buttonStyle(.glass)
                    }
                }
            }

            if items.isEmpty {
                LaPlumaCard {
                    VStack(spacing: 10) {
                        LaPlumaGlyphView(.mastery, size: 30)
                            .foregroundStyle(.purple)
                        Text("专精队列为空")
                            .font(.headline)
                        Text("添加已精二的干员与目标技能等级，系统会自动接力训练")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        Button("添加专精目标") { showAddMasterySheet = true }
                            .buttonStyle(.glassProminent)
                            .controlSize(.small)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 22)
                }
            } else {
                ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                    masteryItemCard(index: idx, item: item, total: items.count, allIDs: items.map(\.id))
                }
            }
        }
    }

    private func masteryItemCard(
        index: Int,
        item: MasteryQueueItem,
        total: Int,
        allIDs: [String]
    ) -> some View {
        let phaseTint = masteryPhaseColor(item.phase)
        return LaPlumaCard(cornerRadius: 18, padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 12) {
                    operatorAvatar(item.operatorId, fallback: item.operatorName)

                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(item.operatorName)
                                .font(.system(size: 15, weight: .bold))
                            LaPlumaBadge(text: "S\(item.skillIndex) · \(item.skillName)", tint: .purple)
                        }
                        HStack(spacing: 6) {
                            Text("M\(item.confirmedLevel) → M\(item.targetLevel)")
                                .font(.system(size: 12, weight: .bold, design: .monospaced))
                                .foregroundStyle(Color.accentColor)
                            Text("·")
                                .foregroundStyle(.tertiary)
                            Text(masteryPhaseText(item.phase))
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(phaseTint)
                        }
                    }

                    Spacer(minLength: 4)

                    Menu {
                        ForEach(1...3, id: \.self) { level in
                            Button {
                                Task {
                                    try? await appState.client.updateMasteryItem(id: item.id, targetLevel: level)
                                    await loadAll()
                                }
                            } label: {
                                Label(
                                    "目标设为专精 \(level)",
                                    systemImage: item.targetLevel == level ? "checkmark" : "sparkles"
                                )
                            }
                        }

                        Divider()

                        Button {
                            Task {
                                try? await appState.client.updateMasteryItem(id: item.id, enabled: !item.enabled)
                                await loadAll()
                            }
                        } label: {
                            Label(item.enabled ? "暂不执行" : "恢复启用", systemImage: item.enabled ? "pause.circle" : "play.circle")
                        }

                        Button {
                            Task { await moveMasteryItem(ids: allIDs, from: index, to: index - 1) }
                        } label: {
                            Label("上移", systemImage: "arrow.up")
                        }
                        .disabled(index == 0)

                        Button {
                            Task { await moveMasteryItem(ids: allIDs, from: index, to: index + 1) }
                        } label: {
                            Label("下移", systemImage: "arrow.down")
                        }
                        .disabled(index >= total - 1)

                        Divider()

                        Button(role: .destructive) {
                            Task {
                                try? await appState.client.removeMasteryItem(id: item.id)
                                await loadAll()
                            }
                        } label: {
                            Label("移除", systemImage: "trash")
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .frame(width: 30, height: 30)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Circle())
                    }
                }
                .opacity(item.enabled ? 1 : 0.52)

                if let blocked = item.blocked {
                    HStack(spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(.orange)
                        Text(blocked.message)
                            .font(.caption)
                            .foregroundStyle(.primary)
                            .lineLimit(2)
                        Spacer(minLength: 4)
                        Button("重试") {
                            Task {
                                do {
                                    _ = try await appState.client.retryMasteryItem(id: item.id)
                                    appState.showToast("已重新排队")
                                    await loadAll()
                                } catch {
                                    appState.showToast("重试失败：\(error.localizedDescription)", isError: true)
                                }
                            }
                        }
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Color.orange.opacity(0.18), in: Capsule())
                        .foregroundStyle(.orange)
                        .buttonStyle(.plain)
                    }
                    .padding(10)
                    .background(Color.orange.opacity(0.10), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                }
            }
        }
    }

    private func moveMasteryItem(ids: [String], from: Int, to: Int) async {
        guard ids.indices.contains(from), ids.indices.contains(to), from != to else { return }
        var reordered = ids
        let moved = reordered.remove(at: from)
        reordered.insert(moved, at: to)
        try? await appState.client.reorderMasteryItems(reordered)
        await loadAll()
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
        case "stopping": return "停止中"
        case "blocked": return "阻塞"
        case "completed": return "已完成"
        case "interrupted": return "已中断"
        default: return "待命"
        }
    }

    private func masteryPhaseText(_ raw: String) -> String {
        switch raw {
        case "queued": return "排队中"
        case "starting": return "启动训练中"
        case "running", "training": return "训练中"
        case "verifying": return "校验进度"
        case "blocked": return "阻塞"
        case "skipped": return "已跳过"
        case "completed": return "已完成"
        case "failed": return "失败"
        default: return raw
        }
    }

    private func masteryPhaseColor(_ raw: String) -> Color {
        switch raw {
        case "running", "training", "starting", "verifying": return .green
        case "blocked", "failed": return .orange
        case "completed": return .blue
        default: return .secondary
        }
    }

    private func loadAll() async {
        isLoading = true
        defer { isLoading = false }
        async let q = try? appState.client.fetchTrainingQueueFull()
        async let m = try? appState.client.fetchMasteryStatus()
        async let pf = try? appState.client.fetchMasteryPreflight()
        let (qRes, mRes, pfRes) = await (q, m, pf)
        if let qRes {
            trainingQueue = qRes.queue
            if let s = qRes.settings { trainingSettings = s }
        }
        if let mRes { masteryStatus = mRes }
        if let pfRes { masteryPreflight = pfRes }
    }

    private func moveTrainingItem(from: Int, to: Int) async {
        guard trainingQueue.indices.contains(from), trainingQueue.indices.contains(to), from != to else { return }
        let backup = trainingQueue
        let moved = trainingQueue.remove(at: from)
        trainingQueue.insert(moved, at: to)
        let orderedIDs = trainingQueue.map(\.operatorId)
        do {
            try await appState.client.reorderTrainingQueue(operatorIds: orderedIDs)
            appState.showToast("养成队列顺序已更新")
        } catch {
            trainingQueue = backup
            appState.showToast("排序失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func updateTrainingSettings(_ next: TrainingAutomationSettings) async {
        let prev = trainingSettings
        trainingSettings = next
        do {
            let saved = try await appState.client.updateTrainingSettings(next)
            trainingSettings = saved
        } catch {
            trainingSettings = prev
            appState.showToast("保存养成设置失败：\(error.localizedDescription)", isError: true)
        }
    }
}

// MARK: - Add Mastery Target Sheet

private struct AddMasteryTargetSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss
    let onAdded: () -> Void

    private enum StatusFilter: String, CaseIterable, Identifiable {
        case eligible = "可专精(精二)"
        case owned = "已拥有"
        case all = "全部干员"
        var id: String { rawValue }
        var apiValue: String {
            switch self {
            case .eligible: return "eligible"
            case .owned: return "owned"
            case .all: return "all"
            }
        }
    }

    @State private var filter: StatusFilter = .eligible
    @State private var searchText = ""
    @State private var candidates: [MasteryCandidate] = []
    @State private var selectedOperator: MasteryOperatorDetail?
    @State private var selectedSkillIndex = 3
    @State private var targetLevel = 3
    @State private var declaredLevel = 0
    @State private var isLoadingList = false
    @State private var isLoadingDetail = false
    @State private var isSubmitting = false

    private var filtered: [MasteryCandidate] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return candidates }
        return candidates.filter { $0.name.localizedCaseInsensitiveContains(q) || $0.profession.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if let detail = selectedOperator {
                        operatorSkillPicker(detail)
                    } else {
                        candidatePicker
                    }
                }
                .padding(16)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
            .navigationTitle(selectedOperator == nil ? "选择专精干员" : "选择技能与目标")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if selectedOperator != nil {
                        Button("返回") { selectedOperator = nil }
                    } else {
                        Button("关闭") { dismiss() }
                    }
                }
            }
            .task(id: filter) { await loadCatalog() }
        }
    }

    @ViewBuilder
    private var candidatePicker: some View {
        LaPlumaSegmentedBar(options: StatusFilter.allCases, selection: $filter, label: { $0.rawValue })

        LaPlumaTextField(label: "", placeholder: "搜索干员名称或职业", text: $searchText)

        if isLoadingList || isLoadingDetail {
            LaPlumaCard {
                ProgressView(isLoadingDetail ? "读取技能与材料…" : "加载干员列表…")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
            }
        } else if filtered.isEmpty {
            LaPlumaCard {
                Text("未找到匹配的干员")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
            }
        } else {
            LazyVStack(spacing: 8) {
                ForEach(Array(filtered.prefix(80))) { op in
                    Button {
                        guard op.eligible else { return }
                        Task { await selectCandidate(op) }
                    } label: {
                        LaPlumaCard(cornerRadius: 16, padding: 12) {
                            HStack(spacing: 12) {
                                if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: op.id) {
                                    AsyncImage(url: url) { phase in
                                        if let img = phase.image { img.resizable().scaledToFill() }
                                        else { RoundedRectangle(cornerRadius: 10).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                    }
                                    .frame(width: 40, height: 40)
                                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 5) {
                                        Text(op.name)
                                            .font(.system(size: 14.5, weight: .bold))
                                            .foregroundStyle(.primary)
                                        Text("\(op.rarity)★")
                                            .font(.caption2.bold())
                                            .foregroundStyle(.orange)
                                    }
                                    Text(op.eligible ? "\(op.profession) · 精\(op.currentElite) Lv.\(op.currentLevel)" : (op.disabledReason ?? "暂不满足专精条件"))
                                        .font(.caption)
                                        .foregroundStyle(op.eligible ? Color.secondary : Color.orange)
                                }
                                Spacer()
                                if op.eligible {
                                    Image(systemName: "chevron.right")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.tertiary)
                                }
                            }
                            .opacity(op.eligible ? 1 : 0.58)
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(!op.eligible)
                }
            }
        }
    }

    private func operatorSkillPicker(_ detail: MasteryOperatorDetail) -> some View {
        VStack(spacing: 14) {
            LaPlumaCard(cornerRadius: 18, padding: 14) {
                HStack(spacing: 12) {
                    if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: detail.id) {
                        AsyncImage(url: url) { phase in
                            if let img = phase.image { img.resizable().scaledToFill() }
                            else { RoundedRectangle(cornerRadius: 12).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                        }
                        .frame(width: 48, height: 48)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(detail.name)
                            .font(.system(size: 17, weight: .bold))
                        Text("\(detail.profession) · \(detail.rarity)★ · 精\(detail.currentElite) Lv.\(detail.currentLevel)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                }
            }

            LaPlumaSectionCard(icon: PrtsGlyph.mastery.assetName, title: "选择专精技能", tint: .purple) {
                VStack(spacing: 8) {
                    ForEach(detail.skills) { skill in
                        let selected = selectedSkillIndex == skill.index
                        Button {
                            selectedSkillIndex = skill.index
                        } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text("S\(skill.index) · \(skill.name)")
                                        .font(.system(size: 14, weight: .bold))
                                        .foregroundStyle(.primary)
                                    Spacer()
                                    Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                        .foregroundStyle(selected ? Color.accentColor : .secondary)
                                }
                                let nodes = skill.materialNodes(forDeclaredLevel: declaredLevel)
                                if !nodes.isEmpty {
                                    ScrollView(.horizontal, showsIndicators: false) {
                                        HStack(spacing: 6) {
                                            ForEach(nodes.prefix(4)) { mat in
                                                Text("\(mat.name) \(mat.have)/\(mat.needed)")
                                                    .font(.system(size: 10.5, weight: .medium))
                                                    .foregroundStyle(mat.stillNeeded > 0 ? .orange : .green)
                                                    .padding(.horizontal, 7)
                                                    .padding(.vertical, 3)
                                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                            }
                                        }
                                    }
                                }
                            }
                            .padding(11)
                            .background(
                                selected ? Color.accentColor.opacity(0.12) : LaPlumaPalette.cardMutedFill(colorScheme),
                                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .strokeBorder(selected ? Color.accentColor.opacity(0.45) : .clear, lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            LaPlumaSectionCard(icon: PrtsGlyph.target.assetName, title: "目标等级", tint: .accentColor) {
                VStack(spacing: 12) {
                    HStack(spacing: 8) {
                        ForEach(1...3, id: \.self) { level in
                            let active = targetLevel == level
                            Button("专精 \(level) (M\(level))") {
                                targetLevel = level
                                if declaredLevel >= level { declaredLevel = max(0, level - 1) }
                            }
                            .font(.system(size: 12.5, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .foregroundStyle(active ? .white : .secondary)
                            .buttonStyle(.plain)
                        }
                    }

                    LaPlumaPillStepper(title: "当前已知专精等级", value: $declaredLevel, range: 0...max(0, targetLevel - 1))

                    Button {
                        Task { await submit(detail: detail) }
                    } label: {
                        HStack(spacing: 6) {
                            if isSubmitting { ProgressView().tint(.white).scaleEffect(0.8) }
                            Text(isSubmitting ? "加入队列中…" : "加入专精队列")
                                .font(.system(size: 14, weight: .semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 32)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(isSubmitting)
                }
            }
        }
    }

    private func loadCatalog() async {
        isLoadingList = true
        defer { isLoadingList = false }
        if let resp = try? await appState.client.fetchMasteryCatalog(status: filter.apiValue) {
            candidates = resp.operators
        }
    }

    private func selectCandidate(_ op: MasteryCandidate) async {
        isLoadingDetail = true
        defer { isLoadingDetail = false }
        do {
            let detail = try await appState.client.fetchMasteryOperatorDetail(operatorId: op.id)
            selectedOperator = detail
            selectedSkillIndex = detail.skills.last?.index ?? 1
            targetLevel = 3
            declaredLevel = 0
        } catch {
            appState.showToast("读取技能失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func submit(detail: MasteryOperatorDetail) async {
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            try await appState.client.addMasteryItems([
                MasteryAddItemInput(
                    operatorId: detail.id,
                    skillIndex: selectedSkillIndex,
                    targetLevel: targetLevel,
                    declaredLevel: declaredLevel
                )
            ])
            appState.showToast("已将 \(detail.name) 加入专精队列")
            onAdded()
            dismiss()
        } catch {
            appState.showToast("添加失败：\(error.localizedDescription)", isError: true)
        }
    }
}

// MARK: - Mastery Settings Sheet

private struct MasterySettingsSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    @State private var settings: MasterySettings
    @State private var isSaving = false
    let onSaved: () -> Void

    init(initial: MasterySettings, onSaved: @escaping () -> Void) {
        _settings = State(initialValue: initial)
        self.onSaved = onSaved
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    LaPlumaSectionCard(
                        icon: "slider.horizontal.3",
                        title: "专精巡检与异常处理",
                        tint: .purple
                    ) {
                        VStack(alignment: .leading, spacing: 14) {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("训练室巡检间隔")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                Picker("巡检间隔", selection: $settings.probeIntervalMinutes) {
                                    Text("60 分钟").tag(60)
                                    Text("120 分钟").tag(120)
                                    Text("360 分钟").tag(360)
                                }
                                .pickerStyle(.segmented)
                            }

                            VStack(alignment: .leading, spacing: 6) {
                                Text("遇到材料不足 / 阻塞时")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                HStack(spacing: 8) {
                                    policyButton(value: "skip", title: "跳过并执行下一项")
                                    policyButton(value: "pause", title: "暂停整个队列")
                                }
                            }

                            LaPlumaToggleRow(title: "巡检前自动拉起游戏", isOn: $settings.autoStartGame)
                            LaPlumaToggleRow(title: "专精完成时发送通知", isOn: $settings.notifyOnComplete)
                            LaPlumaToggleRow(title: "专精阻塞时发送通知", isOn: $settings.notifyOnBlocked)

                            Button {
                                Task { await save() }
                            } label: {
                                HStack {
                                    if isSaving { ProgressView().tint(.white).scaleEffect(0.8) }
                                    Text(isSaving ? "保存中…" : "保存调度设置")
                                        .font(.system(size: 14, weight: .semibold))
                                }
                                .frame(maxWidth: .infinity)
                                .frame(height: 32)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(isSaving)
                        }
                    }
                }
                .padding(16)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
            .navigationTitle("自动专精设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
            }
        }
    }

    private func policyButton(value: String, title: String) -> some View {
        let active = settings.onItemBlocked == value
        return Button(title) {
            settings.onItemBlocked = value
        }
        .font(.system(size: 12, weight: .semibold))
        .frame(maxWidth: .infinity)
        .padding(.vertical, 9)
        .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .foregroundStyle(active ? .white : .secondary)
        .buttonStyle(.plain)
    }

    private func save() async {
        isSaving = true
        defer { isSaving = false }
        do {
            try await appState.client.updateMasterySettings(settings)
            appState.showToast("专精调度设置已保存")
            onSaved()
            dismiss()
        } catch {
            appState.showToast("保存失败：\(error.localizedDescription)", isError: true)
        }
    }
}

// MARK: - Add Elite 2 Training Operator Sheet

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
                    LaPlumaTextField(label: "", placeholder: "搜索干员名称", text: $searchText)

                    if isLoading {
                        ProgressView("加载干员列表…").padding(.vertical, 30)
                    } else {
                        LazyVStack(spacing: 8) {
                            ForEach(filtered.prefix(60)) { op in
                                LaPlumaCard(cornerRadius: 16, padding: 12) {
                                    HStack(spacing: 12) {
                                        if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: op.id) {
                                            AsyncImage(url: url) { phase in
                                                if let img = phase.image { img.resizable().scaledToFill() }
                                                else { RoundedRectangle(cornerRadius: 10).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                            }
                                            .frame(width: 40, height: 40)
                                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                        }
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(op.name).font(.system(size: 14.5, weight: .bold))
                                            Text("\(op.rarity)★ · 当前精\(op.currentElite ?? 0)")
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                        }
                                        Spacer()
                                        Button("加入") {
                                            Task {
                                                try? await appState.client.addToTrainingQueue(
                                                    operatorId: op.id,
                                                    currentElite: op.currentElite ?? 0,
                                                    targetElite: 2
                                                )
                                                appState.showToast("已加入养成队列：\(op.name)")
                                                onAdded()
                                                dismiss()
                                            }
                                        }
                                        .buttonStyle(.glassProminent)
                                        .controlSize(.small)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
            .navigationTitle("添加待培养干员")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
            }
            .task {
                isLoading = true
                defer { isLoading = false }
                operators = (try? await appState.client.fetchTrainingOperators()) ?? []
            }
        }
    }
}

// MARK: - Training Plan Sheet

private struct TrainingPlanSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    @State private var plan: TrainingPlanResponse?
    @State private var loadError: String?
    @State private var isLoading = false
    @State private var isApplying = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if isLoading {
                        LaPlumaCard {
                            ProgressView("计算最优刷图方案…")
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 32)
                        }
                    } else if let loadError {
                        LaPlumaCard {
                            VStack(spacing: 10) {
                                Text("规划生成失败：\(loadError)")
                                    .font(.caption)
                                    .foregroundStyle(.red)
                                    .multilineTextAlignment(.center)
                                Button("重试") { Task { await fetchPlan() } }
                                    .buttonStyle(.glass)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 20)
                        }
                    } else if let plan {
                        LaPlumaSectionCard(
                            icon: PrtsGlyph.mastery.assetName,
                            title: "刷图规划摘要",
                            subtitle: plan.estimatedTime ?? "按当前开放关卡优化",
                            tint: .accentColor
                        ) {
                            HStack(spacing: 12) {
                                statChip(title: "总理智", value: "\(plan.totalSanity ?? plan.summary?.totalSanity ?? 0)")
                                statChip(title: "今日可刷", value: "\(plan.openStages?.count ?? plan.summary?.openStageCount ?? plan.stages?.count ?? 0) 关")
                            }
                        }

                        if let warnings = plan.warnings, !warnings.isEmpty {
                            LaPlumaCard(cornerRadius: 14, padding: 12) {
                                VStack(alignment: .leading, spacing: 5) {
                                    ForEach(warnings, id: \.self) { w in
                                        Text("• \(w)")
                                            .font(.caption)
                                            .foregroundStyle(.orange)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }

                        let stages = plan.openStages ?? plan.stages ?? []
                        if !stages.isEmpty {
                            LaPlumaSectionCard(icon: PrtsGlyph.compass.assetName, title: "推荐刷取关卡", tint: .blue) {
                                VStack(spacing: 8) {
                                    ForEach(stages) { st in
                                        HStack {
                                            VStack(alignment: .leading, spacing: 2) {
                                                HStack(spacing: 6) {
                                                    Text(st.stage)
                                                        .font(.system(size: 14, weight: .bold, design: .rounded))
                                                    if let name = st.stageName, !name.isEmpty {
                                                        Text(name).font(.caption).foregroundStyle(.secondary)
                                                    }
                                                }
                                                if !st.materials.isEmpty {
                                                    Text(st.materials.map { "\($0.name) ×\($0.count)" }.joined(separator: " · "))
                                                        .font(.caption2)
                                                        .foregroundStyle(.secondary)
                                                        .lineLimit(1)
                                                }
                                            }
                                            Spacer()
                                            VStack(alignment: .trailing, spacing: 2) {
                                                Text("×\(st.resolvedTimes)")
                                                    .font(.system(size: 13, weight: .bold, design: .monospaced))
                                                    .foregroundStyle(Color.accentColor)
                                                if st.resolvedSanity > 0 {
                                                    Text("\(st.resolvedSanity) 理智")
                                                        .font(.caption2.monospacedDigit())
                                                        .foregroundStyle(.secondary)
                                                }
                                            }
                                        }
                                        .padding(10)
                                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                                    }
                                }
                            }

                            Button {
                                Task { await apply(plan) }
                            } label: {
                                HStack {
                                    if isApplying { ProgressView().tint(.white).scaleEffect(0.8) }
                                    Text(isApplying ? "应用中…" : "一键应用到今日自动化流程")
                                        .font(.system(size: 14, weight: .semibold))
                                }
                                .frame(maxWidth: .infinity)
                                .frame(height: 32)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(isApplying)
                        } else {
                            LaPlumaCard {
                                Text("当前所需材料已足够或今日无开放对应关卡")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 20)
                            }
                        }
                    }
                }
                .padding(16)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("刷图规划")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
            }
            .task { await fetchPlan() }
        }
    }

    private func fetchPlan() async {
        isLoading = true
        loadError = nil
        defer { isLoading = false }
        do {
            plan = try await appState.client.generateTrainingPlan()
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func statChip(title: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.system(size: 18, weight: .bold, design: .rounded)).monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func apply(_ plan: TrainingPlanResponse) async {
        isApplying = true
        defer { isApplying = false }
        do {
            _ = try await appState.client.applyTrainingPlan(plan)
            appState.showToast("刷图计划已应用到今日流程")
            dismiss()
        } catch {
            appState.showToast("应用失败：\(error.localizedDescription)", isError: true)
        }
    }
}
