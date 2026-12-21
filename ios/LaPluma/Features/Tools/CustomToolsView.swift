import LaPlumaCore
import SwiftUI

struct CustomToolsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @State private var tools: [CustomToolInfo] = []
    @State private var selectedToolID: String?
    @State private var isLoading = false
    @State private var loadError: String?
    @State private var runningID: String?
    @State private var useNormalToken = false
    @State private var blacklistText = ""
    @State private var strongholdMode = "badge"
    @State private var strongholdTarget = 3
    @State private var strongholdRuns = 60
    @State private var strongholdAttempts = 0
    @State private var dryRunPreview: String?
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
                    } else if let loadError, tools.isEmpty {
                        VStack(spacing: 8) {
                            Text("加载失败：\(loadError)")
                                .font(.caption)
                                .foregroundStyle(.red)
                            Button("重试") { Task { await loadTools() } }
                                .buttonStyle(.glass)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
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
                            if tool.id == "pixel-paint" {
                                HStack(spacing: 8) {
                                    Image(systemName: "info.circle.fill")
                                        .foregroundStyle(.orange)
                                    Text("24×24 像素画板需要在 Web 端绘制颜色分组后再执行。")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color.orange.opacity(0.10), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            } else if tool.id == "auto-raise-potential" {
                                LaPlumaToggleRow(title: "同时使用通用信物", isOn: $useNormalToken)
                            } else if tool.id == "event-shop-blacklist" {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text("商店黑名单物品（逗号或换行分隔，最多 100 项）")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                    TextField("家具零件\n芯片助剂", text: $blacklistText, axis: .vertical)
                                        .lineLimit(3...6)
                                        .font(.system(size: 13.5))
                                        .padding(10)
                                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                                }
                            } else if tool.id == "stronghold-protocol" {
                                VStack(alignment: .leading, spacing: 12) {
                                    Picker("运行模式", selection: $strongholdMode) {
                                        Text("刷策略角标（通关）").tag("badge")
                                        Text("刷等级分（放生速通）").tag("score")
                                    }
                                    .pickerStyle(.segmented)

                                    if strongholdMode == "badge" {
                                        Picker("角标目标", selection: $strongholdTarget) {
                                            Text("金色角标（3 次）").tag(3)
                                            Text("彩色角标（6 次）").tag(6)
                                        }
                                        .pickerStyle(.segmented)

                                        Stepper(value: $strongholdRuns, in: 1...999, step: 5) {
                                            HStack {
                                                Text("目标通关次数")
                                                    .font(.system(size: 13.5))
                                                Spacer()
                                                Text("\(strongholdRuns) 次")
                                                    .font(.system(size: 13.5, weight: .semibold).monospacedDigit())
                                                    .foregroundStyle(.secondary)
                                            }
                                        }

                                        Stepper(value: $strongholdAttempts, in: 0...999, step: 5) {
                                            HStack {
                                                Text("最大尝试次数")
                                                    .font(.system(size: 13.5))
                                                Spacer()
                                                Text(strongholdAttempts == 0 ? "不限" : "\(strongholdAttempts) 次")
                                                    .font(.system(size: 13.5, weight: .semibold).monospacedDigit())
                                                    .foregroundStyle(.secondary)
                                            }
                                        }
                                    }

                                    Text("第 3 期「规程」：请在游戏内进入卫戍协议「极速模拟」界面并确认使用默认装扮后再启动。")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            } else {
                                Text("该工具无需额外参数，可直接干跑检查或执行。")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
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
                                .disabled(runningID != nil || tool.id == "pixel-paint")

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
                                .disabled(runningID != nil || !appState.serviceOnline || tool.id == "pixel-paint")
                            }

                            if let dryRunPreview {
                                VStack(alignment: .leading, spacing: 6) {
                                    HStack {
                                        Text("干跑计划输出")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(.secondary)
                                        Spacer()
                                        Button("清除") { self.dryRunPreview = nil }
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(.secondary)
                                            .buttonStyle(.plain)
                                    }
                                    Text(dryRunPreview)
                                        .font(.system(size: 11, design: .monospaced))
                                        .textSelection(.enabled)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(10)
                                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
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
        case "stronghold-protocol": return "shield.lefthalf.filled"
        default: return PrtsGlyph.tools.assetName
        }
    }

    private func loadTools() async {
        isLoading = true
        loadError = nil
        defer { isLoading = false }
        do {
            let list = try await appState.client.listCustomTools()
            tools = list
            if selectedToolID == nil { selectedToolID = list.first?.id }
        } catch {
            loadError = error.localizedDescription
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
        } else if tool.id == "stronghold-protocol" {
            params["mode"] = .string(strongholdMode)
            if strongholdMode == "badge" {
                params["theme"] = .string("Regulation")
                params["target"] = .number(Double(strongholdTarget))
                params["runs"] = .number(Double(strongholdRuns))
                params["attempts"] = .number(Double(strongholdAttempts))
            }
        }
        do {
            let result = try await appState.client.runCustomTool(toolId: tool.id, params: params, dryRun: dryRun)
            if dryRun {
                let encoder = JSONEncoder()
                encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
                if let data = try? encoder.encode(result), let text = String(data: data, encoding: .utf8) {
                    dryRunPreview = text
                }
                appState.showToast("「\(tool.name)」干跑检查完成")
            } else {
                dryRunPreview = nil
                appState.showToast("已开始执行「\(tool.name)」")
            }
        } catch {
            appState.showToast("执行失败：\(error.localizedDescription)", isError: true)
        }
    }
}
