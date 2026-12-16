import LaPlumaCore
import SwiftUI

struct RoguelikeView: View {
    @Environment(AppState.self) private var appState

    private enum Mode: String, CaseIterable, Identifiable {
        case roguelike = "集成战略"
        case reclamation = "生息演算"
        var id: String { rawValue }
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

    private let reclamationModes: [(Int, String)] = [
        (0, "沙洲：刷繁荣度"),
        (1, "沙洲：制作工具刷繁荣度"),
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
    @State private var taskStatus: TaskStatusSnapshot?
    @State private var isLaunching = false
    @State private var hapticTrigger = false

    private var activeThemes: [ThemeOption] {
        mode == .roguelike ? roguelikeThemes : reclamationThemes
    }

    private var isRoguelikeRunning: Bool {
        (taskStatus?.isRunning == true) || appState.isFlowRunning
    }

    var body: some View {
        Form {
            Section {
                Picker("玩法", selection: $mode) {
                    ForEach(Mode.allCases) { m in
                        Text(m.rawValue).tag(m)
                    }
                }
                .pickerStyle(.segmented)
                .onChange(of: mode) { _, newMode in
                    if newMode == .roguelike {
                        if !roguelikeThemes.contains(where: { $0.id == selectedTheme }) {
                            selectedTheme = "Sarkaz"
                        }
                        runMode = 0
                    } else {
                        if !reclamationThemes.contains(where: { $0.id == selectedTheme }) {
                            selectedTheme = "Tales"
                        }
                        runMode = 1
                    }
                }
            }

            if let prog = taskStatus?.roguelikeProgress, taskStatus?.isRunning == true {
                Section("实时进度") {
                    HStack {
                        Label(prog.theme ?? selectedTheme, systemImage: "sparkles")
                            .font(.headline)
                        Spacer()
                        Text("运行中")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Color.green.opacity(0.16), in: Capsule())
                            .foregroundStyle(.green)
                    }
                    if let floor = prog.floor, let step = prog.step {
                        LabeledContent("当前层数", value: "第 \(floor) 层 · 第 \(step) 步")
                    }
                    if let inv = prog.investmentCount {
                        LabeledContent("本次投资", value: "\(inv)\(prog.investmentTotal.map { " / \($0)" } ?? "")")
                    }
                    if let runs = prog.runsCompleted {
                        LabeledContent("已完成局数", value: "\(runs)")
                    }
                    if let lastEvent = prog.lastEvent, !lastEvent.isEmpty {
                        LabeledContent("最近事件", value: lastEvent)
                    }
                }
            }

            Section("主题选择") {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(activeThemes) { theme in
                            let selected = selectedTheme == theme.id
                            Button(theme.label) {
                                selectedTheme = theme.id
                            }
                            .font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(selected ? Color.accentColor : Color(.tertiarySystemFill), in: Capsule())
                            .foregroundStyle(selected ? .white : .primary)
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 2)
                }
            }

            Section("核心参数") {
                Picker("运行模式", selection: $runMode) {
                    ForEach(mode == .roguelike ? roguelikeModes : reclamationModes, id: \.0) { val, title in
                        Text(title).tag(val)
                    }
                }

                if mode == .roguelike {
                    TextField("开局核心干员（留空自动）", text: $coreChar)
                        .autocorrectionDisabled()
                    TextField("起始分队（留空默认）", text: $squad)
                        .autocorrectionDisabled()
                    TextField("职业组", text: $roles)
                        .autocorrectionDisabled()
                    HStack {
                        Text("难度 (-1 自动)")
                        Spacer()
                        TextField("-1", text: $difficulty)
                            .keyboardType(.numbersAndPunctuation)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 72)
                    }
                    HStack {
                        Text("运行次数（留空无限）")
                        Spacer()
                        TextField("无限", text: $startCount)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 72)
                    }
                    Toggle("投资源石锭", isOn: $investmentEnabled)
                    Toggle("投资满后自动停止", isOn: $stopWhenInvestmentFull)
                    Toggle("等级满后自动停止", isOn: $stopAtMaxLevel)
                    Toggle("允许非好友助战", isOn: $useNonfriendSupport)
                }
            }

            Section {
                if isRoguelikeRunning {
                    Button(role: .destructive) {
                        hapticTrigger.toggle()
                        Task {
                            await appState.stopCurrentTask()
                            taskStatus = try? await appState.client.fetchTaskStatus()
                        }
                    } label: {
                        HStack {
                            Spacer()
                            Label("停止当前肉鸽任务", systemImage: "stop.fill")
                                .font(.headline)
                            Spacer()
                        }
                        .padding(.vertical, 4)
                    }
                } else {
                    Button {
                        hapticTrigger.toggle()
                        Task { await startRoguelike() }
                    } label: {
                        HStack {
                            Spacer()
                            if isLaunching { ProgressView().padding(.trailing, 6) }
                            Label(isLaunching ? "启动中…" : "开始运行\(mode.rawValue)", systemImage: "play.fill")
                                .font(.headline)
                            Spacer()
                        }
                        .padding(.vertical, 4)
                    }
                    .disabled(isLaunching || !appState.serviceOnline)
                }
            }
        }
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

    private func loadSavedConfig() async {
        guard let cfg = try? await appState.client.loadRoguelikeConfig() else { return }
        if let savedTheme = cfg.taskInputs?["roguelike"], !savedTheme.isEmpty {
            selectedTheme = savedTheme
        }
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
    }

    private func startRoguelike() async {
        isLaunching = true
        defer { isLaunching = false }

        var params: [String: JSONValue] = [
            "theme": .string(selectedTheme),
            "mode": .number(Double(runMode)),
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
        }

        let cmd = mode == .roguelike ? "roguelike" : "reclamation"
        let typeName = mode == .roguelike ? "Roguelike" : "Reclamation"

        do {
            try await appState.client.runRoguelikeTask(
                command: cmd,
                name: mode.rawValue,
                type: typeName,
                params: params
            )
            appState.showToast("已启动\(mode.rawValue)（\(selectedTheme)）")
            taskStatus = try? await appState.client.fetchTaskStatus()
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }
}
