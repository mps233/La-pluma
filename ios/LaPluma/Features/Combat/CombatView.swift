import LaPlumaCore
import SwiftUI

struct CombatView: View {
    @Environment(AppState.self) private var appState

    private enum Mode: String, CaseIterable, Identifiable {
        case copilot = "作业抄袭"
        case activity = "当前活动"
        case paradox = "悖论模拟"
        var id: String { rawValue }
    }

    @State private var mode: Mode = .copilot
    @State private var searchQuery = ""
    @State private var isSearching = false
    @State private var copilotResults: [CopilotSearchEntry] = []
    @State private var paradoxResults: [CopilotSearchEntry] = []
    @State private var activitySets: [ActivityCopilotCandidate] = []
    @State private var activityRaid = "normal"
    @State private var autoFormation = true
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

                    Picker("模式", selection: $mode) {
                        ForEach(Mode.allCases) { m in
                            Text(m.rawValue).tag(m)
                        }
                    }
                    .pickerStyle(.segmented)

                    switch mode {
                    case .copilot:
                        copilotSection
                    case .activity:
                        activitySection
                    case .paradox:
                        paradoxSection
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 28)
            }
            .background(Color(.systemGroupedBackground))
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
            .task(id: mode) {
                if mode == .activity {
                    await loadActivityCandidates()
                }
            }
            .sheet(isPresented: $showWebCombat) {
                EmbeddedWebTabView(title: "作业（Web）", path: "/app/combat")
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    // MARK: - Active Banner

    private var activeTaskBanner: some View {
        HStack(spacing: 12) {
            Image(systemName: "waveform.path.ecg")
                .font(.title3.weight(.semibold))
                .foregroundStyle(.green)
            VStack(alignment: .leading, spacing: 2) {
                Text(appState.runningTaskTitle)
                    .font(.subheadline.weight(.bold))
                if !appState.runningStepProgress.isEmpty {
                    Text(appState.runningStepProgress)
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            Button("停止", role: .destructive) {
                hapticTrigger.toggle()
                Task { await appState.stopCurrentTask() }
            }
            .buttonStyle(.glassProminent)
            .tint(.red)
            .controlSize(.small)
        }
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    // MARK: - Copilot Search

    private var copilotSection: some View {
        VStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(.secondary)
                    TextField("输入关卡名或 maa:// 作业号", text: $searchQuery)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .submitLabel(.search)
                        .onSubmit { Task { await runCopilotSearch() } }
                    if !searchQuery.isEmpty {
                        Button {
                            searchQuery = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 7) {
                        let quickStages = (appState.snapshot.openStages.map(\.stage) + ["1-7", "CE-6", "LS-6", "AP-5"])
                        ForEach(Array(NSOrderedSet(array: quickStages).compactMap { $0 as? String }.prefix(6)), id: \.self) { st in
                            Button(st) {
                                searchQuery = st
                                Task { await runCopilotSearch() }
                            }
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(Color(.tertiarySystemFill), in: Capsule())
                            .buttonStyle(.plain)
                        }
                    }
                }

                HStack {
                    Toggle("自动编队", isOn: $autoFormation)
                        .font(.caption.weight(.medium))
                    Spacer()
                    Stepper("次数：\(runTimes)", value: $runTimes, in: 1...30)
                        .font(.caption.weight(.medium))
                        .fixedSize()
                }

                HStack(spacing: 10) {
                    Button {
                        Task { await runCopilotSearch() }
                    } label: {
                        HStack {
                            if isSearching { ProgressView().scaleEffect(0.8) }
                            Text(isSearching ? "搜索中…" : "搜索神秘代码")
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 28)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(searchQuery.trimmingCharacters(in: .whitespaces).isEmpty || isSearching)

                    if searchQuery.trimmingCharacters(in: .whitespaces).hasPrefix("maa://") {
                        Button("直接运行") {
                            hapticTrigger.toggle()
                            Task { await executeCopilot(uri: searchQuery.trimmingCharacters(in: .whitespaces), title: searchQuery) }
                        }
                        .buttonStyle(.glass)
                        .disabled(isLaunching)
                    }
                }
            }
            .padding(14)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))

            if !copilotResults.isEmpty {
                VStack(spacing: 10) {
                    ForEach(copilotResults) { entry in
                        copilotCard(entry, command: "copilot")
                    }
                }
            }
        }
    }

    // MARK: - Current Activity

    private var activitySection: some View {
        let activity = appState.snapshot.activity
        return VStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label(DashboardFormatter.formatActivitySubtitle(activity), systemImage: "calendar")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    if let code = activity.code, !code.isEmpty {
                        Text(code)
                            .font(.caption2.monospaced())
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(Color(.tertiarySystemFill), in: Capsule())
                    }
                }

                Text(activity.isAvailable ? (activity.name ?? "当前活动") : "当前暂无开放活动")
                    .font(.title3.weight(.bold))

                Picker("难度", selection: $activityRaid) {
                    Text("普通").tag("normal")
                    Text("突袭").tag("raid")
                    Text("全部").tag("both")
                }
                .pickerStyle(.segmented)

                Button {
                    hapticTrigger.toggle()
                    Task { await runActivity(setId: activitySets.first?.id) }
                } label: {
                    Label(isLaunching ? "启动中…" : "一键打当前活动", systemImage: "scope")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(!activity.isAvailable || isLaunching || !appState.serviceOnline)
            }
            .padding(14)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))

            if !activitySets.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("可选活动作业集")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 4)

                    ForEach(activitySets) { set in
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(set.displayName)
                                    .font(.subheadline.weight(.semibold))
                                HStack(spacing: 8) {
                                    if let sc = set.stageCount {
                                        Text("\(sc) 关").font(.caption).foregroundStyle(.secondary)
                                    }
                                    if let views = set.views {
                                        Text("\(views) 浏览").font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                            Spacer()
                            Button("运行") {
                                hapticTrigger.toggle()
                                Task { await runActivity(setId: set.id) }
                            }
                            .buttonStyle(.glass)
                            .controlSize(.small)
                            .disabled(isLaunching)
                        }
                        .padding(12)
                        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                }
            }
        }
    }

    // MARK: - Paradox Simulation

    private var paradoxSection: some View {
        VStack(spacing: 12) {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "person.fill.questionmark")
                        .foregroundStyle(.secondary)
                    TextField("输入干员名搜索悖论模拟作业", text: $searchQuery)
                        .autocorrectionDisabled()
                        .submitLabel(.search)
                        .onSubmit { Task { await runParadoxSearch() } }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                Button {
                    Task { await runParadoxSearch() }
                } label: {
                    HStack {
                        if isSearching { ProgressView().scaleEffect(0.8) }
                        Text(isSearching ? "搜索中…" : "搜索悖论作业")
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 28)
                }
                .buttonStyle(.glassProminent)
                .disabled(searchQuery.trimmingCharacters(in: .whitespaces).isEmpty || isSearching)
            }
            .padding(14)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))

            ForEach(paradoxResults) { entry in
                copilotCard(entry, command: "copilot")
            }
        }
    }

    private func copilotCard(_ entry: CopilotSearchEntry, command: String) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.displayTitle)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(2)
                HStack(spacing: 8) {
                    Text(entry.difficultyLabel)
                        .font(.caption2.weight(.semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.accentColor.opacity(0.14), in: Capsule())
                        .foregroundStyle(Color.accentColor)
                    Text(entry.uri)
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                    if let views = entry.views {
                        Label("\(views)", systemImage: "eye")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            Spacer(minLength: 4)
            Button("执行") {
                hapticTrigger.toggle()
                Task { await executeCopilot(uri: entry.uri, title: entry.displayTitle, command: command) }
            }
            .buttonStyle(.glassProminent)
            .controlSize(.small)
            .disabled(isLaunching || !appState.serviceOnline)
        }
        .padding(12)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 15, style: .continuous))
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
            if copilotResults.isEmpty {
                appState.showToast("未找到「\(q)」相关作业", isError: true)
            }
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
            if paradoxResults.isEmpty {
                appState.showToast("未找到「\(q)」悖论作业", isError: true)
            }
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
        if autoFormation { args.append("--formation") }
        if runTimes > 1 { args.append(contentsOf: ["--times", String(runTimes)]) }
        do {
            try await appState.client.runPredefinedTask(
                command: command,
                args: args,
                taskName: title,
                taskType: "copilot"
            )
            appState.showToast("已开始执行作业")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("执行失败：\(error.localizedDescription)", isError: true)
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
