import LaPlumaCore
import SwiftUI

struct CustomToolsView: View {
    @Environment(AppState.self) private var appState
    @State private var tools: [CustomToolInfo] = []
    @State private var isLoading = false
    @State private var runningID: String?
    @State private var useNormalToken = false
    @State private var blacklistText = ""
    @State private var hapticTrigger = false

    var body: some View {
        List {
            Section("数据识别快捷工具") {
                quickActionRow(
                    id: "depot",
                    title: "仓库材料识别",
                    subtitle: "扫描游戏内仓库并更新养成材料库存",
                    icon: "shippingbox.fill",
                    tint: .blue
                ) {
                    try await appState.client.runDepotRecognition()
                }

                quickActionRow(
                    id: "operbox",
                    title: "干员练度识别",
                    subtitle: "扫描已拥有干员精英化与专精等级",
                    icon: "person.3.fill",
                    tint: .purple
                ) {
                    try await appState.client.runOperBoxRecognition()
                }
            }

            Section("内置扩展工具") {
                if isLoading && tools.isEmpty {
                    HStack {
                        Spacer()
                        ProgressView("加载工具列表…")
                        Spacer()
                    }
                    .padding(.vertical, 16)
                } else if tools.isEmpty {
                    Text("服务端暂无可用自定义工具")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(tools) { tool in
                        toolRow(tool)
                    }
                }
            }
        }
        .refreshable { await loadTools() }
        .navigationTitle("小工具")
        .navigationBarTitleDisplayMode(.inline)
        .task { await loadTools() }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    private func quickActionRow(
        id: String,
        title: String,
        subtitle: String,
        icon: String,
        tint: Color,
        action: @escaping () async throws -> Void
    ) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 34, height: 34)
                .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(subtitle).font(.caption).foregroundStyle(.secondary)
            }

            Spacer()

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
                if runningID == id {
                    ProgressView().scaleEffect(0.75)
                } else {
                    Text("运行").font(.caption.weight(.semibold))
                }
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.small)
            .disabled(runningID != nil || !appState.serviceOnline)
        }
        .padding(.vertical, 3)
    }

    private func toolRow(_ tool: CustomToolInfo) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Image(systemName: iconName(for: tool.id))
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 34, height: 34)
                    .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                VStack(alignment: .leading, spacing: 2) {
                    Text(tool.name).font(.subheadline.weight(.semibold))
                    Text(tool.description)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
                Spacer()
            }

            if tool.id == "auto-raise-potential" {
                Toggle("同时使用通用信物", isOn: $useNormalToken)
                    .font(.caption)
            } else if tool.id == "event-shop-blacklist" {
                TextField("黑名单物品（换行或逗号分隔）", text: $blacklistText)
                    .font(.caption)
                    .textFieldStyle(.roundedBorder)
            }

            HStack(spacing: 10) {
                Button("干跑检查") {
                    hapticTrigger.toggle()
                    Task { await run(tool: tool, dryRun: true) }
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(runningID != nil)

                Button("立即执行") {
                    hapticTrigger.toggle()
                    Task { await run(tool: tool, dryRun: false) }
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(runningID != nil || !appState.serviceOnline)

                if runningID == tool.id {
                    ProgressView().scaleEffect(0.75)
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func iconName(for id: String) -> String {
        switch id {
        case "pixel-paint": return "paintbrush.fill"
        case "auto-raise-potential": return "sparkles"
        case "material-synthesis": return "flask.fill"
        case "cursed-relic": return "crown.fill"
        case "event-shop-blacklist": return "bag.fill"
        default: return "wrench.and.screwdriver.fill"
        }
    }

    private func loadTools() async {
        isLoading = true
        defer { isLoading = false }
        if let list = try? await appState.client.listCustomTools() {
            tools = list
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
