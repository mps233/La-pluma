import LaPlumaCore
import SwiftUI

struct CombatView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum Mode: String, CaseIterable, Identifiable {
        case copilot = "自动战斗"
        case sss = "保全派驻"
        case paradox = "悖论模拟"
        var id: String { rawValue }
        var icon: String {
            switch self {
            case .copilot: return "shield.lefthalf.filled"
            case .sss: return "building.columns.fill"
            case .paradox: return "person.fill.questionmark"
            }
        }
    }

    private enum FormationChoice: String, CaseIterable, Identifiable {
        case auto = "自动"
        case on = "开启"
        case off = "关闭"
        var id: String { rawValue }
    }

    @State private var mode: Mode = .copilot
    @State private var searchQuery = ""
    @State private var sssInput = ""
    @State private var sssLoops = 1
    @State private var isSearching = false
    @State private var copilotResults: [CopilotSearchEntry] = []
    @State private var paradoxResults: [CopilotSearchEntry] = []
    @State private var activitySets: [ActivityCopilotCandidate] = []
    @State private var activityRaid = "normal"
    @State private var formationChoice: FormationChoice = .auto
    @State private var runTimes = 1
    @State private var isLaunching = false
    @State private var showWebCombat = false
    @State private var hapticTrigger = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if appState.isFlowRunning {
                        activeTaskBanner
                    }

                    LaPlumaSegmentedBar(
                        options: Mode.allCases,
                        selection: $mode,
                        label: { $0.rawValue },
                        icon: { $0.icon }
                    )

                    switch mode {
                    case .copilot:
                        copilotWorkspace
                    case .sss:
                        sssWorkspace
                    case .paradox:
                        paradoxWorkspace
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("作业")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showWebCombat = true
                    } label: {
                        Image(systemName: "safari")
                    }
                    .accessibilityLabel("打开 Web 作业页")
                }
            }
            .task { await loadActivityCandidates() }
            .sheet(isPresented: $showWebCombat) {
                EmbeddedWebTabView(title: "作业（Web）", path: "/app/combat")
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    // MARK: - Active Banner

    private var activeTaskBanner: some View {
        LaPlumaCard(cornerRadius: 18, padding: 14) {
            HStack(spacing: 12) {
                Image(systemName: "waveform.path.ecg")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.green)
                    .frame(width: 34, height: 34)
                    .background(Color.green.opacity(0.16), in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(appState.runningTaskTitle)
                        .font(.system(size: 14.5, weight: .bold))
                    if !appState.runningStepProgress.isEmpty {
                        Text(appState.runningStepProgress)
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer()
                Button {
                    hapticTrigger.toggle()
                    Task { await appState.stopCurrentTask() }
                } label: {
                    Label("停止", systemImage: "stop.fill")
                        .font(.system(size: 12.5, weight: .semibold))
                        .padding(.horizontal, 10)
                        .frame(height: 28)
                }
                .buttonStyle(.glassProminent)
                .tint(.red)
            }
        }
    }

    // MARK: - 1. Auto Copilot + Current Activity

    private var copilotWorkspace: some View {
        VStack(spacing: 14) {
            // Current Activity Card (if available)
            if appState.snapshot.activity.isAvailable {
                currentActivityCard
            }

            // Main Copilot Search & Run Card
            LaPlumaSectionCard(
                icon: "magnifyingglass",
                title: "神秘代码与关卡检索",
                subtitle: "支持关卡名搜索、prts:// 或 maa:// 作业代码",
                tint: .accentColor
            ) {
                if !copilotResults.isEmpty {
                    LaPlumaBadge(text: "\(copilotResults.count) 条结果", tint: .accentColor)
                }
            } bodyContent: {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                            .foregroundStyle(.secondary)
                        TextField("输入关卡名（如 EX-8）或 prts:// 代码", text: $searchQuery)
                            .font(.system(size: 14))
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                            .submitLabel(.search)
                            .onSubmit { Task { await runCopilotSearch() } }
                        if !searchQuery.isEmpty {
                            Button { searchQuery = "" } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))

                    // Quick Stage Chips
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            let quickStages = (appState.snapshot.openStages.map(\.stage) + ["1-7", "CE-6", "LS-6", "AP-5"])
                            ForEach(Array(NSOrderedSet(array: quickStages).compactMap { $0 as? String }.prefix(6)), id: \.self) { st in
                                Button(st) {
                                    searchQuery = st
                                    Task { await runCopilotSearch() }
                                }
                                .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    // Formation Mode Pill Selector
                    HStack(spacing: 8) {
                        Text("自动编队")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(.secondary)
                        Spacer()
                        HStack(spacing: 4) {
                            ForEach(FormationChoice.allCases) { fc in
                                let active = formationChoice == fc
                                Button(fc.rawValue) { formationChoice = fc }
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                    .foregroundStyle(active ? .white : .secondary)
                                    .buttonStyle(.plain)
                            }
                        }
                    }

                    LaPlumaPillStepper(title: "循环次数", value: $runTimes, range: 1...30)

                    HStack(spacing: 10) {
                        Button {
                            Task { await runCopilotSearch() }
                        } label: {
                            HStack(spacing: 6) {
                                if isSearching { ProgressView().scaleEffect(0.75) }
                                Text(isSearching ? "搜索中…" : "搜索神秘代码")
                                    .font(.system(size: 13.5, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(searchQuery.trimmingCharacters(in: .whitespaces).isEmpty || isSearching)

                        let trimmed = searchQuery.trimmingCharacters(in: .whitespaces)
                        if trimmed.hasPrefix("maa://") || trimmed.hasPrefix("prts://") {
                            Button {
                                hapticTrigger.toggle()
                                Task { await executeCopilot(uri: trimmed, title: trimmed) }
                            } label: {
                                Text("直接运行")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .padding(.horizontal, 12)
                                    .frame(height: 30)
                            }
                            .buttonStyle(.glass)
                            .disabled(isLaunching)
                        }
                    }
                }
            }

            if !copilotResults.isEmpty {
                VStack(spacing: 10) {
                    ForEach(copilotResults) { entry in
                        copilotResultCard(entry, command: "copilot")
                    }
                }
            }
        }
    }

    private var currentActivityCard: some View {
        let activity = appState.snapshot.activity
        return LaPlumaSectionCard(
            icon: "scope",
            title: activity.name ?? "当前活动",
            subtitle: DashboardFormatter.formatActivitySubtitle(activity),
            tint: .orange
        ) {
            if let code = activity.code, !code.isEmpty {
                LaPlumaBadge(text: code, tint: .orange)
            }
        } bodyContent: {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 6) {
                    ForEach([("normal", "普通"), ("raid", "突袭"), ("both", "普通+突袭")], id: \.0) { val, title in
                        let active = activityRaid == val
                        Button(title) { activityRaid = val }
                            .font(.system(size: 12, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 7)
                            .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                            .foregroundStyle(active ? .white : .secondary)
                            .buttonStyle(.plain)
                    }
                }

                Button {
                    hapticTrigger.toggle()
                    Task { await runActivity(setId: activitySets.first?.id) }
                } label: {
                    Label(isLaunching ? "启动中…" : "一键打当前活动", systemImage: "play.fill")
                        .font(.system(size: 13.5, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(isLaunching || !appState.serviceOnline)

                if !activitySets.isEmpty {
                    VStack(spacing: 8) {
                        ForEach(activitySets.prefix(4)) { set in
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(set.displayName)
                                        .font(.system(size: 13, weight: .semibold))
                                        .lineLimit(1)
                                    HStack(spacing: 8) {
                                        if let sc = set.stageCount { Text("\(sc) 关").font(.caption2).foregroundStyle(.secondary) }
                                        if let views = set.views { Text("\(views) 浏览").font(.caption2).foregroundStyle(.secondary) }
                                    }
                                }
                                Spacer()
                                Button("运行") {
                                    hapticTrigger.toggle()
                                    Task { await runActivity(setId: set.id) }
                                }
                                .font(.system(size: 12, weight: .semibold))
                                .padding(.horizontal, 12)
                                .frame(height: 26)
                                .buttonStyle(.glass)
                                .disabled(isLaunching)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                    }
                }
            }
        }
    }

    // MARK: - 2. SSS Copilot (保全派驻)

    private var sssWorkspace: some View {
        LaPlumaSectionCard(
            icon: "building.columns.fill",
            title: "保全派驻作业",
            subtitle: "输入保全派驻神秘代码或本地作业路径",
            tint: .purple
        ) {
            VStack(alignment: .leading, spacing: 12) {
                LaPlumaTextField(
                    label: "作业代码 / 路径",
                    placeholder: "prts://... 或 maa://...",
                    text: $sssInput
                )

                LaPlumaPillStepper(title: "循环轮数", value: $sssLoops, range: 1...20)

                Button {
                    hapticTrigger.toggle()
                    Task { await executeSSS() }
                } label: {
                    Label(isLaunching ? "启动中…" : "执行保全派驻", systemImage: "play.fill")
                        .font(.system(size: 13.5, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(sssInput.trimmingCharacters(in: .whitespaces).isEmpty || isLaunching || !appState.serviceOnline)
            }
        }
    }

    // MARK: - 3. Paradox Copilot (悖论模拟)

    private var paradoxWorkspace: some View {
        VStack(spacing: 14) {
            LaPlumaSectionCard(
                icon: "person.fill.questionmark",
                title: "悖论模拟作业",
                subtitle: "按干员名称检索悖论模拟神秘代码",
                tint: .blue
            ) {
                VStack(spacing: 12) {
                    LaPlumaTextField(
                        label: "干员名称",
                        placeholder: "如：银灰、棘刺、羽毛笔",
                        text: $searchQuery
                    )

                    Button {
                        Task { await runParadoxSearch() }
                    } label: {
                        HStack(spacing: 6) {
                            if isSearching { ProgressView().scaleEffect(0.75) }
                            Text(isSearching ? "搜索中…" : "搜索悖论作业")
                                .font(.system(size: 13.5, weight: .semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(searchQuery.trimmingCharacters(in: .whitespaces).isEmpty || isSearching)
                }
            }

            if !paradoxResults.isEmpty {
                VStack(spacing: 10) {
                    ForEach(paradoxResults) { entry in
                        copilotResultCard(entry, command: "copilot")
                    }
                }
            }
        }
    }

    private func copilotResultCard(_ entry: CopilotSearchEntry, command: String) -> some View {
        LaPlumaCard(cornerRadius: 16, padding: 13) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(entry.displayTitle)
                        .font(.system(size: 14, weight: .semibold))
                        .lineLimit(2)
                    HStack(spacing: 7) {
                        LaPlumaBadge(
                            text: entry.difficultyLabel,
                            tint: entry.difficultyLabel.contains("突袭") ? .orange : .accentColor
                        )
                        Text(entry.uri)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(.secondary)
                        if let views = entry.views {
                            Label("\(views)", systemImage: "eye")
                                .font(.system(size: 11))
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                Spacer(minLength: 6)
                Button {
                    hapticTrigger.toggle()
                    Task { await executeCopilot(uri: entry.uri, title: entry.displayTitle, command: command) }
                } label: {
                    Text("执行")
                        .font(.system(size: 12.5, weight: .semibold))
                        .padding(.horizontal, 12)
                        .frame(height: 28)
                }
                .buttonStyle(.glassProminent)
                .disabled(isLaunching || !appState.serviceOnline)
            }
        }
    }

    // MARK: - Actions

    private func runCopilotSearch() async {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        isSearching = true
        defer { isSearching = false }
        do {
            let res = try await appState.client.searchCopilot(stage: q)
            copilotResults = res.copilots
            if copilotResults.isEmpty { appState.showToast("未找到「\(q)」相关作业", isError: true) }
        } catch {
            appState.showToast("搜索失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func runParadoxSearch() async {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        isSearching = true
        defer { isSearching = false }
        do {
            let res = try await appState.client.searchParadox(operatorName: q)
            paradoxResults = res.copilots
            if paradoxResults.isEmpty { appState.showToast("未找到「\(q)」悖论作业", isError: true) }
        } catch {
            appState.showToast("搜索失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func loadActivityCandidates() async {
        if let list = try? await appState.client.fetchActivityCopilotCandidates() {
            activitySets = list
        }
    }

    private func executeCopilot(uri: String, title: String, command: String = "copilot") async {
        isLaunching = true
        defer { isLaunching = false }
        var args = [uri]
        if formationChoice == .on { args.append("--formation") }
        if runTimes > 1 { args.append(contentsOf: ["--times", String(runTimes)]) }
        do {
            try await appState.client.runPredefinedTask(command: command, args: args, taskName: title, taskType: "copilot")
            appState.showToast("已开始执行作业")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("执行失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func executeSSS() async {
        let uri = sssInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !uri.isEmpty else { return }
        isLaunching = true
        defer { isLaunching = false }
        var args = [uri]
        if sssLoops > 1 { args.append(contentsOf: ["--loop", String(sssLoops)]) }
        do {
            try await appState.client.runPredefinedTask(command: "ssscopilot", args: args, taskName: "保全派驻", taskType: "ssscopilot")
            appState.showToast("已启动保全派驻")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func runActivity(setId: String?) async {
        isLaunching = true
        defer { isLaunching = false }
        do {
            try await appState.client.runActivityBattle(setId: setId, raid: activityRaid)
            appState.showToast("已启动当前活动作战")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }
}
