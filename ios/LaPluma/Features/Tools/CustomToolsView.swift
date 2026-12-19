import LaPlumaCore
import SwiftUI

struct CustomToolsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @State private var tools: [CustomToolInfo] = []
    @State private var selectedToolID: String?
    @State private var isLoading = false
    @State private var runningID: String?
    @State private var useNormalToken = false
    @State private var blacklistText = ""
    @State private var hapticTrigger = false

    private var selectedTool: CustomToolInfo? {
        tools.first(where: { $0.id == selectedToolID }) ?? tools.first
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                // Recognition Quick Cards
                LaPlumaSectionCard(
                    icon: PrtsGlyph.operatorDossier.assetName,
                    title: "数据识别工具",
                    subtitle: "扫描游戏仓库材料与干员练度供养成规划使用",
                    tint: .blue
                ) {
                    HStack(spacing: 10) {
                        recognitionTile(id: "depot", title: "仓库识别", icon: PrtsGlyph.packageBox.assetName, tint: .blue) {
                            try await appState.client.runDepotRecognition()
                        }
                        recognitionTile(id: "operbox", title: "干员识别", icon: PrtsGlyph.operatorDossier.assetName, tint: .purple) {
                            try await appState.client.runOperBoxRecognition()
                        }
                    }
                }

                // Built-in Tools Selector Grid (matching Web CustomTools)
                LaPlumaSectionCard(
                    icon: PrtsGlyph.tools.assetName,
                    title: "扩展小工具",
                    subtitle: "选择工具后在下方调整参数并运行",
                    tint: .accentColor
                ) {
                    if isLoading && tools.isEmpty {
                        ProgressView("加载工具列表…").frame(maxWidth: .infinity).padding(.vertical, 20)
                    } else if tools.isEmpty {
                        Text("服务端暂无可用自定义工具").font(.caption).foregroundStyle(.secondary)
                    } else {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                            ForEach(tools) { tool in
                                let active = selectedTool?.id == tool.id
                                let toolIcon = iconName(for: tool.id)
                                Button {
                                    withAnimation(.spring(duration: 0.25)) { selectedToolID = tool.id }
                                } label: {
                                    VStack(alignment: .leading, spacing: 6) {
                                        LaPlumaGlyphView(toolIcon, size: toolIcon.hasPrefix("prts-") ? 18 : 16, weight: .semibold)
                                            .foregroundStyle(active ? .white : Color.accentColor)
                                            .frame(width: 32, height: 32)
                                            .background(active ? Color.accentColor : Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                        Text(tool.name)
                                            .font(.system(size: 13.5, weight: .bold))
                                            .lineLimit(1)
                                        Text(tool.description)
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(2)
                                    }
                                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                                    .padding(11)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                                            .strokeBorder(active ? Color.accentColor : LaPlumaPalette.cardBorder(colorScheme), lineWidth: active ? 1.5 : 1)
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                // Active Tool Detail & Execution Card
                if let tool = selectedTool {
                    LaPlumaSectionCard(
                        icon: iconName(for: tool.id),
                        title: tool.name,
                        subtitle: tool.description,
                        tint: .accentColor
                    ) {
                        VStack(alignment: .leading, spacing: 12) {
                            if tool.id == "auto-raise-potential" {
                                LaPlumaToggleRow(title: "同时使用通用信物", isOn: $useNormalToken)
                            } else if tool.id == "event-shop-blacklist" {
                                LaPlumaTextField(label: "商店黑名单物品（逗号或换行分隔）", placeholder: "家具零件, 芯片助剂", text: $blacklistText)
                            }

                            HStack(spacing: 10) {
                                Button {
                                    hapticTrigger.toggle()
                                    Task { await run(tool: tool, dryRun: true) }
                                } label: {
                                    Text("干跑检查")
                                        .font(.system(size: 13, weight: .semibold))
                                        .frame(maxWidth: .infinity)
                                        .frame(height: 30)
                                }
                                .buttonStyle(.glass)
                                .disabled(runningID != nil)

                                Button {
                                    hapticTrigger.toggle()
                                    Task { await run(tool: tool, dryRun: false) }
                                } label: {
                                    HStack(spacing: 5) {
                                        if runningID == tool.id { ProgressView().tint(.white).scaleEffect(0.75) }
                                        Text(runningID == tool.id ? "运行中…" : "立即执行")
                                            .font(.system(size: 13, weight: .semibold))
                                    }
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 30)
                                }
                                .buttonStyle(.glassProminent)
                                .disabled(runningID != nil || !appState.serviceOnline)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .refreshable { await loadTools() }
        .navigationTitle("小工具")
        .navigationBarTitleDisplayMode(.inline)
        .task { await loadTools() }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    private func recognitionTile(id: String, title: String, icon: String, tint: Color, action: @escaping () async throws -> Void) -> some View {
        Button {
            hapticTrigger.toggle()
            Task {
                runningID = id
                defer { runningID = nil }
                do {
                    try await action()
                    appState.showToast("已启动\(title)")
                } catch {
                    appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
                }
            }
        } label: {
            VStack(spacing: 8) {
                if runningID == id {
                    ProgressView().frame(height: 28)
                } else {
                    LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 22 : 20, weight: .semibold)
                        .foregroundStyle(tint)
                        .frame(width: 40, height: 40)
                        .background(tint.opacity(0.15), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                Text(title).font(.system(size: 13.5, weight: .bold))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 15, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 15, style: .continuous).strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(runningID != nil || !appState.serviceOnline)
    }

    private func iconName(for id: String) -> String {
        switch id {
        case "pixel-paint": return "paintbrush.fill"
        case "auto-raise-potential": return PrtsGlyph.mastery.assetName
        case "material-synthesis": return PrtsGlyph.sanity.assetName
        case "cursed-relic": return PrtsGlyph.crown.assetName
        case "event-shop-blacklist": return PrtsGlyph.storeCart.assetName
        default: return PrtsGlyph.tools.assetName
        }
    }

    private func loadTools() async {
        isLoading = true
        defer { isLoading = false }
        if let list = try? await appState.client.listCustomTools() {
            tools = list
            if selectedToolID == nil { selectedToolID = list.first?.id }
        }
    }

    private func run(tool: CustomToolInfo, dryRun: Bool) async {
        runningID = tool.id
        defer { runningID = nil }
        var params: [String: JSONValue] = [:]
        if tool.id == "auto-raise-potential" {
            params["use_normal_token"] = .bool(useNormalToken)
        } else if tool.id == "event-shop-blacklist" {
            let items = blacklistText
                .split { $0 == "\n" || $0 == "," || $0 == "，" }
                .map { String($0).trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
            params["blacklist"] = .array(items.map { .string($0) })
        }
        do {
            try await appState.client.runCustomTool(toolId: tool.id, params: params, dryRun: dryRun)
            appState.showToast(dryRun ? "「\(tool.name)」参数检查通过" : "已开始执行「\(tool.name)」")
        } catch {
            appState.showToast("执行失败：\(error.localizedDescription)", isError: true)
        }
    }
}
