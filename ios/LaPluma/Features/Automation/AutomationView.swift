import LaPlumaCore
import SwiftUI

struct AutomationView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private struct EditingTaskSheetID: Identifiable, Hashable {
        let id: String
    }

    @State private var taskFlow: [AutomationTaskItem] = []
    @State private var editingTaskSheet: EditingTaskSheetID?
    @State private var scheduleEnabled = false
    @State private var scheduleTimes: [String] = []
    @State private var notifications = NotificationSettingsModel()

    @State private var isLoading = false
    @State private var isSaving = false
    @State private var isDirty = false
    @State private var isNotifDirty = false
    @State private var showAddTimeSheet = false
    @State private var showAdvancedInfrast = false
    @State private var showAdvancedFight = false
    @State private var isLoadingSmartStages = false
    @State private var newScheduleDate = Calendar.current.date(bySettingHour: 4, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var hapticTrigger = false

    private let availableCommands = ["startup", "fight", "infrast", "recruit", "mall", "award", "closedown"]

    private let allFacilities: [(id: String, label: String)] = [
        ("Mfg", "制造站"),
        ("Trade", "贸易站"),
        ("Power", "发电站"),
        ("Control", "控制中枢"),
        ("Reception", "会客室"),
        ("Office", "办公室"),
        ("Dorm", "宿舍"),
        ("Processing", "加工站"),
        ("Training", "训练室"),
    ]

    private func taskIndex(for id: String) -> Int? {
        taskFlow.firstIndex(where: { $0.id == id })
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if appState.isFlowRunning {
                        runningBannerCard
                    }

                    // 1. Sequence Card
                    sequenceCard

                    // 2. Schedule Card
                    scheduleCard

                    // 3. Full Native Notification & Webhook Card
                    NotificationSettingsCard(notifications: $notifications, isDirty: $isNotifDirty)
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .background { LaPlumaBackdrop() }
            .refreshable { await loadAll() }
            .navigationTitle("自动化")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if isDirty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(isSaving ? "保存中…" : "保存") {
                            hapticTrigger.toggle()
                            Task { await saveFlowAndSchedule() }
                        }
                        .fontWeight(.semibold)
                        .disabled(isSaving)
                    }
                }
            }
            .task { await loadAll() }
            .sheet(item: $editingTaskSheet) { target in
                taskEditorSheet(taskID: target.id)
            }
            .sheet(isPresented: $showAddTimeSheet) {
                addScheduleTimeSheet
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    // MARK: - Running Banner

    private func runningBannerCardIcon() -> some View {
        LaPlumaGlyphView(.protocol, size: 17)
            .foregroundStyle(.green)
            .frame(width: 34, height: 34)
            .background(Color.green.opacity(0.16), in: Circle())
    }

    private func taskIconName(for commandID: String) -> String {
        switch commandID.lowercased() {
        case "startup": return "play.fill"
        case "fight": return PrtsGlyph.combat.assetName
        case "infrast": return PrtsGlyph.building.assetName
        case "recruit": return PrtsGlyph.users.assetName
        case "mall": return PrtsGlyph.credit.assetName
        case "award": return PrtsGlyph.gift.assetName
        case "closedown": return "power"
        case "annihilation": return PrtsGlyph.annihilation.assetName
        default: return PrtsGlyph.automation.assetName
        }
    }

    private var runningBannerCard: some View {
        LaPlumaCard(cornerRadius: 18, padding: 14) {
            HStack(spacing: 12) {
                runningBannerCardIcon()

                VStack(alignment: .leading, spacing: 2) {
                    Text(appState.runningTaskTitle)
                        .font(.system(size: 15, weight: .bold))
                    if !appState.runningStepProgress.isEmpty {
                        Text(appState.runningStepProgress)
                            .font(.system(size: 12, weight: .medium))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                    }
                }

                Spacer(minLength: 6)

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

    // MARK: - 1. Task Sequence Card

    private var sequenceCard: some View {
        LaPlumaSectionCard(
            icon: PrtsGlyph.automation.assetName,
            title: "任务流程",
            subtitle: "点按任意步骤打开设置抽屉",
            tint: .accentColor
        ) {
            HStack(spacing: 8) {
                LaPlumaBadge(
                    text: "\(taskFlow.filter(\.enabled).count)/\(taskFlow.count)",
                    tint: .accentColor
                )

                Menu {
                    ForEach(availableCommands, id: \.self) { cmd in
                        let icon = taskIconName(for: cmd)
                        Button {
                            addTask(commandID: cmd)
                        } label: {
                            if icon.hasPrefix("prts-") {
                                Label(AutomationTaskItem.defaultName(for: cmd), image: icon)
                            } else {
                                Label(AutomationTaskItem.defaultName(for: cmd), systemImage: icon)
                            }
                        }
                    }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(.primary)
                        .frame(width: 28, height: 28)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Circle())
                        .overlay(Circle().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                }
            }
        } bodyContent: {
            VStack(spacing: 10) {
                if isLoading && taskFlow.isEmpty {
                    ProgressView("加载任务流…")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                } else if taskFlow.isEmpty {
                    VStack(spacing: 8) {
                        LaPlumaGlyphView(.automation, size: 28)
                            .foregroundStyle(.secondary)
                        Text("暂无自动化步骤，点右上角 + 添加")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 22)
                } else {
                    VStack(spacing: 6) {
                        ForEach(Array(taskFlow.enumerated()), id: \.element.id) { idx, task in
                            sequenceRow(index: idx, task: task)
                        }
                    }
                }

                Rectangle()
                    .fill(LaPlumaPalette.divider(colorScheme))
                    .frame(height: 1)
                    .padding(.top, 4)

                HStack(spacing: 10) {
                    if appState.isFlowRunning {
                        Button {
                            hapticTrigger.toggle()
                            Task { await appState.stopCurrentTask() }
                        } label: {
                            Label("停止当前流程", systemImage: "stop.fill")
                                .font(.system(size: 13.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .tint(.red)
                    } else {
                        Button {
                            hapticTrigger.toggle()
                            Task { await runFlowNow() }
                        } label: {
                            Label("立即执行今日流程", systemImage: "play.fill")
                                .font(.system(size: 13.5, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 30)
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(taskFlow.filter(\.enabled).isEmpty || !appState.serviceOnline)
                    }

                    if isDirty {
                        Button {
                            hapticTrigger.toggle()
                            Task { await saveFlowAndSchedule() }
                        } label: {
                            HStack(spacing: 5) {
                                if isSaving { ProgressView().scaleEffect(0.75) }
                                Text(isSaving ? "保存中" : "保存")
                                    .font(.system(size: 13.5, weight: .semibold))
                            }
                            .padding(.horizontal, 12)
                            .frame(height: 30)
                        }
                        .buttonStyle(.glass)
                        .disabled(isSaving)
                    }
                }
            }
        }
    }

    private func sequenceRow(index: Int, task: AutomationTaskItem) -> some View {
        let isEditing = (editingTaskSheet?.id == task.id)
        return HStack(spacing: 10) {
            Button {
                showAdvancedInfrast = false
                showAdvancedFight = false
                editingTaskSheet = EditingTaskSheetID(id: task.id)
            } label: {
                HStack(spacing: 10) {
                    Text(String(format: "%02d", index + 1))
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .foregroundStyle(task.enabled ? Color.accentColor : .secondary)
                        .frame(width: 26, height: 26)
                        .background(
                            task.enabled ? Color.accentColor.opacity(0.14) : LaPlumaPalette.cardMutedFill(colorScheme),
                            in: Circle()
                        )

                    let stepIcon = taskIconName(for: task.resolvedCommandID)
                    LaPlumaGlyphView(stepIcon, size: stepIcon.hasPrefix("prts-") ? 16 : 13.5, weight: .semibold)
                        .foregroundStyle(task.enabled ? .primary : .secondary)
                        .frame(width: 20)

                    VStack(alignment: .leading, spacing: 1.5) {
                        Text(task.displayName)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(task.enabled ? .primary : .secondary)
                        if !task.paramSummary.isEmpty {
                            Text(task.paramSummary)
                                .font(.system(size: 11))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)

                    Image(systemName: "chevron.right")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.tertiary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Menu {
                Button {
                    showAdvancedInfrast = false
                showAdvancedFight = false
                    editingTaskSheet = EditingTaskSheetID(id: task.id)
                } label: {
                    Label("编辑参数", systemImage: "slider.horizontal.3")
                }

                Divider()

                Button {
                    moveTask(from: index, to: index - 1)
                } label: {
                    Label("上移一步", systemImage: "arrow.up")
                }
                .disabled(index == 0)

                Button {
                    moveTask(from: index, to: index + 1)
                } label: {
                    Label("下移一步", systemImage: "arrow.down")
                }
                .disabled(index >= taskFlow.count - 1)

                Divider()

                Button(role: .destructive) {
                    removeTask(at: index)
                } label: {
                    Label("删除步骤", systemImage: "trash")
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 26, height: 26)
            }

            Toggle("", isOn: Binding(
                get: { task.enabled },
                set: { newVal in
                    taskFlow[index].enabled = newVal
                    isDirty = true
                }
            ))
            .labelsHidden()
            .scaleEffect(0.85)
            .tint(Color.accentColor)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(
                    isEditing
                        ? (colorScheme == .dark ? Color.white.opacity(0.08) : Color.accentColor.opacity(0.08))
                        : LaPlumaPalette.cardMutedFill(colorScheme).opacity(colorScheme == .dark ? 0.45 : 0.6)
                )
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(
                    isEditing ? Color.accentColor.opacity(0.35) : LaPlumaPalette.cardBorder(colorScheme),
                    lineWidth: 1
                )
        )
    }

    // MARK: - 2. Native iOS Sheet Drawer Parameter Editor

    private func sheetDetents(for commandID: String) -> Set<PresentationDetent> {
        switch commandID.lowercased() {
        case "fight", "infrast", "mall":
            return [.fraction(0.72), .large]
        default:
            return [.medium, .large]
        }
    }

    @ViewBuilder
    private func taskEditorSheet(taskID: String) -> some View {
        if let index = taskIndex(for: taskID), taskFlow.indices.contains(index) {
            let task = taskFlow[index]
            let stepIcon = taskIconName(for: task.resolvedCommandID)
            NavigationStack {
                ScrollView {
                    VStack(spacing: 14) {
                        // Drawer Step Summary & Enable Toggle
                        LaPlumaCard(cornerRadius: 18, padding: 14) {
                            HStack(spacing: 12) {
                                LaPlumaGlyphView(stepIcon, size: stepIcon.hasPrefix("prts-") ? 18 : 15, weight: .semibold)
                                    .foregroundStyle(Color.accentColor)
                                    .frame(width: 34, height: 34)
                                    .background(Color.accentColor.opacity(colorScheme == .dark ? 0.18 : 0.12), in: RoundedRectangle(cornerRadius: 11, style: .continuous))

                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 6) {
                                        Text(task.displayName)
                                            .font(.system(size: 15, weight: .bold))
                                        LaPlumaBadge(text: String(format: "#%02d", index + 1), tint: .accentColor)
                                    }
                                    Text(task.enabled ? "已纳入每日自动流程" : "当前已暂停，执行时跳过")
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(.secondary)
                                }

                                Spacer(minLength: 6)

                                Toggle("", isOn: Binding(
                                    get: { taskFlow.indices.contains(index) ? taskFlow[index].enabled : false },
                                    set: { newVal in
                                        guard taskFlow.indices.contains(index) else { return }
                                        taskFlow[index].enabled = newVal
                                        isDirty = true
                                    }
                                ))
                                .labelsHidden()
                                .tint(Color.accentColor)
                            }
                        }

                        // Step Parameters Card
                        LaPlumaCard(cornerRadius: 18, padding: 14) {
                            VStack(alignment: .leading, spacing: 14) {
                                switch task.resolvedCommandID {
                                case "fight":
                                    fightParamsEditor(index: index)
                                case "infrast":
                                    infrastParamsEditor(index: index)
                                case "recruit":
                                    recruitParamsEditor(index: index)
                                case "mall":
                                    mallParamsEditor(index: index)
                                case "startup":
                                    startupParamsEditor(index: index)
                                case "award":
                                    awardParamsEditor(index: index)
                                case "closedown":
                                    closedownParamsEditor(index: index)
                                default:
                                    Text("此步骤的进阶参数已完整保留。")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 28)
                }
                .navigationTitle(task.displayName)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("关闭") {
                            editingTaskSheet = nil
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        if isDirty {
                            Button(isSaving ? "保存中…" : "保存") {
                                hapticTrigger.toggle()
                                Task {
                                    await saveFlowAndSchedule()
                                    if !isDirty {
                                        editingTaskSheet = nil
                                    }
                                }
                            }
                            .fontWeight(.semibold)
                            .tint(Color.accentColor)
                            .disabled(isSaving)
                        } else {
                            Button("完成") {
                                editingTaskSheet = nil
                            }
                        }
                    }
                }
            }
            .environment(\.laPlumaSurfaceStyle, .sheet)
            .presentationDetents(sheetDetents(for: task.resolvedCommandID))
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(28)
        }
    }

    private struct FightStageEntry: Equatable {
        var stage: String
        var times: String
        var pinned: Bool
        var smart: Bool
        var trainingOperators: [String]
        var extra: [String: JSONValue]

        func toJSONValue() -> JSONValue {
            var obj = extra
            obj["stage"] = .string(stage)
            obj["times"] = .string(times)
            if pinned {
                obj["pinned"] = .bool(true)
            } else {
                obj.removeValue(forKey: "pinned")
            }
            if smart {
                obj["smart"] = .bool(true)
            } else {
                obj.removeValue(forKey: "smart")
            }
            if !trainingOperators.isEmpty {
                obj["trainingOperators"] = .array(trainingOperators.map { .string($0) })
            } else {
                obj.removeValue(forKey: "trainingOperators")
            }
            return .object(obj)
        }
    }

    private let fightStagePresets: [(code: String, label: String)] = [
        ("Annihilation", "剿灭"),
        ("1-7", "固源岩"),
        ("CE-6", "龙门币"),
        ("LS-6", "作战记录"),
        ("AP-5", "红票"),
        ("CA-5", "技巧概要"),
        ("SK-5", "碳素"),
        ("PR-A-2", "重装/医疗芯片组"),
        ("PR-B-2", "狙击/术师芯片组"),
        ("PR-C-2", "先锋/辅助芯片组"),
        ("PR-D-2", "近卫/特种芯片组"),
    ]

    private func fightStages(at index: Int) -> [FightStageEntry] {
        guard taskFlow.indices.contains(index) else {
            return [FightStageEntry(stage: "", times: "", pinned: false, smart: false, trainingOperators: [], extra: [:])]
        }
        let params = taskFlow[index].params
        if case .array(let arr) = params["stages"], !arr.isEmpty {
            return arr.map { item in
                switch item {
                case .string(let s):
                    return FightStageEntry(stage: s, times: "", pinned: false, smart: false, trainingOperators: [], extra: [:])
                case .object(let obj):
                    let stage = obj["stage"]?.stringValue ?? ""
                    let times = obj["times"]?.stringValue ?? ""
                    let pinned = obj["pinned"]?.boolValue == true
                    let smart = obj["smart"]?.boolValue == true
                    let ops = obj["trainingOperators"]?.stringArrayValue ?? []
                    return FightStageEntry(stage: stage, times: times, pinned: pinned, smart: smart, trainingOperators: ops, extra: obj)
                default:
                    return FightStageEntry(stage: "", times: "", pinned: false, smart: false, trainingOperators: [], extra: [:])
                }
            }
        }
        let fallbackStage = params["stage"]?.stringValue ?? ""
        let fallbackTimes = params["times"]?.stringValue ?? ""
        return [FightStageEntry(stage: fallbackStage, times: fallbackTimes, pinned: false, smart: false, trainingOperators: [], extra: [:])]
    }

    private func writeFightStages(_ entries: [FightStageEntry], at index: Int) {
        guard taskFlow.indices.contains(index) else { return }
        let normalized = entries.isEmpty
            ? [FightStageEntry(stage: "", times: "", pinned: false, smart: false, trainingOperators: [], extra: [:])]
            : entries
        taskFlow[index].params["stages"] = .array(normalized.map { $0.toJSONValue() })
        let firstValid = normalized.first(where: { !$0.stage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) ?? normalized[0]
        taskFlow[index].params["stage"] = .string(firstValid.stage.trimmingCharacters(in: .whitespacesAndNewlines))
        taskFlow[index].params["times"] = .string(firstValid.times)
        isDirty = true
    }

    private func appendOrFillFightStage(_ code: String, at index: Int) {
        var list = fightStages(at: index)
        if let blankIdx = list.firstIndex(where: { !$0.smart && $0.stage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) {
            list[blankIdx].stage = code
        } else {
            list.append(FightStageEntry(stage: code, times: "", pinned: false, smart: false, trainingOperators: [], extra: [:]))
        }
        writeFightStages(list, at: index)
    }

    private func toggleSmartTrainingStages(at index: Int) async {
        guard !isLoadingSmartStages, taskFlow.indices.contains(index) else { return }
        isLoadingSmartStages = true
        defer { isLoadingSmartStages = false }

        let current = fightStages(at: index)
        let hasSmart = current.contains(where: \.smart)
        let pinned = current.filter { $0.pinned && !$0.stage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        let normal = current.filter { !$0.pinned && !$0.smart && !$0.stage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

        if hasSmart {
            writeFightStages(pinned + normal, at: index)
            appState.showToast("已移除智能养成关卡")
            return
        }

        do {
            let plan = try await appState.client.generateTrainingPlan(mode: "current")
            let planStages = plan.stages ?? []
            if planStages.isEmpty {
                appState.showToast("当前干员养成材料已集齐")
                return
            }
            let opNames = appState.snapshot.trainingQueue.map(\.resolvedName).filter { !$0.isEmpty }
            let generated = planStages.map { st in
                FightStageEntry(
                    stage: st.stage,
                    times: st.totalTimes.map { String($0) } ?? "",
                    pinned: false,
                    smart: true,
                    trainingOperators: opNames,
                    extra: [:]
                )
            }
            writeFightStages(pinned + generated + normal, at: index)
            appState.showToast("已加入智能养成计划：\(generated.count) 个关卡")
        } catch {
            appState.showToast("生成养成计划失败：\(error.localizedDescription)", isError: true)
        }
    }

    @ViewBuilder
    private func fightParamsEditor(index: Int) -> some View {
        let stages = fightStages(at: index)
        let validCount = stages.filter { !$0.stage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.count
        let smartStages = stages.filter(\.smart)
        let hasSmart = !smartStages.isEmpty
        let trainingOps = smartStages.last(where: { !$0.trainingOperators.isEmpty })?.trainingOperators ?? []
        let smartDesc = hasSmart
            ? (trainingOps.isEmpty ? "已加入 \(smartStages.count) 个关卡" : "正在养成：\(trainingOps.joined(separator: "、"))")
            : "按干员养成队列自动生成"

        let dropsBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["drops"]?.stringValue ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["drops"] = .string($0)
                isDirty = true
            }
        )
        let medBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["medicine"]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["medicine"] = .number(Double($0))
                isDirty = true
            }
        )
        let stoneBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["stone"]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["stone"] = .number(Double($0))
                isDirty = true
            }
        )
        let expiryUnit: String = {
            guard taskFlow.indices.contains(index) else { return "days" }
            let stored = taskFlow[index].params["expiryUnit"]?.stringValue
            if stored == "days" || stored == "bottles" { return stored! }
            if (taskFlow[index].params["medicineExpireDays"]?.intValue ?? 0) > 0 { return "days" }
            if (taskFlow[index].params["expiringMedicine"]?.intValue ?? 0) > 0 { return "bottles" }
            return "days"
        }()
        let activeExpiryKey = expiryUnit == "bottles" ? "expiringMedicine" : "medicineExpireDays"
        let expiryBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params[activeExpiryKey]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params[activeExpiryKey] = .number(Double($0))
                isDirty = true
            }
        )
        let currentSeries = taskFlow.indices.contains(index) ? (taskFlow[index].params["series"]?.stringValue ?? "0") : "0"
        let seriesOptions: [(String, String)] = [
            ("-1", "禁用"),
            ("0", "自动"),
            ("1", "1次"),
            ("2", "2次"),
            ("3", "3次"),
            ("4", "4次"),
            ("5", "5次"),
            ("6", "6次"),
            ("7", "7次"),
            ("8", "8次"),
            ("9", "9次"),
            ("10", "10次"),
        ]
        let penguinIdBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["penguin_id"]?.stringValue ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["penguin_id"] = .string($0)
                isDirty = true
            }
        )
        let yituliuIdBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["yituliu_id"]?.stringValue ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["yituliu_id"] = .string($0)
                isDirty = true
            }
        )

        VStack(alignment: .leading, spacing: 14) {
            // 1. Multi-Stage Queue (matching Web AutomationTasks)
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("关卡计划")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text(validCount > 0 ? "\(validCount) 个关卡 · 按顺序执行" : "尚未配置")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                }

                VStack(spacing: 7) {
                    ForEach(Array(stages.enumerated()), id: \.offset) { stageIdx, entry in
                        fightStageRow(taskIndex: index, stageIndex: stageIdx, total: stages.count, entry: entry)
                    }
                }

                // Add Stage Button
                Button {
                    var next = stages
                    next.append(FightStageEntry(stage: "", times: "", pinned: false, smart: false, trainingOperators: [], extra: [:]))
                    writeFightStages(next, at: index)
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "plus")
                            .font(.system(size: 12, weight: .bold))
                        Text("添加关卡")
                            .font(.system(size: 13, weight: .semibold))
                    }
                    .foregroundStyle(Color.accentColor)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 9)
                    .background(Color.accentColor.opacity(colorScheme == .dark ? 0.16 : 0.10), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 11, style: .continuous)
                            .strokeBorder(Color.accentColor.opacity(colorScheme == .dark ? 0.28 : 0.20), lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)

                // Quick-Insert Stage Chips (Open Today + Annihilation + 1-7)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        let openCodes = appState.snapshot.openStages.map(\.stage)
                        let quickList = openCodes + ["Annihilation", "1-7", "CE-6", "LS-6", "AP-5"]
                        let unique = Array(NSOrderedSet(array: quickList).compactMap { $0 as? String }.prefix(8))
                        ForEach(unique, id: \.self) { st in
                            Button {
                                appendOrFillFightStage(st, at: index)
                            } label: {
                                HStack(spacing: 3) {
                                    Image(systemName: "plus")
                                        .font(.system(size: 9.5, weight: .bold))
                                        .opacity(0.65)
                                    Text(st == "Annihilation" ? "剿灭" : st)
                                }
                                .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                                .padding(.horizontal, 9.5)
                                .padding(.vertical, 5)
                                .background(LaPlumaPalette.sheetChipFill(colorScheme), in: Capsule())
                                .foregroundStyle(.primary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // Smart Training Stages Bar (1:1 with Web)
                HStack(spacing: 10) {
                    LaPlumaGlyphView(.training, size: 17)
                        .foregroundStyle(hasSmart ? Color.accentColor : .secondary)
                        .frame(width: 30, height: 30)
                        .background(
                            (hasSmart ? Color.accentColor.opacity(colorScheme == .dark ? 0.2 : 0.14) : LaPlumaPalette.sheetChipFill(colorScheme)),
                            in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                        )
                    VStack(alignment: .leading, spacing: 1.5) {
                        Text("智能养成关卡")
                            .font(.system(size: 13, weight: .semibold))
                        Text(smartDesc)
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    Button {
                        hapticTrigger.toggle()
                        Task { await toggleSmartTrainingStages(at: index) }
                    } label: {
                        HStack(spacing: 4) {
                            if isLoadingSmartStages {
                                ProgressView().scaleEffect(0.7)
                            } else {
                                Image(systemName: hasSmart ? "minus.circle" : "plus.circle")
                                    .font(.system(size: 12, weight: .semibold))
                            }
                            Text(hasSmart ? "移除" : "加入")
                                .font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(hasSmart ? .red : Color.accentColor)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(
                            (hasSmart ? Color.red.opacity(0.14) : Color.accentColor.opacity(0.14)),
                            in: Capsule()
                        )
                    }
                    .buttonStyle(.plain)
                    .disabled(isLoadingSmartStages)
                }
                .padding(10)
                .background(
                    LaPlumaPalette.cardMutedFill(colorScheme, style: .sheet),
                    in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(
                            hasSmart ? Color.accentColor.opacity(0.32) : LaPlumaPalette.cardBorder(colorScheme, style: .sheet),
                            lineWidth: 1
                        )
                )

                Text("HD-数字代表活动关；主线可加 -NORMAL/-HARD；次数留空为刷完理智")
                    .font(.system(size: 10.5))
                    .foregroundStyle(.secondary)
            }

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)

            // 2. Series Mode (Horizontal Scrollable Chips: 禁用 / 自动 / 1次..10次)
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("代理连战模式")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text("7–10 次需新资源")
                        .font(.system(size: 10.5))
                        .foregroundStyle(.tertiary)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(seriesOptions, id: \.0) { val, title in
                            let active = currentSeries == val
                            Button(title) {
                                guard taskFlow.indices.contains(index) else { return }
                                taskFlow[index].params["series"] = .string(val)
                                isDirty = true
                            }
                            .font(.system(size: 12, weight: .semibold))
                            .padding(.horizontal, 11)
                            .padding(.vertical, 7)
                            .background(active ? Color.accentColor : LaPlumaPalette.sheetChipFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .foregroundStyle(active ? .white : .secondary)
                            .buttonStyle(.plain)
                        }
                    }
                }
            }

            // 3. Drops Target
            LaPlumaTextField(
                label: "掉落目标（可选，物品ID=数量，逗号分隔）",
                placeholder: "如 30011=10,30062=5",
                text: dropsBinding
            )

            // 4. Medicine / Expiring Medicine / Stone
            LaPlumaPillStepper(title: "使用理智药上限", value: medBinding, range: 0...99)

            // Expiring Medicine Row (days / bottles toggle + stepper)
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("临期理智药")
                        .font(.system(size: 13.5, weight: .medium))
                    Text(expiryUnit == "days" ? "按过期天数限用（0 关闭）" : "按瓶数限用（0 关闭）")
                        .font(.system(size: 10.5))
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 4)
                HStack(spacing: 2) {
                    ForEach([("days", "天"), ("bottles", "瓶")], id: \.0) { uVal, uLabel in
                        let active = expiryUnit == uVal
                        Button(uLabel) {
                            guard taskFlow.indices.contains(index) else { return }
                            taskFlow[index].params["expiryUnit"] = .string(uVal)
                            let resetKey = uVal == "bottles" ? "medicineExpireDays" : "expiringMedicine"
                            taskFlow[index].params[resetKey] = .number(0)
                            isDirty = true
                        }
                        .font(.system(size: 11, weight: .semibold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(active ? Color.accentColor : Color.clear, in: Capsule())
                        .foregroundStyle(active ? .white : .secondary)
                        .buttonStyle(.plain)
                    }
                }
                .padding(2)
                .background(LaPlumaPalette.cardMutedFill(colorScheme, style: .sheet), in: Capsule())
                .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: .sheet), lineWidth: 1))

                HStack(spacing: 0) {
                    Button {
                        if expiryBinding.wrappedValue > 0 { expiryBinding.wrappedValue -= 1 }
                    } label: {
                        Image(systemName: "minus")
                            .font(.system(size: 11, weight: .bold))
                            .frame(width: 28, height: 30)
                    }
                    .disabled(expiryBinding.wrappedValue <= 0)

                    Text("\(expiryBinding.wrappedValue)")
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .frame(minWidth: 26)

                    Button {
                        if expiryBinding.wrappedValue < 99 { expiryBinding.wrappedValue += 1 }
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 11, weight: .bold))
                            .frame(width: 28, height: 30)
                    }
                    .disabled(expiryBinding.wrappedValue >= 99)
                }
                .foregroundStyle(.primary)
                .background(LaPlumaPalette.cardMutedFill(colorScheme, style: .sheet), in: Capsule())
                .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: .sheet), lineWidth: 1))
                .buttonStyle(.plain)
            }

            LaPlumaPillStepper(title: "使用源石上限", value: stoneBinding, range: 0...20)

            // 5. Advanced Fight Options
            DisclosureGroup(isExpanded: $showAdvancedFight) {
                VStack(alignment: .leading, spacing: 10) {
                    LaPlumaToggleRow(
                        title: "省理智模式（DrGrandet）",
                        subtitle: "代理失误时不浪费理智，等待恢复再战",
                        isOn: boolParamBinding(index: index, key: "DrGrandet", default: false)
                    )
                    LaPlumaToggleRow(
                        title: "汇报掉落至企鹅物流",
                        isOn: boolParamBinding(index: index, key: "report_to_penguin", default: false)
                    )
                    if taskFlow.indices.contains(index), taskFlow[index].params["report_to_penguin"]?.boolValue == true {
                        LaPlumaTextField(label: "企鹅物流 ID（可选）", placeholder: "留空匿名汇报", text: penguinIdBinding)
                    }
                    LaPlumaToggleRow(
                        title: "汇报掉落至一图流",
                        isOn: boolParamBinding(index: index, key: "report_to_yituliu", default: false)
                    )
                    if taskFlow.indices.contains(index), taskFlow[index].params["report_to_yituliu"]?.boolValue == true {
                        LaPlumaTextField(label: "一图流 ID（可选）", placeholder: "留空匿名汇报", text: yituliuIdBinding)
                    }
                }
                .padding(.top, 10)
            } label: {
                Text("高级作战与掉落汇报选项")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(.secondary)
            }
            .tint(Color.accentColor)
        }
    }

    private func fightStageRow(taskIndex: Int, stageIndex: Int, total: Int, entry: FightStageEntry) -> some View {
        let nameBinding = Binding<String>(
            get: {
                let list = fightStages(at: taskIndex)
                return list.indices.contains(stageIndex) ? list[stageIndex].stage : ""
            },
            set: { newVal in
                var list = fightStages(at: taskIndex)
                guard list.indices.contains(stageIndex) else { return }
                list[stageIndex].stage = newVal
                writeFightStages(list, at: taskIndex)
            }
        )
        let timesBinding = Binding<String>(
            get: {
                let list = fightStages(at: taskIndex)
                return list.indices.contains(stageIndex) ? list[stageIndex].times : ""
            },
            set: { newVal in
                var list = fightStages(at: taskIndex)
                guard list.indices.contains(stageIndex) else { return }
                list[stageIndex].times = newVal.filter(\.isNumber)
                writeFightStages(list, at: taskIndex)
            }
        )

        return HStack(spacing: 6) {
            // Pin / Smart Badge
            if entry.smart {
                LaPlumaGlyphView(.training, size: 15)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 30, height: 36)
                    .background(Color.accentColor.opacity(colorScheme == .dark ? 0.18 : 0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            } else {
                Button {
                    var list = fightStages(at: taskIndex)
                    guard list.indices.contains(stageIndex) else { return }
                    list[stageIndex].pinned.toggle()
                    writeFightStages(list, at: taskIndex)
                } label: {
                    Image(systemName: entry.pinned ? "pin.fill" : "pin")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(entry.pinned ? Color.accentColor : .secondary)
                        .frame(width: 30, height: 36)
                        .background(
                            entry.pinned ? Color.accentColor.opacity(colorScheme == .dark ? 0.2 : 0.14) : LaPlumaPalette.sheetChipFill(colorScheme),
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                        )
                }
                .buttonStyle(.plain)
            }

            // Stage Name Input + Quick Preset Picker Menu
            HStack(spacing: 4) {
                TextField("1-7 或 HD-7", text: nameBinding)
                    .font(.system(size: 13.5, weight: .semibold))
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .disabled(entry.smart)

                if !entry.smart {
                    Menu {
                        let openList = appState.snapshot.openStages
                        if !openList.isEmpty {
                            Section("今日开放") {
                                ForEach(openList, id: \.stage) { st in
                                    Button("\(st.stage) · \(st.name)") {
                                        nameBinding.wrappedValue = st.stage
                                    }
                                }
                            }
                        }
                        Section("常用关卡") {
                            ForEach(fightStagePresets, id: \.code) { preset in
                                Button("\(preset.code) · \(preset.label)") {
                                    nameBinding.wrappedValue = preset.code
                                }
                            }
                        }
                    } label: {
                        Image(systemName: "chevron.down")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(.secondary)
                            .frame(width: 22, height: 26)
                    }
                }
            }
            .padding(.leading, 10)
            .padding(.trailing, 6)
            .frame(height: 36)
            .background(
                LaPlumaPalette.cardMutedFill(colorScheme, style: .sheet),
                in: RoundedRectangle(cornerRadius: 10, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(
                        entry.smart ? Color.accentColor.opacity(0.28) : LaPlumaPalette.cardBorder(colorScheme, style: .sheet),
                        lineWidth: 1
                    )
            )

            // Times Input
            HStack(spacing: 2) {
                TextField("无限", text: timesBinding)
                    .font(.system(size: 13, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .multilineTextAlignment(.center)
                    .keyboardType(.numberPad)
                    .disabled(entry.smart)
                Text("次")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 7)
            .frame(width: 68, height: 36)
            .background(
                LaPlumaPalette.cardMutedFill(colorScheme, style: .sheet),
                in: RoundedRectangle(cornerRadius: 10, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme, style: .sheet), lineWidth: 1)
            )

            // Row Actions (Move Up / Move Down / Delete)
            if !entry.smart {
                Menu {
                    Button {
                        var list = fightStages(at: taskIndex)
                        guard stageIndex > 0, list.indices.contains(stageIndex) else { return }
                        let item = list.remove(at: stageIndex)
                        list.insert(item, at: stageIndex - 1)
                        writeFightStages(list, at: taskIndex)
                    } label: {
                        Label("上移关卡", systemImage: "arrow.up")
                    }
                    .disabled(stageIndex == 0)

                    Button {
                        var list = fightStages(at: taskIndex)
                        guard stageIndex < list.count - 1, list.indices.contains(stageIndex) else { return }
                        let item = list.remove(at: stageIndex)
                        list.insert(item, at: stageIndex + 1)
                        writeFightStages(list, at: taskIndex)
                    } label: {
                        Label("下移关卡", systemImage: "arrow.down")
                    }
                    .disabled(stageIndex >= total - 1)

                    if total > 1 {
                        Divider()
                        Button(role: .destructive) {
                            var list = fightStages(at: taskIndex)
                            guard list.indices.contains(stageIndex) else { return }
                            list.remove(at: stageIndex)
                            writeFightStages(list, at: taskIndex)
                        } label: {
                            Label("删除此关卡", systemImage: "trash")
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: 26, height: 36)
                }
            }
        }
    }

    @ViewBuilder
    private func infrastParamsEditor(index: Int) -> some View {
        let modeOptions: [(String, String)] = [
            ("0", "默认换班"),
            ("10000", "自定义排班"),
            ("20000", "一键轮换"),
        ]
        let currentMode = taskFlow[index].params["mode"]?.stringValue ?? "0"
        let isCustomMode = (currentMode == "10000")

        let droneOptions: [(String, String)] = [
            ("_NotUse", "不使用"),
            ("Money", "龙门币"),
            ("SyntheticJade", "合成玉"),
            ("CombatRecord", "作战记录"),
            ("PureGold", "赤金"),
            ("OriginStone", "源石碎片"),
            ("Chip", "芯片"),
        ]
        let currentDrone = taskFlow[index].params["drones"]?.stringValue ?? "_NotUse"

        let currentFacilities = Set(
            taskFlow[index].params["facility"]?.stringArrayValue
                ?? ["Mfg", "Trade", "Power", "Control", "Reception", "Office", "Dorm"]
        )

        let thresholdValue = taskFlow[index].params["threshold"]?.doubleValue ?? 0.3
        let thresholdBinding = Binding<Double>(
            get: { max(0, min(1, thresholdValue)) },
            set: { newVal in
                let rounded = (newVal * 20).rounded() / 20
                taskFlow[index].params["threshold"] = .string(String(format: "%.2f", rounded))
                isDirty = true
            }
        )

        let filenameBinding = Binding<String>(
            get: { taskFlow[index].params["filename"]?.stringValue ?? "" },
            set: { taskFlow[index].params["filename"] = .string($0); isDirty = true }
        )

        let planIndexBinding = Binding<Int>(
            get: { taskFlow[index].params["plan_index"]?.intValue ?? 0 },
            set: { taskFlow[index].params["plan_index"] = .number(Double($0)); isDirty = true }
        )

        let fiammettaTargetsBinding = Binding<String>(
            get: { taskFlow[index].params["fiammetta_targets"]?.stringValue ?? "" },
            set: { taskFlow[index].params["fiammetta_targets"] = .string($0); isDirty = true }
        )

        VStack(alignment: .leading, spacing: 14) {
            // Mode Picker
            VStack(alignment: .leading, spacing: 6) {
                Text("基建换班模式")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    ForEach(modeOptions, id: \.0) { val, title in
                        let active = currentMode == val
                        Button(title) {
                            taskFlow[index].params["mode"] = .string(val)
                            isDirty = true
                        }
                        .font(.system(size: 12, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .background(active ? Color.accentColor : LaPlumaPalette.sheetChipFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .foregroundStyle(active ? .white : .secondary)
                        .buttonStyle(.plain)
                    }
                }
            }

            if isCustomMode {
                LaPlumaTextField(
                    label: "自定义排班 JSON 路径",
                    placeholder: "schedules/base.json",
                    text: filenameBinding
                )
                LaPlumaPillStepper(title: "排班方案序号（从 0 开始）", value: planIndexBinding, range: 0...16)
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text("无人机加速目标")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(droneOptions, id: \.0) { val, title in
                                let active = currentDrone == val
                                Button(title) {
                                    taskFlow[index].params["drones"] = .string(val)
                                    isDirty = true
                                }
                                .font(.system(size: 12, weight: .semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(active ? Color.accentColor : LaPlumaPalette.sheetChipFill(colorScheme), in: Capsule())
                                .foregroundStyle(active ? .white : .primary)
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }

            // Facilities Multi-Select Grid
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("启用设施（点击切换）")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text("已选 \(currentFacilities.count) 项")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                }

                LazyVGrid(
                    columns: [
                        GridItem(.flexible(), spacing: 6),
                        GridItem(.flexible(), spacing: 6),
                        GridItem(.flexible(), spacing: 6),
                    ],
                    spacing: 6
                ) {
                    ForEach(allFacilities, id: \.id) { fac in
                        let selected = currentFacilities.contains(fac.id)
                        Button {
                            var next = currentFacilities
                            if selected {
                                next.remove(fac.id)
                            } else {
                                next.insert(fac.id)
                            }
                            let ordered = allFacilities.map(\.id).filter { next.contains($0) }
                            taskFlow[index].params["facility"] = .array(ordered.map { .string($0) })
                            isDirty = true
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                    .font(.system(size: 11))
                                Text(fac.label)
                                    .font(.system(size: 12, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 7)
                            .background(
                                selected ? Color.accentColor.opacity(0.20) : LaPlumaPalette.sheetChipFill(colorScheme),
                                in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .strokeBorder(selected ? Color.accentColor.opacity(0.45) : .clear, lineWidth: 1)
                            )
                            .foregroundStyle(selected ? Color.accentColor : .secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Mood Threshold Slider
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("干员心情换班阈值")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text("\(Int((thresholdBinding.wrappedValue * 100).rounded()))% (\(String(format: "%.2f", thresholdBinding.wrappedValue)))")
                        .font(.system(size: 12, weight: .bold, design: .monospaced))
                        .foregroundStyle(Color.accentColor)
                }
                Slider(value: thresholdBinding, in: 0...1, step: 0.05)
                    .tint(Color.accentColor)
            }

            LaPlumaToggleRow(
                title: "自动补货（贸易站 / 制造站）",
                isOn: boolParamBinding(index: index, key: "replenish", default: false)
            )
            LaPlumaToggleRow(
                title: "会客室线索交流",
                isOn: boolParamBinding(index: index, key: "reception_clue_exchange", default: true)
            )

            // Expandable Advanced Base Options
            DisclosureGroup(isExpanded: $showAdvancedInfrast) {
                VStack(alignment: .leading, spacing: 10) {
                    LaPlumaToggleRow(
                        title: "宿舍优先未进驻干员",
                        isOn: boolParamBinding(index: index, key: "dorm_notstationed_enabled", default: false)
                    )
                    LaPlumaToggleRow(
                        title: "宿舍信赖优先",
                        isOn: boolParamBinding(index: index, key: "dorm_trust_enabled", default: false)
                    )
                    LaPlumaToggleRow(
                        title: "会客室信息板收集",
                        isOn: boolParamBinding(index: index, key: "reception_message_board", default: true)
                    )
                    LaPlumaToggleRow(
                        title: "自动向好友赠送线索",
                        isOn: boolParamBinding(index: index, key: "reception_send_clue", default: true)
                    )
                    LaPlumaToggleRow(
                        title: "训练室自动继续专精",
                        isOn: boolParamBinding(index: index, key: "continue_training", default: false)
                    )
                    LaPlumaToggleRow(
                        title: "启用菲亚梅塔恢复心情",
                        isOn: boolParamBinding(index: index, key: "fiammetta_recovery_enabled", default: false)
                    )
                    if taskFlow[index].params["fiammetta_recovery_enabled"]?.boolValue == true {
                        LaPlumaTextField(
                            label: "菲亚梅塔目标干员（逗号分隔）",
                            placeholder: "如 令,夕,阿米娅",
                            text: fiammettaTargetsBinding
                        )
                    }
                    Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)
                    Text("体系联动")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    LaPlumaToggleRow(
                        title: "红松骑士团体系",
                        isOn: boolParamBinding(index: index, key: "use_pinus_sylvestris", default: false)
                    )
                    LaPlumaToggleRow(
                        title: "感知信息体系",
                        isOn: boolParamBinding(index: index, key: "use_perception_information", default: false)
                    )
                    LaPlumaToggleRow(
                        title: "人间烟火体系",
                        isOn: boolParamBinding(index: index, key: "use_worldly_plight", default: false)
                    )
                    LaPlumaToggleRow(
                        title: "深海猎人体系",
                        isOn: boolParamBinding(index: index, key: "use_abyssal_hunter", default: false)
                    )
                }
                .padding(.top, 10)
            } label: {
                Text("高级排班与体系联动选项")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(.secondary)
            }
            .tint(Color.accentColor)
        }
    }

    @ViewBuilder
    private func recruitParamsEditor(index: Int) -> some View {
        VStack(spacing: 12) {
            LaPlumaToggleRow(title: "自动刷新 3 星词条", isOn: boolParamBinding(index: index, key: "refresh", default: true))
            LaPlumaToggleRow(title: "使用加急许可", isOn: boolParamBinding(index: index, key: "expedite", default: false))
            LaPlumaToggleRow(title: "保留支援机械词条", isOn: boolParamBinding(index: index, key: "skip_robot", default: true))
        }
    }

    @ViewBuilder
    private func mallParamsEditor(index: Int) -> some View {
        let buyFirstBinding = Binding<String>(
            get: { taskFlow[index].params["buy_first"]?.stringValue ?? "" },
            set: { taskFlow[index].params["buy_first"] = .string($0); isDirty = true }
        )
        let blacklistBinding = Binding<String>(
            get: { taskFlow[index].params["blacklist"]?.stringValue ?? "" },
            set: { taskFlow[index].params["blacklist"] = .string($0); isDirty = true }
        )
        VStack(spacing: 12) {
            LaPlumaToggleRow(title: "访问好友基建收信用", isOn: boolParamBinding(index: index, key: "visit_friends", default: true))
            LaPlumaToggleRow(title: "自动信用商店购物", isOn: boolParamBinding(index: index, key: "shopping", default: true))
            LaPlumaToggleRow(title: "仅购买打折商品", isOn: boolParamBinding(index: index, key: "only_buy_discount", default: false))
            LaPlumaToggleRow(title: "信用溢出时强制购买", isOn: boolParamBinding(index: index, key: "force_shopping_if_credit_full", default: false))
            LaPlumaTextField(label: "优先购买（逗号分隔）", placeholder: "招聘许可,龙门币", text: buyFirstBinding)
            LaPlumaTextField(label: "购物黑名单（逗号分隔）", placeholder: "加急许可,家具零件", text: blacklistBinding)
        }
    }

    @ViewBuilder
    private func startupParamsEditor(index: Int) -> some View {
        LaPlumaToggleRow(
            title: "启动前自动拉起游戏客户端",
            isOn: boolParamBinding(index: index, key: "startGameEnabled", default: true)
        )
    }

    @ViewBuilder
    private func awardParamsEditor(index: Int) -> some View {
        VStack(spacing: 12) {
            LaPlumaToggleRow(title: "领取日常 / 周常任务奖励", isOn: boolParamBinding(index: index, key: "award", default: true))
            LaPlumaToggleRow(title: "领取邮件奖励", isOn: boolParamBinding(index: index, key: "mail", default: true))
            LaPlumaToggleRow(title: "免费单抽 / 签到活动", isOn: boolParamBinding(index: index, key: "signinevent", default: true))
        }
    }

    @ViewBuilder
    private func closedownParamsEditor(index: Int) -> some View {
        VStack(spacing: 12) {
            LaPlumaToggleRow(title: "关闭前识别仓库库存", isOn: boolParamBinding(index: index, key: "recognizeDepotBeforeClose", default: false))
            LaPlumaToggleRow(title: "关闭前识别干员练度", isOn: boolParamBinding(index: index, key: "recognizeOperBoxBeforeClose", default: false))
        }
    }

    // MARK: - 3. Schedule Card

    private var scheduleCard: some View {
        LaPlumaSectionCard(
            icon: "clock.fill",
            title: "定时调度",
            subtitle: scheduleEnabled ? "已开启每日自动触发" : "未启用定时触发",
            tint: .orange
        ) {
            Toggle("", isOn: Binding(
                get: { scheduleEnabled },
                set: { newVal in
                    scheduleEnabled = newVal
                    isDirty = true
                }
            ))
            .labelsHidden()
            .tint(Color.accentColor)
        } bodyContent: {
            VStack(alignment: .leading, spacing: 12) {
                if scheduleTimes.isEmpty {
                    Text("尚未设置触发时间点")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(scheduleTimes, id: \.self) { time in
                                HStack(spacing: 6) {
                                    Text(time)
                                        .font(.system(size: 13.5, weight: .bold, design: .monospaced))
                                    Button {
                                        scheduleTimes.removeAll { $0 == time }
                                        isDirty = true
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(.system(size: 13))
                                            .foregroundStyle(.secondary)
                                    }
                                    .buttonStyle(.plain)
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                                .overlay(Capsule().strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                            }
                        }
                    }
                }

                Button {
                    showAddTimeSheet = true
                } label: {
                    Label("添加定时时间点", systemImage: "plus")
                        .font(.system(size: 12.5, weight: .semibold))
                        .padding(.horizontal, 12)
                        .frame(height: 26)
                }
                .buttonStyle(.glass)
            }
        }
    }

    // MARK: - Helpers & Actions

    private var addScheduleTimeSheet: some View {
        NavigationStack {
            VStack(spacing: 16) {
                DatePicker("选择每日时间", selection: $newScheduleDate, displayedComponents: .hourAndMinute)
                    .datePickerStyle(.wheel)
                    .labelsHidden()
            }
            .navigationTitle("添加定时")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { showAddTimeSheet = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("添加") {
                        let df = DateFormatter()
                        df.dateFormat = "HH:mm"
                        let formatted = df.string(from: newScheduleDate)
                        if !scheduleTimes.contains(formatted) {
                            scheduleTimes.append(formatted)
                            scheduleTimes.sort()
                            isDirty = true
                        }
                        showAddTimeSheet = false
                    }
                }
            }
        }
        .presentationDetents([.height(300)])
    }

    private func boolParamBinding(index: Int, key: String, default fallback: Bool) -> Binding<Bool> {
        Binding(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params[key]?.boolValue ?? fallback) : fallback },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params[key] = .bool($0)
                isDirty = true
            }
        )
    }

    private func addTask(commandID: String) {
        let item = AutomationTaskItem(
            id: "\(commandID)-\(Int(Date().timeIntervalSince1970))",
            commandId: commandID,
            name: AutomationTaskItem.defaultName(for: commandID),
            enabled: true,
            params: [:]
        )
        if commandID == "closedown" {
            taskFlow.append(item)
        } else if let closeIdx = taskFlow.firstIndex(where: { $0.resolvedCommandID == "closedown" }) {
            taskFlow.insert(item, at: closeIdx)
        } else {
            taskFlow.append(item)
        }
        showAdvancedInfrast = false
        editingTaskSheet = EditingTaskSheetID(id: item.id)
        isDirty = true
    }

    private func moveTask(from: Int, to: Int) {
        guard taskFlow.indices.contains(from), taskFlow.indices.contains(to), from != to else { return }
        withAnimation(.spring(duration: 0.25)) {
            let item = taskFlow.remove(at: from)
            taskFlow.insert(item, at: to)
        }
        isDirty = true
    }

    private func removeTask(at index: Int) {
        guard taskFlow.indices.contains(index) else { return }
        let removed = taskFlow.remove(at: index)
        if editingTaskSheet?.id == removed.id {
            editingTaskSheet = nil
        }
        isDirty = true
    }

    private func loadAll() async {
        isLoading = true
        defer { isLoading = false }
        async let autoCfg = try? appState.client.loadAutomationConfig()
        async let notifCfg = try? appState.client.fetchNotificationConfig()
        let (a, n) = await (autoCfg, notifCfg)
        if let a {
            taskFlow = a.taskFlow
            scheduleEnabled = a.schedule?.enabled == true
            scheduleTimes = a.schedule?.normalizedEntries.filter(\.enabled).map(\.time) ?? []
            isDirty = false
        }
        if let n {
            notifications = n
            isNotifDirty = false
        }
    }

    private func saveFlowAndSchedule() async {
        isSaving = true
        defer { isSaving = false }
        let entries = scheduleTimes.map { AutomationScheduleEntry(time: $0, enabled: true) }
        let payload = AutomationConfigPayload(
            taskFlow: taskFlow,
            schedule: AutomationScheduleConfig(enabled: scheduleEnabled, times: scheduleTimes, entries: entries)
        )
        do {
            try await appState.client.saveAutomationConfig(payload)
            if scheduleEnabled && !scheduleTimes.isEmpty {
                try await appState.client.setupSchedule(times: scheduleTimes, taskFlow: taskFlow)
            } else {
                try? await appState.client.stopSchedule()
            }
            isDirty = false
            appState.showToast("自动化配置已保存")
        } catch {
            appState.showToast("保存失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func runFlowNow() async {
        if isDirty { await saveFlowAndSchedule() }
        do {
            try await appState.client.executeAutomationFlow(taskFlow)
            appState.showToast("已开始执行今日流程")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }
}
