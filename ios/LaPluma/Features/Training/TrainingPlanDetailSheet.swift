import LaPlumaCore
import SwiftUI

struct TrainingPlanDetailSheet: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    let plan: TrainingPlanResponse

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if let warnings = plan.warnings, !warnings.isEmpty {
                        LaPlumaCard(cornerRadius: 16, padding: 12) {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("注意事项")
                                    .font(.caption.bold())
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

                    let allStages = plan.stages ?? []
                    let closedStages = plan.closedStages ?? allStages.filter { $0.isOpen == false }
                    let openStages = plan.openStages ?? allStages.filter { $0.isOpen != false }

                    if !closedStages.isEmpty {
                        LaPlumaSectionCard(
                            icon: "calendar.badge.clock",
                            title: "今日未开放关卡",
                            subtitle: "以下 \(closedStages.count) 个关卡今日暂未开放",
                            tint: .orange
                        ) {
                            #if os(macOS)
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                                ForEach(closedStages) { st in
                                    stageTile(st, closed: true)
                                }
                            }
                            #else
                            VStack(spacing: 8) {
                                ForEach(closedStages) { st in
                                    stageTile(st, closed: true)
                                }
                            }
                            #endif
                        }
                    }

                    if let tree = plan.synthesisTree, !tree.isEmpty {
                        LaPlumaSectionCard(
                            icon: "square.stack.3d.up",
                            title: "材料合成拆解",
                            subtitle: "共 \(tree.count) 项缺口材料",
                            tint: .accentColor
                        ) {
                            VStack(spacing: 8) {
                                ForEach(tree) { node in
                                    materialTreeRow(node, depth: 0)
                                }
                            }
                        }
                    } else if let mats = plan.materialHierarchy?.filter({ ($0.stillNeeded ?? 0) > 0 }), !mats.isEmpty {
                        LaPlumaSectionCard(
                            icon: "shippingbox",
                            title: "材料缺口",
                            subtitle: "共 \(mats.count) 种待刷材料",
                            tint: .accentColor
                        ) {
                            VStack(spacing: 8) {
                                ForEach(mats) { node in
                                    materialTreeRow(node, depth: 0)
                                }
                            }
                        }
                    }

                    if !openStages.isEmpty {
                        LaPlumaSectionCard(
                            icon: PrtsGlyph.target.assetName,
                            title: "完整刷取关卡列表",
                            subtitle: "约消耗 \(plan.totalSanity ?? 0) 理智\(plan.estimatedTime.map { " · \($0)" } ?? "")",
                            tint: .accentColor
                        ) {
                            #if os(macOS)
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                                ForEach(openStages) { st in
                                    stageTile(st, closed: false)
                                }
                            }
                            #else
                            VStack(spacing: 8) {
                                ForEach(openStages) { st in
                                    stageTile(st, closed: false)
                                }
                            }
                            #endif
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 28)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("材料与完整详情")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
    }

    private func stageTile(_ st: TrainingPlanStage, closed: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(st.stage)
                    .font(.subheadline.bold())
                    .foregroundStyle(closed ? Color.orange : Color.accentColor)
                if closed {
                    LaPlumaBadge(text: "今日未开放", tint: .orange)
                }
                Spacer()
                Text("×\(st.resolvedTimes) · \(st.resolvedSanity) 理智")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            if !st.materials.isEmpty {
                Text(st.materials.map { "\($0.name) ×\($0.count)" }.joined(separator: "、"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 11))
    }

    private func materialTreeRow(_ node: TrainingMaterialNode, depth: Int) -> AnyView {
        let still = node.stillNeeded ?? 0
        let have = node.have ?? 0
        let needed = node.needed ?? node.count ?? still
        let children = node.children ?? []

        return AnyView(
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text(node.name)
                        .font(depth == 0 ? .subheadline.weight(.semibold) : .caption.weight(.medium))
                        .foregroundStyle(.primary)
                    if !children.isEmpty {
                        LaPlumaBadge(text: "需合成", tint: .accentColor)
                    }
                    Spacer()
                    Text("\(have) / \(needed)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    if still > 0 {
                        LaPlumaBadge(text: depth == 0 && !children.isEmpty ? "还需合成 \(still)" : "-\(still)", tint: .orange)
                    } else {
                        LaPlumaBadge(text: "已集齐", tint: .green)
                    }
                }
                if !children.isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(children) { child in
                            materialTreeRow(child, depth: depth + 1)
                        }
                    }
                    .padding(.leading, 12)
                }
            }
            .padding(depth == 0 ? 10 : 6)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .background(
                depth == 0 ? LaPlumaPalette.cardMutedFill(colorScheme) : Color.clear,
                in: RoundedRectangle(cornerRadius: 11, style: .continuous)
            )
        )
    }
}
