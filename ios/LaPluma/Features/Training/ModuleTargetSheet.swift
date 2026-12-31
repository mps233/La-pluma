import LaPlumaCore
import SwiftUI

/// Renders the official Arknights module branch-type glyph (e.g. `cru-x`) alongside its
/// type letter (`X`/`Y`/`Δ`), tinted cleanly for both light and dark modes.
struct ModuleTypeGlyphView: View {
    let typeIcon: String?
    let typeLabel: String
    var typeCode: String? = nil
    var level: Int? = nil
    let baseURL: URL
    var tint: Color = .accentColor
    var height: CGFloat = 13

    var body: some View {
        HStack(spacing: height >= 13 ? 3.5 : 2) {
            if let url = LaPlumaClient.moduleTypeIconURL(baseURL: baseURL, typeIcon: typeIcon) {
                AsyncImage(url: url) { phase in
                    if let img = phase.image {
                        img
                            .renderingMode(.template)
                            .resizable()
                            .scaledToFit()
                            .foregroundStyle(tint)
                            .frame(height: height)
                    }
                }
            }
            HStack(spacing: 1.5) {
                if let code = typeCode?.trimmingCharacters(in: .whitespacesAndNewlines), !code.isEmpty {
                    Text(code)
                        .font(.system(size: max(8.5, height * 0.72), weight: .semibold, design: .rounded))
                        .foregroundStyle(tint.opacity(0.78))
                }
                Text(levelText)
                    .font(.system(size: max(9, height * 0.8), weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(tint)
            }
            .lineLimit(1)
        }
        .fixedSize()
    }

    private var levelText: String {
        if let level, level > 0 {
            return "\(typeLabel)\(level)"
        }
        return typeLabel
    }
}

struct ModuleTargetSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    let candidate: ModuleOperatorCandidate
    let queuedItems: [ModuleQueueItem]
    let onQueueUpdated: (ModuleQueueResponse) -> Void

    @State private var targetDrafts: [String: Int] = [:]
    @State private var submittingModuleID: String?

    private var queuedByModuleID: [String: ModuleQueueItem] {
        Dictionary(uniqueKeysWithValues: queuedItems.map { ($0.moduleId, $0) })
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    operatorSummaryHeader

                    ForEach(candidate.modules) { mod in
                        moduleCard(mod)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 28)
            }
            .scrollIndicators(.never)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("\(candidate.name) · 模组规划")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
        .onAppear {
            var drafts: [String: Int] = [:]
            for mod in candidate.modules {
                if let existing = queuedByModuleID[mod.id] {
                    drafts[mod.id] = existing.targetLevel
                } else {
                    drafts[mod.id] = min(mod.maxLevel, max(mod.currentLevel + 1, mod.maxLevel))
                }
            }
            targetDrafts = drafts
        }
    }

