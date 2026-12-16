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
    @State private var showWebTraining = false

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                Picker("模块", selection: $mode) {
                    ForEach(Mode.allCases) { m in
                        Text(m.rawValue).tag(m)
                    }
                }
                .pickerStyle(.segmented)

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
                    showWebTraining = true
                } label: {
                    Image(systemName: "plus.circle")
                }
                .accessibilityLabel("添加或规划养成")
            }
        }
        .task { await loadAll() }
        .sheet(isPresented: $showWebTraining) {
            EmbeddedWebTabView(title: "干员养成（规划）", path: "/app/training")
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
