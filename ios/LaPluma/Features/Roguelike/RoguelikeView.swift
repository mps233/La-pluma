import LaPlumaCore
import SwiftUI

struct RoguelikeView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum Mode: String, CaseIterable, Identifiable {
        case roguelike = "集成战略"
        case reclamation = "生息演算"
        var id: String { rawValue }
        var icon: String { self == .roguelike ? PrtsGlyph.roguelike.assetName : PrtsGlyph.compass.assetName }
    }

    private struct ThemeOption: Identifiable {
        let id: String
        let label: String
    }

    private let roguelikeThemes: [ThemeOption] = [
        .init(id: "Sarkaz", label: "萨卡兹"),
        .init(id: "Sami", label: "萨米"),
        .init(id: "Mizuki", label: "水月"),
        .init(id: "Phantom", label: "傀影"),
        .init(id: "JieGarden", label: "界园"),
        .init(id: "BlackFlow", label: "黑流树海"),
    ]

    private let reclamationThemes: [ThemeOption] = [
        .init(id: "Tales", label: "沙洲遗闻"),
        .init(id: "RelaunchAnchor", label: "重启锚点"),
    ]

    private let roguelikeModes: [(Int, String)] = [
        (0, "刷分 / 稳定通关"),
        (1, "刷源石锭投资"),
        (4, "凹开局奖励（烧水）"),
        (5, "刷坍缩范式（萨米）"),
    ]

    private let talesReclamationModes: [(Int, String)] = [
        (0, "沙洲：刷繁荣度"),
        (1, "沙洲：制作工具刷繁荣度"),
    ]

    private let relaunchReclamationModes: [(Int, String)] = [
        (16, "重启锚点：RA-1"),
        (32, "重启锚点：RA-15"),
        (48, "重启锚点：RA-4"),
    ]

    @State private var mode: Mode = .roguelike
    @State private var selectedTheme = "Sarkaz"
    @State private var runMode = 0
    @State private var squad = ""
    @State private var roles = "稳扎稳打"
    @State private var coreChar = ""
    @State private var startCount = ""
    @State private var difficulty = "-1"
    @State private var investmentEnabled = true
    @State private var stopWhenInvestmentFull = false
    @State private var stopAtMaxLevel = false
    @State private var useNonfriendSupport = false
    // Reclamation-specific params
    @State private var reclamationTheme = "Tales"
    @State private var reclamationMode = 1
    @State private var toolsToCraft = "荧光棒"
    @State private var clearStore = false
    @State private var incrementMode = 0
    @State private var numCraftBatches = 16
    @State private var configLoaded = false
    @State private var saveTask: Task<Void, Never>?
    @State private var taskStatus: TaskStatusSnapshot?
    @State private var isLaunching = false
    @State private var hapticTrigger = false

    private var activeThemes: [ThemeOption] {
        mode == .roguelike ? roguelikeThemes : reclamationThemes
    }

    private var activeSelectedTheme: String {
        mode == .roguelike ? selectedTheme : reclamationTheme
    }

    private var activeModes: [(Int, String)] {
        if mode == .roguelike { return roguelikeModes }
        return reclamationTheme == "RelaunchAnchor" ? relaunchReclamationModes : talesReclamationModes
    }

    private var activeRunMode: Int {
        mode == .roguelike ? runMode : reclamationMode
    }

    private var isRoguelikeRunning: Bool {
        guard taskStatus?.isRunning == true else { return false }
        let tt = taskStatus?.taskType?.lowercased() ?? ""
        return tt == "roguelike" || tt == "reclamation" || taskStatus?.roguelikeProgress != nil
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                LaPlumaSegmentedBar(
                    options: Mode.allCases,
                    selection: $mode,
                    label: { $0.rawValue },
                    icon: { $0.icon }
                )

                if let prog = taskStatus?.roguelikeProgress, isRoguelikeRunning {
                    liveProgressCard(prog)
                }

                // Theme Grid Card
                LaPlumaSectionCard(
                    icon: mode == .roguelike ? PrtsGlyph.roguelike.assetName : PrtsGlyph.compass.assetName,
                    title: "主题选择",
                    subtitle: mode == .roguelike ? "选择集成战略主题" : "选择生息演算剧本",
                    tint: .purple
                ) {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                        ForEach(activeThemes) { theme in
                            let active = activeSelectedTheme == theme.id
                            Button(theme.label) {
                                withAnimation(.spring(duration: 0.25)) {
                                    if mode == .roguelike {
                                        selectedTheme = theme.id
                                    } else {
                                        reclamationTheme = theme.id
                                        let valid = theme.id == "RelaunchAnchor" ? relaunchReclamationModes : talesReclamationModes
                                        if !valid.contains(where: { $0.0 == reclamationMode }) {
                                            reclamationMode = valid.first?.0 ?? 0
                                        }
                                    }
                                }
                                scheduleSaveConfig()
                            }
                            .font(.system(size: 13, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .strokeBorder(active ? Color.accentColor : LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                            )
                            .foregroundStyle(active ? .white : .primary)
                            .buttonStyle(.plain)
                        }
                    }
                }

                // Parameters Card
                LaPlumaSectionCard(
                    icon: "slider.horizontal.3",
                    title: "策略与参数",
                    subtitle: "自动记忆上次配置",
                    tint: .accentColor
                ) {
                    VStack(alignment: .leading, spacing: 12) {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("运行模式")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(.secondary)
                            VStack(spacing: 6) {
                                ForEach(activeModes, id: \.0) { val, title in
                                    let active = activeRunMode == val
                                    Button {
                                        if mode == .roguelike {
                                            runMode = val
                                        } else {
                                            reclamationMode = val
                                        }
                                        scheduleSaveConfig()
                                    } label: {
                                        HStack {
                                            Text(title)
                                                .font(.system(size: 13, weight: active ? .semibold : .medium))
                                            Spacer()
                                            if active {
                                                Image(systemName: "checkmark.circle.fill")
                                                    .foregroundStyle(Color.accentColor)
                                            }
                                        }
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 9)
                                        .background(
                                            active ? Color.accentColor.opacity(0.14) : LaPlumaPalette.cardMutedFill(colorScheme),
                                            in: RoundedRectangle(cornerRadius: 11, style: .continuous)
                                        )
                                        .foregroundStyle(active ? .primary : .secondary)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                        if mode == .roguelike {
                            HStack(spacing: 10) {
                                LaPlumaTextField(label: "开局核心干员", placeholder: "留空自动", text: $coreChar)
                                LaPlumaTextField(label: "起始分队", placeholder: "留空默认", text: $squad)
                            }
                            HStack(spacing: 10) {
                                LaPlumaTextField(label: "职业组", placeholder: "稳扎稳打", text: $roles)
                                LaPlumaTextField(label: "难度 (-1自动)", placeholder: "-1", text: $difficulty, keyboard: .numbersAndPunctuation)
                            }
                            LaPlumaTextField(label: "运行次数（留空无限）", placeholder: "无限", text: $startCount, keyboard: .numberPad)

                            Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)

                            LaPlumaToggleRow(title: "投资源石锭", isOn: $investmentEnabled)
                            LaPlumaToggleRow(title: "投资满后自动停止", isOn: $stopWhenInvestmentFull)
                            LaPlumaToggleRow(title: "等级满后自动停止", isOn: $stopAtMaxLevel)
                            LaPlumaToggleRow(title: "允许非好友助战", isOn: $useNonfriendSupport)
                        } else {
                            if reclamationTheme == "Tales" && reclamationMode == 1 {
                                LaPlumaTextField(label: "制作工具名称", placeholder: "荧光棒", text: $toolsToCraft)
                                LaPlumaPillStepper(title: "制作批次数量", value: $numCraftBatches, range: 1...64)
                                Picker("增减方式", selection: $incrementMode) {
                                    Text("点按").tag(0)
                                    Text("长按").tag(1)
                                }
                                .pickerStyle(.segmented)
                            }
                            LaPlumaToggleRow(title: "清空商店", isOn: $clearStore)
                        }
                    }
                }

                // Launch CTA
                if isRoguelikeRunning {
                    Button {
                        hapticTrigger.toggle()
                        Task {
                            await appState.stopCurrentTask()
                            taskStatus = try? await appState.client.fetchTaskStatus()
                        }
                    } label: {
                        Label("停止当前肉鸽任务", systemImage: "stop.fill")
                            .font(.system(size: 15, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 36)
                    }
                    .buttonStyle(.glassProminent)
                    .tint(.red)
                } else {
                    Button {
                        hapticTrigger.toggle()
                        Task { await startRoguelike() }
                    } label: {
                        HStack(spacing: 6) {
                            if isLaunching { ProgressView().tint(.white).scaleEffect(0.8) }
                            Label(isLaunching ? "启动中…" : "开始运行\(mode.rawValue)", systemImage: "play.fill")
                                .font(.system(size: 15, weight: .semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 36)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(isLaunching || !appState.serviceOnline)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .navigationTitle("集成战略")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await loadSavedConfig()
            while !Task.isCancelled {
                taskStatus = try? await appState.client.fetchTaskStatus()
                try? await Task.sleep(for: .seconds(taskStatus?.isRunning == true ? 2.5 : 8))
            }
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    private func liveProgressCard(_ prog: RoguelikeProgressInfo) -> some View {
        LaPlumaSectionCard(
            icon: PrtsGlyph.protocol.assetName,
            title: prog.theme ?? selectedTheme,
            subtitle: prog.lastEvent,
            tint: .green
        ) {
            LaPlumaBadge(text: "运行中", dotColor: .green, tint: .green)
        } bodyContent: {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                metricBox(label: "当前层/步", value: "\(prog.floor ?? 0) 层 · \(prog.step ?? 0) 步")
                metricBox(label: "本次投资", value: "\(prog.investmentCount ?? 0)\(prog.investmentTotal.map { " / \($0)" } ?? "")")
                metricBox(label: "已完成局数", value: "\(prog.runsCompleted ?? 0)")
                metricBox(label: "完成节点", value: "\(prog.completedNodes ?? 0)")
            }
        }
    }

    private func metricBox(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.system(size: 15, weight: .bold, design: .rounded)).monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func loadSavedConfig() async {
        defer { configLoaded = true }
        guard let cfg = try? await appState.client.loadRoguelikeConfig() else { return }
        if let savedTheme = cfg.taskInputs?["roguelike"], !savedTheme.isEmpty { selectedTheme = savedTheme }
        if let savedRecTheme = cfg.taskInputs?["reclamation"], !savedRecTheme.isEmpty { reclamationTheme = savedRecTheme }
        if let adv = cfg.advancedParams?["roguelike"] {
            if let m = adv["mode"]?.intValue { runMode = m }
            if let sq = adv["squad"]?.stringValue { squad = sq }
            if let r = adv["roles"]?.stringValue, !r.isEmpty { roles = r }
            if let c = adv["coreChar"]?.stringValue { coreChar = c }
            if let d = adv["difficulty"]?.stringValue { difficulty = d }
            if let sc = adv["startCount"]?.stringValue { startCount = sc }
            if let inv = adv["investmentEnabled"]?.boolValue { investmentEnabled = inv }
            if let sFull = adv["stopWhenInvestmentFull"]?.boolValue { stopWhenInvestmentFull = sFull }
            if let sMax = adv["stopAtMaxLevel"]?.boolValue { stopAtMaxLevel = sMax }
            if let nf = adv["useNonfriendSupport"]?.boolValue { useNonfriendSupport = nf }
        }
        if let recAdv = cfg.advancedParams?["reclamation"] {
            if let m = recAdv["mode"]?.intValue { reclamationMode = m }
            if let t = recAdv["toolsToCraft"]?.stringValue, !t.isEmpty { toolsToCraft = t }
            if let cs = recAdv["clearStore"]?.boolValue { clearStore = cs }
            if let inc = recAdv["incrementMode"]?.intValue { incrementMode = inc }
            if let batches = recAdv["numCraftBatches"]?.intValue, batches > 0 { numCraftBatches = batches }
        }
        let validRec = reclamationTheme == "RelaunchAnchor" ? relaunchReclamationModes : talesReclamationModes
        if !validRec.contains(where: { $0.0 == reclamationMode }) {
            reclamationMode = validRec.first?.0 ?? 0
        }
    }

    private func buildSavedConfigPayload() -> RoguelikeUserConfigPayload {
        RoguelikeUserConfigPayload(
            taskInputs: [
                "roguelike": selectedTheme,
                "reclamation": reclamationTheme,
            ],
            advancedParams: [
                "roguelike": [
                    "mode": .number(Double(runMode)),
                    "squad": .string(squad),
                    "roles": .string(roles),
                    "coreChar": .string(coreChar),
                    "difficulty": .string(difficulty),
                    "startCount": .string(startCount),
                    "investmentEnabled": .bool(investmentEnabled),
                    "stopWhenInvestmentFull": .bool(stopWhenInvestmentFull),
                    "stopAtMaxLevel": .bool(stopAtMaxLevel),
                    "useNonfriendSupport": .bool(useNonfriendSupport),
                ],
                "reclamation": [
                    "mode": .number(Double(reclamationMode)),
                    "toolsToCraft": .string(toolsToCraft),
                    "clearStore": .bool(clearStore),
                    "incrementMode": .number(Double(incrementMode)),
                    "numCraftBatches": .number(Double(numCraftBatches)),
                ],
            ]
        )
    }

    private func scheduleSaveConfig() {
        guard configLoaded else { return }
        let payload = buildSavedConfigPayload()
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            try? await appState.client.saveRoguelikeConfig(payload)
        }
    }

    private func startRoguelike() async {
        isLaunching = true
        defer { isLaunching = false }

        try? await appState.client.saveRoguelikeConfig(buildSavedConfigPayload())

        var params: [String: JSONValue] = [
            "theme": .string(activeSelectedTheme),
            "mode": .number(Double(activeRunMode)),
        ]
        if mode == .roguelike {
            params["roles"] = .string(roles.isEmpty ? "稳扎稳打" : roles)
            if !squad.isEmpty { params["squad"] = .string(squad) }
            if !coreChar.isEmpty { params["core_char"] = .string(coreChar) }
            if let diffNum = Int(difficulty) { params["difficulty"] = .number(Double(diffNum)) }
            if let cnt = Int(startCount), cnt > 0 { params["starts_count"] = .number(Double(cnt)) }
            params["investment_enabled"] = .bool(investmentEnabled)
            params["stop_when_investment_full"] = .bool(stopWhenInvestmentFull)
            params["stop_at_max_level"] = .bool(stopAtMaxLevel)
            params["use_nonfriend_support"] = .bool(useNonfriendSupport)
        } else {
            params["clear_store"] = .bool(clearStore)
            if reclamationTheme == "Tales" && reclamationMode == 1 {
                let tool = toolsToCraft.trimmingCharacters(in: .whitespacesAndNewlines)
                if !tool.isEmpty { params["tools_to_craft"] = .string(tool) }
                params["increment_mode"] = .number(Double(incrementMode))
                params["num_craft_batches"] = .number(Double(numCraftBatches))
            }
        }

        let cmd = mode == .roguelike ? "roguelike" : "reclamation"
        let typeName = mode == .roguelike ? "Roguelike" : "Reclamation"
        do {
            try await appState.client.runRoguelikeTask(command: cmd, name: mode.rawValue, type: typeName, params: params)
            appState.showToast("已启动\(mode.rawValue)（\(activeSelectedTheme)）")
            taskStatus = try? await appState.client.fetchTaskStatus()
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }
}