    private var operatorSummaryHeader: some View {
        LaPlumaCard(cornerRadius: 16, padding: 12) {
            HStack(spacing: 12) {
                if let url = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: candidate.id) {
                    AsyncImage(url: url) { phase in
                        if let img = phase.image {
                            img.resizable().scaledToFill()
                        } else {
                            avatarPlaceholder
                        }
                    }
                    .frame(width: 44, height: 44)
                    .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                } else {
                    avatarPlaceholder
                }

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(candidate.name)
                            .font(.headline)
                        Text("\(candidate.rarity)★")
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    HStack(spacing: 6) {
                        Text("精\(candidate.currentElite) Lv.\(candidate.currentLevel)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                        if candidate.currentFavor > 0 {
                            Text("· 信赖 \(candidate.currentFavor)%")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                Spacer()
                LaPlumaBadge(
                    text: "已解锁 \(candidate.unlockedCount)/\(candidate.totalModules)",
                    tint: candidate.unlockedCount > 0 ? .accentColor : .secondary
                )
            }
        }
    }

    private var avatarPlaceholder: some View {
        RoundedRectangle(cornerRadius: 11, style: .continuous)
            .fill(LaPlumaPalette.cardMutedFill(colorScheme))
            .frame(width: 44, height: 44)
            .overlay(
                Text(String(candidate.name.prefix(1)))
                    .font(.subheadline.bold())
                    .foregroundStyle(.secondary)
            )
    }

    private func moduleCard(_ mod: OperatorModuleInfo) -> some View {
        let existing = queuedByModuleID[mod.id]
        let isMaxed = mod.currentLevel >= mod.maxLevel
        let choices = (1...max(1, mod.maxLevel)).filter { $0 > mod.currentLevel }
        let selectedTarget = max(mod.currentLevel + 1, min(mod.maxLevel, targetDrafts[mod.id] ?? mod.maxLevel))
        let cost = aggregateCost(mod: mod, targetLevel: selectedTarget)
        let isSubmitting = submittingModuleID == mod.id

        return LaPlumaCard(cornerRadius: 18, padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 8) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            ModuleTypeGlyphView(
                                typeIcon: mod.typeIcon,
                                typeLabel: mod.typeLabel,
                                typeCode: mod.typeName1,
                                baseURL: appState.baseURL,
                                tint: .accentColor,
                                height: 14
                            )
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(Color.accentColor.opacity(colorScheme == .dark ? 0.18 : 0.12), in: Capsule())
                            .fixedSize()
                            Text(mod.name)
                                .font(.subheadline.weight(.bold))
                            LaPlumaBadge(
                                text: Self.levelText(mod.currentLevel),
                                tint: mod.currentLevel >= 3 ? .green : (mod.currentLevel > 0 ? .blue : .secondary)
                            )
                            if mod.equipped {
                                LaPlumaBadge(text: "已装备", tint: .green)
                            }
                        }

                        HStack(spacing: 6) {
                            Text("解锁前置：精\(mod.unlockEvolvePhase) Lv.\(mod.unlockLevel)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Text("·")
                                .foregroundStyle(.tertiary)
                            Text(mod.unlockReady ? "前置练度已达成" : "前置练度未达成")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(mod.unlockReady ? Color.green : Color.orange)
                        }
                    }

                    Spacer(minLength: 8)

                    if isMaxed {
                        LaPlumaBadge(text: "已满 3 级", tint: .green)
                    } else {
                        Button {
                            Task { await submit(mod: mod, targetLevel: selectedTarget, isUpdate: existing != nil) }
                        } label: {
                            HStack(spacing: 5) {
                                if isSubmitting {
                                    ProgressView().controlSize(.small)
                                }
                                Text(existing != nil ? "更新至 Lv.\(selectedTarget)" : "加入队列 (Lv.\(selectedTarget))")
                                    .font(.caption.weight(.semibold))
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(isSubmitting)
                    }
                }

                if !isMaxed && choices.count > 1 {
                    HStack(spacing: 6) {
                        Text("目标等级")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        ForEach(choices, id: \.self) { lvl in
                            let active = selectedTarget == lvl
                            Button("Lv.\(lvl)") {
                                targetDrafts[mod.id] = lvl
                            }
                            .buttonStyle(.plain)
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(
                                active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme),
                                in: Capsule()
                            )
                            .foregroundStyle(active ? Color.white : Color.secondary)
                        }
                    }
                }

                if !mod.missions.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("解锁任务")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.primary)
                            Spacer()
                            Text(mod.locked ? "森空岛暂不返回任务中间进度，解锁后自动标为已完成" : "已解锁 · 任务已完成")
                                .font(.caption2)
                                .foregroundStyle(mod.locked ? AnyShapeStyle(.tertiary) : AnyShapeStyle(Color.green))
                        }
                        ForEach(Array(mod.missions.enumerated()), id: \.element.id) { idx, ms in
                            HStack(alignment: .top, spacing: 6) {
                                Text("\(idx + 1). \(ms.desc)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                if let code = ms.jumpStageCode, !code.isEmpty {
                                    LaPlumaBadge(text: code, tint: .accentColor)
                                }
                                LaPlumaBadge(
                                    text: ms.isCompleted ? "已完成" : "待完成",
                                    tint: ms.isCompleted ? .green : .secondary
                                )
                            }
                        }
                    }
                    .padding(10)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }

                if !isMaxed && (!cost.materials.isEmpty || cost.lmd > 0) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("\(Self.levelText(mod.currentLevel)) → Lv.\(selectedTarget) 消耗")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        FlowPillWrap(items: cost.pills) { pill in
                            Text(pill.label)
                                .font(.caption2.weight(.medium).monospacedDigit())
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3.5)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                        }
                    }
                }
            }
        }
    }

    private struct CostPill: Identifiable {
        let id: String
        let label: String
    }

    private func aggregateCost(mod: OperatorModuleInfo, targetLevel: Int) -> (lmd: Int, materials: [ModuleMaterialCost], pills: [CostPill]) {
        var lmd = 0
        var order: [String] = []
        var counts: [String: (name: String, count: Int)] = [:]
        for lvl in mod.levels where lvl.level > mod.currentLevel && lvl.level <= targetLevel {
            lmd += lvl.lmd
            for m in lvl.materials {
                if let prev = counts[m.id] {
                    counts[m.id] = (prev.name, prev.count + m.count)
                } else {
                    order.append(m.id)
                    counts[m.id] = (m.name, m.count)
                }
            }
        }
        let pills: [CostPill] = order.compactMap { id in
            guard let item = counts[id] else { return nil }
            return CostPill(id: id, label: "\(item.name) ×\(item.count)")
        } + (lmd > 0 ? [CostPill(id: "4001", label: "龙门币 ×\(lmd.formatted())")] : [])
        return (lmd, [], pills)
    }

    private func submit(mod: OperatorModuleInfo, targetLevel: Int, isUpdate: Bool) async {
        submittingModuleID = mod.id
        defer { submittingModuleID = nil }
        do {
            let key = "\(candidate.id):\(mod.id)"
            let updated: ModuleQueueResponse
            if isUpdate {
                updated = try await appState.client.updateModuleQueueTarget(id: key, targetLevel: targetLevel)
            } else {
                updated = try await appState.client.addModuleQueueItem(
                    operatorId: candidate.id,
                    moduleId: mod.id,
                    targetLevel: targetLevel
                )
            }
            onQueueUpdated(updated)
            let suffix = updated.smartStageCount > 0 ? "，已自动同步 \(updated.smartStageCount) 个刷取关卡" : ""
            appState.showToast("已加入「\(candidate.name) · \(mod.typeLabel)模组」Lv.\(targetLevel)\(suffix)")
        } catch {
            appState.showToast("加入模组队列失败：\(error.localizedDescription)", isError: true)
        }
    }

    private static func levelText(_ level: Int) -> String {
        switch level {
        case ...0: return "未解锁"
        case 1: return "Lv.1"
        case 2: return "Lv.2"
        default: return "Lv.3"
        }
    }
}
