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
    @State private var scheduleEntries: [AutomationScheduleEntry] = []
    @State private var notifications = NotificationSettingsModel()

    @State private var isLoading = false
    @State private var isSaving = false
    @State private var isDirty = false
    @State private var isNotifDirty = false
    @State private var showAddTimeSheet = false
    @State private var showAdvancedInfrast = false
    @State private var showAdvancedFight = false
    @State private var showAdvancedRecruit = false
    @State private var isLoadingSmartStages = false
    @State private var newScheduleDate = Calendar.current.date(bySettingHour: 4, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var hapticTrigger = false

    private let availableCommands = ["startup", "fight", "infrast", "recruit", "mall", "award", "switchtheme", "closedown"]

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
        ("Recycle", "回收站"),
        ("AssistantChange", "副手换人"),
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
                    } else if let execSummary = recentExecutionSummary {
                        recentExecutionSummaryCard(title: execSummary.title, detail: execSummary.detail)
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
            .scrollEdgeEffectStyle(.soft, for: .all)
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
                    .scrollIndicators(.hidden)
            }
            .sheet(isPresented: $showAddTimeSheet) {
                addScheduleTimeSheet
                    .scrollIndicators(.hidden)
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
        case "switchtheme": return "paintpalette.fill"
        case "closedown": return "power"
        case "annihilation": return PrtsGlyph.annihilation.assetName
        default: return PrtsGlyph.automation.assetName
        }
    }

    private var recentExecutionSummary: (title: String, detail: String)? {
        let exec = appState.snapshot.execution
        let task = exec.resolvedLastTaskName
        let summary = exec.resolvedLastSummaryText
        guard task != nil || summary != nil else { return nil }
        return (task ?? "最近流程执行", summary ?? "已完成")
    }

    private func recentExecutionSummaryCard(title: String, detail: String) -> some View {
        let hasError = detail.contains("失败") || detail.contains("错误")
        let tint: Color = hasError ? .orange : .green
        return LaPlumaCard(cornerRadius: 18, padding: 14) {
            HStack(spacing: 12) {
                Image(systemName: hasError ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(width: 34, height: 34)
                    .background(tint.opacity(0.16), in: Circle())

                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 14, weight: .bold))
                        .lineLimit(1)
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }

                Spacer(minLength: 8)

                Button {
                    appState.openMore(.logs)
                } label: {
                    Text("日志")
                        .font(.system(size: 12, weight: .semibold))
                }
                .buttonStyle(.glass)
            }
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

    // MARK: - 2. Native iOS Sheet Drawer Parameter Editor (Official SwiftUI Form)

    private func sheetDetents(for commandID: String) -> Set<PresentationDetent> {
        switch commandID.lowercased() {
        case "fight", "infrast", "mall":
            return [.fraction(0.76), .large]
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
                Form {
                    Section {
                        Toggle(isOn: Binding(
                            get: { taskFlow.indices.contains(index) ? taskFlow[index].enabled : false },
                            set: { newVal in
                                guard taskFlow.indices.contains(index) else { return }
                                taskFlow[index].enabled = newVal
                                isDirty = true
                            }
                        )) {
                            HStack(spacing: 10) {
                                LaPlumaGlyphView(stepIcon, size: stepIcon.hasPrefix("prts-") ? 18 : 15, weight: .semibold)
                                    .foregroundStyle(Color.accentColor)
                                    .frame(width: 28, height: 28)
                                    .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("启用「\(task.displayName)」")
                                        .font(.body.weight(.medium))
                                    Text(task.enabled ? "第 \(index + 1) 步 · 已纳入每日自动流程" : "当前已暂停，执行时跳过")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }

                    switch task.resolvedCommandID {
                    case "fight":
                        fightParamsFormSections(index: index)
                    case "infrast":
                        infrastParamsFormSections(index: index)
                    case "recruit":
                        recruitParamsFormSections(index: index)
                    case "mall":
                        mallParamsFormSections(index: index)
                    case "startup":
                        startupParamsFormSections(index: index)
                    case "award":
                        awardParamsFormSections(index: index)
                    case "switchtheme":
                        switchThemeParamsFormSections(index: index)
                    case "closedown":
                        closedownParamsFormSections(index: index)
                    default:
                        Section {
                            Text("此步骤的进阶参数已完整保留。")
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .tint(Color.accentColor)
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
                            .disabled(isSaving)
                        } else {
                            Button("完成") {
                                editingTaskSheet = nil
                            }
                        }
                    }
                }
            }
            .presentationDetents(sheetDetents(for: task.resolvedCommandID))
            .presentationDragIndicator(.visible)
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
    private func fightParamsFormSections(index: Int) -> some View {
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
        let expiryUnitBinding = Binding<String>(
            get: { expiryUnit },
            set: { uVal in
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["expiryUnit"] = .string(uVal)
                let resetKey = uVal == "bottles" ? "medicineExpireDays" : "expiringMedicine"
                taskFlow[index].params[resetKey] = .number(0)
                isDirty = true
            }
        )
        let activeExpiryKey = expiryUnit == "bottles" ? "expiringMedicine" : "medicineExpireDays"
        let expiryBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params[activeExpiryKey]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params[activeExpiryKey] = .number(Double($0))
                isDirty = true
            }
        )
        let seriesBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["series"]?.stringValue ?? "0") : "0" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["series"] = .string($0)
                isDirty = true
            }
        )
        let seriesOptions: [(String, String)] = [
            ("-1", "禁用"),
            ("0", "自动"),
            ("1", "1 次"),
            ("2", "2 次"),
            ("3", "3 次"),
            ("4", "4 次"),
            ("5", "5 次"),
            ("6", "6 次"),
            ("7", "7 次"),
            ("8", "8 次"),
            ("9", "9 次"),
            ("10", "10 次"),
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

        // 1. Multi-Stage Queue Section
        Section {
            ForEach(Array(stages.enumerated()), id: \.offset) { stageIdx, entry in
                fightStageFormRow(taskIndex: index, stageIndex: stageIdx, total: stages.count, entry: entry)
            }
            .onMove { source, destination in
                var list = fightStages(at: index)
                list.move(fromOffsets: source, toOffset: destination)
                writeFightStages(list, at: index)
            }

            Button {
                var next = stages
                next.append(FightStageEntry(stage: "", times: "", pinned: false, smart: false, trainingOperators: [], extra: [:]))
                writeFightStages(next, at: index)
            } label: {
                Label("添加空白关卡", systemImage: "plus.circle.fill")
            }

            Menu {
                let openList = appState.snapshot.openStages
                if !openList.isEmpty {
                    Section("今日开放") {
                        ForEach(openList, id: \.stage) { st in
                            Button("\(st.stage) · \(st.name)") {
                                appendOrFillFightStage(st.stage, at: index)
                            }
                        }
                    }
                }
                Section("常用关卡") {
                    ForEach(fightStagePresets, id: \.code) { preset in
                        Button("\(preset.code) · \(preset.label)") {
                            appendOrFillFightStage(preset.code, at: index)
                        }
                    }
                }
            } label: {
                Label("从今日开放 / 常用关卡添加", systemImage: "list.bullet.rectangle.portrait")
            }
        } header: {
            HStack {
                Text("关卡计划")
                Spacer()
                Text(validCount > 0 ? "\(validCount) 个关卡" : "尚未配置")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } footer: {
            Text("左滑可删除、右滑可置顶；HD-数字代表活动关，次数留空为刷完理智。")
        }

        // 2. Smart Training Integration Section
        Section {
            HStack(spacing: 10) {
                LaPlumaGlyphView(.training, size: 17)
                    .foregroundStyle(hasSmart ? Color.accentColor : .secondary)
                    .frame(width: 26, height: 26)
                VStack(alignment: .leading, spacing: 2) {
                    Text("智能养成关卡")
                        .font(.body)
                    Text(smartDesc)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 8)
                Button(role: hasSmart ? .destructive : nil) {
                    hapticTrigger.toggle()
                    Task { await toggleSmartTrainingStages(at: index) }
                } label: {
                    if isLoadingSmartStages {
                        ProgressView()
                    } else {
                        Text(hasSmart ? "移除" : "加入")
                            .fontWeight(.medium)
                    }
                }
                .disabled(isLoadingSmartStages)
            }
        }

        // 3. Combat Parameters Section
        Section("作战参数") {
            Picker("代理连战模式", selection: seriesBinding) {
                ForEach(seriesOptions, id: \.0) { val, title in
                    Text(title).tag(val)
                }
            }

            LabeledContent("掉落目标") {
                TextField("如 30011=10,30062=5", text: dropsBinding)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
        }

        // 4. Sanity Consumption Section
        Section {
            Stepper(value: medBinding, in: 0...99) {
                LabeledContent("使用理智药上限", value: medBinding.wrappedValue == 0 ? "不使用" : "\(medBinding.wrappedValue) 瓶")
                    .monospacedDigit()
            }

            Picker("临期药计量方式", selection: expiryUnitBinding) {
                Text("按过期天数").tag("days")
                Text("按瓶数").tag("bottles")
            }

            Stepper(value: expiryBinding, in: 0...99) {
                let unitStr = expiryUnit == "bottles" ? "瓶" : "天"
                LabeledContent("临期理智药", value: expiryBinding.wrappedValue == 0 ? "不启用" : "\(expiryBinding.wrappedValue) \(unitStr)")
                    .monospacedDigit()
            }

            Stepper(value: stoneBinding, in: 0...20) {
                LabeledContent("使用源石上限", value: stoneBinding.wrappedValue == 0 ? "不使用" : "\(stoneBinding.wrappedValue) 颗")
                    .monospacedDigit()
            }
        } header: {
            Text("理智药与源石")
        }

        // 5. Advanced Fight Options Section
        Section("高级选项") {
            DisclosureGroup("省理智与掉落汇报", isExpanded: $showAdvancedFight) {
                Toggle("省理智模式（DrGrandet）", isOn: boolParamBinding(index: index, key: "DrGrandet", default: false))

                Toggle("汇报掉落至企鹅物流", isOn: boolParamBinding(index: index, key: "report_to_penguin", default: false))
                if taskFlow.indices.contains(index), taskFlow[index].params["report_to_penguin"]?.boolValue == true {
                    LabeledContent("企鹅物流 ID") {
                        TextField("留空匿名", text: penguinIdBinding)
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }
                }

                Toggle("汇报掉落至一图流", isOn: boolParamBinding(index: index, key: "report_to_yituliu", default: false))
                if taskFlow.indices.contains(index), taskFlow[index].params["report_to_yituliu"]?.boolValue == true {
                    LabeledContent("一图流 ID") {
                        TextField("留空匿名", text: yituliuIdBinding)
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }
                }
            }
        }
    }

    private func fightStageFormRow(taskIndex: Int, stageIndex: Int, total: Int, entry: FightStageEntry) -> some View {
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

        return HStack(spacing: 8) {
            if entry.smart {
                LaPlumaGlyphView(.training, size: 15)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 20)
            } else if entry.pinned {
                Image(systemName: "pin.fill")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.orange)
                    .frame(width: 20)
            } else {
                Text("\(stageIndex + 1)")
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .frame(width: 20)
            }

            TextField("1-7 或 HD-7", text: nameBinding)
                .font(.body.weight(.medium))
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
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 4)
                }
            }

            Divider()
                .frame(height: 18)

            HStack(spacing: 2) {
                TextField("无限", text: timesBinding)
                    .font(.callout)
                    .monospacedDigit()
                    .multilineTextAlignment(.trailing)
                    .keyboardType(.numberPad)
                    .frame(width: 44)
                    .disabled(entry.smart)
                Text("次")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            if !entry.smart && total > 1 {
                Button(role: .destructive) {
                    var list = fightStages(at: taskIndex)
                    guard list.indices.contains(stageIndex) else { return }
                    list.remove(at: stageIndex)
                    writeFightStages(list, at: taskIndex)
                } label: {
                    Label("删除", systemImage: "trash")
                }
            }
        }
        .swipeActions(edge: .leading) {
            if !entry.smart {
                Button {
                    var list = fightStages(at: taskIndex)
                    guard list.indices.contains(stageIndex) else { return }
                    list[stageIndex].pinned.toggle()
                    writeFightStages(list, at: taskIndex)
                } label: {
                    Label(entry.pinned ? "取消置顶" : "置顶", systemImage: entry.pinned ? "pin.slash" : "pin")
                }
                .tint(.orange)
            }
        }
        .contextMenu {
            if !entry.smart {
                Button {
                    var list = fightStages(at: taskIndex)
                    guard list.indices.contains(stageIndex) else { return }
                    list[stageIndex].pinned.toggle()
                    writeFightStages(list, at: taskIndex)
                } label: {
                    Label(entry.pinned ? "取消置顶" : "置顶关卡", systemImage: entry.pinned ? "pin.slash" : "pin")
                }

                if stageIndex > 0 {
                    Button {
                        var list = fightStages(at: taskIndex)
                        let item = list.remove(at: stageIndex)
                        list.insert(item, at: stageIndex - 1)
                        writeFightStages(list, at: taskIndex)
                    } label: {
                        Label("上移关卡", systemImage: "arrow.up")
                    }
                }

                if stageIndex < total - 1 {
                    Button {
                        var list = fightStages(at: taskIndex)
                        let item = list.remove(at: stageIndex)
                        list.insert(item, at: stageIndex + 1)
                        writeFightStages(list, at: taskIndex)
                    } label: {
                        Label("下移关卡", systemImage: "arrow.down")
                    }
                }

                if total > 1 {
                    Divider()
                    Button(role: .destructive) {
                        var list = fightStages(at: taskIndex)
                        list.remove(at: stageIndex)
                        writeFightStages(list, at: taskIndex)
                    } label: {
                        Label("删除此关卡", systemImage: "trash")
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func infrastParamsFormSections(index: Int) -> some View {
        let modeBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["mode"]?.stringValue ?? "0") : "0" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["mode"] = .string($0)
                isDirty = true
            }
        )
        let isCustomMode = (modeBinding.wrappedValue == "10000")

        let droneOptions: [(String, String)] = [
            ("_NotUse", "不使用"),
            ("Money", "龙门币"),
            ("SyntheticJade", "合成玉"),
            ("CombatRecord", "作战记录"),
            ("PureGold", "赤金"),
            ("OriginStone", "源石碎片"),
            ("Chip", "芯片"),
        ]
        let droneBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["drones"]?.stringValue ?? "_NotUse") : "_NotUse" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["drones"] = .string($0)
                isDirty = true
            }
        )

        let currentFacilities = Set(
            (taskFlow.indices.contains(index) ? taskFlow[index].params["facility"]?.stringArrayValue : nil)
                ?? ["Mfg", "Trade", "Power", "Control", "Reception", "Office", "Dorm"]
        )

        let thresholdValue = taskFlow.indices.contains(index) ? (taskFlow[index].params["threshold"]?.doubleValue ?? 0.3) : 0.3
        let thresholdBinding = Binding<Double>(
            get: { max(0, min(1, thresholdValue)) },
            set: { newVal in
                guard taskFlow.indices.contains(index) else { return }
                let rounded = (newVal * 20).rounded() / 20
                taskFlow[index].params["threshold"] = .string(String(format: "%.2f", rounded))
                isDirty = true
            }
        )

        let filenameBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["filename"]?.stringValue ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["filename"] = .string($0)
                isDirty = true
            }
        )

        let planIndexBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["plan_index"]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["plan_index"] = .number(Double($0))
                isDirty = true
            }
        )

        let fiammettaTargetsBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["fiammetta_targets"]?.commaJoinedString ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["fiammetta_targets"] = .string($0)
                isDirty = true
            }
        )

        Section("换班与无人机") {
            Picker("换班模式", selection: modeBinding) {
                Text("默认换班").tag("0")
                Text("自定义排班").tag("10000")
                Text("一键轮换").tag("20000")
            }

            if isCustomMode {
                LabeledContent("排班文件") {
                    TextField("schedules/base.json", text: filenameBinding)
                        .multilineTextAlignment(.trailing)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
                Stepper(value: planIndexBinding, in: 0...16) {
                    LabeledContent("排班方案序号", value: "#\(planIndexBinding.wrappedValue)")
                        .monospacedDigit()
                }
            } else {
                Picker("无人机加速目标", selection: droneBinding) {
                    ForEach(droneOptions, id: \.0) { val, title in
                        Text(title).tag(val)
                    }
                }
            }

            NavigationLink {
                List {
                    ForEach(allFacilities, id: \.id) { fac in
                        let selected = currentFacilities.contains(fac.id)
                        Button {
                            guard taskFlow.indices.contains(index) else { return }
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
                            HStack {
                                Text(fac.label)
                                    .foregroundStyle(.primary)
                                Spacer()
                                if selected {
                                    Image(systemName: "checkmark")
                                        .fontWeight(.semibold)
                                        .foregroundStyle(Color.accentColor)
                                }
                            }
                        }
                    }
                }
                .navigationTitle("启用设施")
                .navigationBarTitleDisplayMode(.inline)
            } label: {
                LabeledContent("启用设施", value: "\(currentFacilities.count)/\(allFacilities.count) 项")
            }
        }

        Section("心情与基础设置") {
            VStack(alignment: .leading, spacing: 6) {
                LabeledContent("干员心情换班阈值", value: "\(Int((thresholdBinding.wrappedValue * 100).rounded()))%")
                    .monospacedDigit()
                Slider(value: thresholdBinding, in: 0...1, step: 0.05)
            }
            Toggle("自动补货（贸易站 / 制造站）", isOn: boolParamBinding(index: index, key: "replenish", default: false))
            Toggle("会客室线索交流", isOn: boolParamBinding(index: index, key: "reception_clue_exchange", default: true))
        }

        Section("高级排班与体系联动") {
            DisclosureGroup("展开高级选项", isExpanded: $showAdvancedInfrast) {
                Toggle("宿舍优先未进驻干员", isOn: boolParamBinding(index: index, key: "dorm_notstationed_enabled", default: false))
                Toggle("宿舍信赖优先", isOn: boolParamBinding(index: index, key: "dorm_trust_enabled", default: false))
                Toggle("会客室信息板收集", isOn: boolParamBinding(index: index, key: "reception_message_board", default: true))
                Toggle("自动向好友赠送线索", isOn: boolParamBinding(index: index, key: "reception_send_clue", default: true))
                Toggle("训练室自动继续专精", isOn: boolParamBinding(index: index, key: "continue_training", default: false))
                Toggle("启用菲亚梅塔恢复心情", isOn: boolParamBinding(index: index, key: "fiammetta_recovery_enabled", default: false))
                if taskFlow.indices.contains(index), taskFlow[index].params["fiammetta_recovery_enabled"]?.boolValue == true {
                    LabeledContent("菲亚梅塔目标") {
                        TextField("令,夕,阿米娅", text: fiammettaTargetsBinding)
                            .multilineTextAlignment(.trailing)
                    }
                }
                Toggle("红松骑士团体系", isOn: boolParamBinding(index: index, key: "use_pinus_sylvestris", default: false))
                Toggle("感知信息体系", isOn: boolParamBinding(index: index, key: "use_perception_information", default: false))
                Toggle("人间烟火体系", isOn: boolParamBinding(index: index, key: "use_worldly_plight", default: false))
                Toggle("深海猎人体系", isOn: boolParamBinding(index: index, key: "use_abyssal_hunter", default: false))
            }
        }
    }

    @ViewBuilder
    private func recruitParamsFormSections(index: Int) -> some View {
        let selectStars = Set(
            (taskFlow.indices.contains(index) ? taskFlow[index].params["select"]?.intArrayValue : nil) ?? [4, 5, 6]
        )
        let confirmStars = Set(
            (taskFlow.indices.contains(index) ? taskFlow[index].params["confirm"]?.intArrayValue : nil) ?? [3, 4]
        )
        let timesBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["times"]?.intValue ?? 4) : 4 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["times"] = .number(Double($0))
                isDirty = true
            }
        )
        let reservePermitBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["level3_recruitment_permit_reserve"]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["level3_recruitment_permit_reserve"] = .number(Double($0))
                isDirty = true
            }
        )
        let expediteTimesBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["expedite_times"]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["expedite_times"] = .number(Double($0))
                isDirty = true
            }
        )
        let preserveTagsBinding = Binding<String>(
            get: {
                guard taskFlow.indices.contains(index) else { return "支援机械" }
                if let joined = taskFlow[index].params["preserve_tags"]?.commaJoinedString {
                    return joined
                }
                return (taskFlow[index].params["skip_robot"]?.boolValue ?? true) ? "支援机械" : ""
            },
            set: { raw in
                guard taskFlow.indices.contains(index) else { return }
                let tags = raw.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
                taskFlow[index].params["preserve_tags"] = .string(tags.joined(separator: ","))
                taskFlow[index].params["skip_robot"] = .bool(tags.contains("支援机械"))
                isDirty = true
            }
        )
        let firstTagsBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["first_tags"]?.commaJoinedString ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["first_tags"] = .string($0)
                isDirty = true
            }
        )
        let extraTagsModeBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["extra_tags_mode"]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["extra_tags_mode"] = .number(Double($0))
                isDirty = true
            }
        )
        let serverBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["server"]?.stringValue ?? "CN") : "CN" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["server"] = .string($0)
                isDirty = true
            }
        )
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

        Section("刷新与星级策略") {
            Toggle("自动刷新 3 星词条", isOn: boolParamBinding(index: index, key: "refresh", default: true))
            if taskFlow.indices.contains(index), taskFlow[index].params["refresh"]?.boolValue ?? true {
                Toggle("无招聘许可时仍刷新", isOn: boolParamBinding(index: index, key: "force_refresh", default: true))
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("勾选星级（选择标签）")
                    .font(.subheadline)
                HStack(spacing: 8) {
                    ForEach([3, 4, 5, 6], id: \.self) { star in
                        let active = selectStars.contains(star)
                        Button {
                            guard taskFlow.indices.contains(index) else { return }
                            var next = selectStars
                            if active { next.remove(star) } else { next.insert(star) }
                            taskFlow[index].params["select"] = .array(next.sorted().map { .number(Double($0)) })
                            isDirty = true
                        } label: {
                            Text("\(star)★")
                                .font(.caption.weight(.bold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(active ? Color.accentColor.opacity(0.20) : Color(.tertiarySystemFill), in: Capsule())
                                .foregroundStyle(active ? Color.accentColor : .secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(.vertical, 2)

            VStack(alignment: .leading, spacing: 8) {
                Text("确认招募星级")
                    .font(.subheadline)
                HStack(spacing: 8) {
                    ForEach([3, 4, 5, 6], id: \.self) { star in
                        let active = confirmStars.contains(star)
                        Button {
                            guard taskFlow.indices.contains(index) else { return }
                            var next = confirmStars
                            if active { next.remove(star) } else { next.insert(star) }
                            taskFlow[index].params["confirm"] = .array(next.sorted().map { .number(Double($0)) })
                            isDirty = true
                        } label: {
                            Text("\(star)★")
                                .font(.caption.weight(.bold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(active ? Color.orange.opacity(0.20) : Color(.tertiarySystemFill), in: Capsule())
                                .foregroundStyle(active ? Color.orange : .secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(.vertical, 2)
        }

        Section("次数、加急与保留词条") {
            Stepper(value: timesBinding, in: 0...99) {
                LabeledContent("招募次数", value: timesBinding.wrappedValue == 0 ? "仅计算" : "\(timesBinding.wrappedValue) 次")
                    .monospacedDigit()
            }
            Stepper(value: reservePermitBinding, in: 0...99) {
                LabeledContent("3 星许可保留数", value: reservePermitBinding.wrappedValue == 0 ? "不保留" : "\(reservePermitBinding.wrappedValue) 张")
                    .monospacedDigit()
            }
            Toggle("使用加急许可", isOn: boolParamBinding(index: index, key: "expedite", default: false))
            if taskFlow.indices.contains(index), taskFlow[index].params["expedite"]?.boolValue == true {
                Stepper(value: expediteTimesBinding, in: 0...99) {
                    LabeledContent("加急次数", value: expediteTimesBinding.wrappedValue == 0 ? "不限" : "\(expediteTimesBinding.wrappedValue) 次")
                        .monospacedDigit()
                }
            }
            LabeledContent("保留标签") {
                TextField("支援机械,高级资深干员", text: preserveTagsBinding)
                    .multilineTextAlignment(.trailing)
            }
        }

        Section("高级公招设置") {
            DisclosureGroup("展开高级选项", isExpanded: $showAdvancedRecruit) {
                LabeledContent("优先标签") {
                    TextField("逗号分隔", text: firstTagsBinding)
                        .multilineTextAlignment(.trailing)
                }
                Picker("额外词条模式", selection: extraTagsModeBinding) {
                    Text("默认（0）").tag(0)
                    Text("选满 3 个词条（1）").tag(1)
                    Text("随机加选（2）").tag(2)
                }
                Toggle("自动设置招募时长", isOn: boolParamBinding(index: index, key: "set_time", default: true))
                Toggle("仅计算不招募", isOn: boolParamBinding(index: index, key: "calculationOnly", default: false))
                Picker("上报服务器", selection: serverBinding) {
                    Text("国服 (CN)").tag("CN")
                    Text("美服 (US)").tag("US")
                    Text("日服 (JP)").tag("JP")
                    Text("韩服 (KR)").tag("KR")
                }
                Toggle("上报企鹅物流", isOn: boolParamBinding(index: index, key: "report_to_penguin", default: false))
                if taskFlow.indices.contains(index), taskFlow[index].params["report_to_penguin"]?.boolValue == true {
                    LabeledContent("企鹅物流 ID") {
                        TextField("可选", text: penguinIdBinding)
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                    }
                }
                Toggle("上报一图流", isOn: boolParamBinding(index: index, key: "report_to_yituliu", default: false))
                if taskFlow.indices.contains(index), taskFlow[index].params["report_to_yituliu"]?.boolValue == true {
                    LabeledContent("一图流 ID") {
                        TextField("可选", text: yituliuIdBinding)
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func mallParamsFormSections(index: Int) -> some View {
        let buyFirstBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["buy_first"]?.commaJoinedString ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["buy_first"] = .string($0)
                isDirty = true
            }
        )
        let blacklistBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["blacklist"]?.commaJoinedString ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["blacklist"] = .string($0)
                isDirty = true
            }
        )
        let formationBinding = Binding<Int>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["formation_index"]?.intValue ?? 0) : 0 },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["formation_index"] = .number(Double($0))
                isDirty = true
            }
        )

        Section("信用与购物") {
            Toggle("访问好友基建收信用", isOn: boolParamBinding(index: index, key: "visit_friends", default: true))
            Toggle("自动信用商店购物", isOn: boolParamBinding(index: index, key: "shopping", default: true))
            Toggle("仅购买打折商品", isOn: boolParamBinding(index: index, key: "only_buy_discount", default: false))
            Toggle("保留 300 信用", isOn: boolParamBinding(index: index, key: "reserve_max_credit", default: false))
            Toggle("信用溢出时强制购买", isOn: boolParamBinding(index: index, key: "force_shopping_if_credit_full", default: false))
            Toggle("信用助战（OF-1）", isOn: boolParamBinding(index: index, key: "credit_fight", default: false))
            if taskFlow.indices.contains(index), taskFlow[index].params["credit_fight"]?.boolValue == true {
                Picker("助战编队", selection: formationBinding) {
                    Text("当前编队").tag(0)
                    ForEach(1...4, id: \.self) { n in
                        Text("编队 \(n)").tag(n)
                    }
                }
            }
        }

        Section("购物清单（逗号分隔）") {
            LabeledContent("优先购买") {
                TextField("招聘许可,龙门币", text: buyFirstBinding)
                    .multilineTextAlignment(.trailing)
            }
            LabeledContent("购物黑名单") {
                TextField("加急许可,家具零件", text: blacklistBinding)
                    .multilineTextAlignment(.trailing)
            }
        }
    }

    @ViewBuilder
    private func startupParamsFormSections(index: Int) -> some View {
        let clientTypeBinding = Binding<String>(
            get: {
                guard taskFlow.indices.contains(index),
                      let raw = taskFlow[index].params["clientType"]?.stringValue,
                      !raw.isEmpty
                else { return "Official" }
                switch raw {
                case "YoStarEN": return "YostarEN"
                case "YoStarJP": return "YostarJP"
                case "YoStarKR": return "YostarKR"
                default: return raw
                }
            },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["clientType"] = .string($0)
                isDirty = true
            }
        )
        let accountNameBinding = Binding<String>(
            get: { taskFlow.indices.contains(index) ? (taskFlow[index].params["accountName"]?.stringValue ?? "") : "" },
            set: {
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["accountName"] = .string($0)
                isDirty = true
            }
        )

        Section("启动设置") {
            Toggle("启动前自动拉起游戏客户端", isOn: boolParamBinding(index: index, key: "startGameEnabled", default: true))
            Picker("客户端类型", selection: clientTypeBinding) {
                Text("官服").tag("Official")
                Text("B 服").tag("Bilibili")
                Text("繁中服").tag("Txwy")
                Text("美服").tag("YostarEN")
                Text("日服").tag("YostarJP")
                Text("韩服").tag("YostarKR")
            }
            LabeledContent("切换账号") {
                TextField("留空不切换", text: accountNameBinding)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
        }
    }

    @ViewBuilder
    private func awardParamsFormSections(index: Int) -> some View {
        Section("常规奖励") {
            Toggle("每日 / 周常任务奖励", isOn: boolParamBinding(index: index, key: "award", default: true))
            Toggle("邮件奖励", isOn: boolParamBinding(index: index, key: "mail", default: true))
            Toggle("公招奖励", isOn: boolParamBinding(index: index, key: "recruit", default: false))
        }
        Section("活动与限时奖励") {
            Toggle("合成玉奖励", isOn: boolParamBinding(index: index, key: "orundum", default: false))
            Toggle("采矿奖励", isOn: boolParamBinding(index: index, key: "mining", default: false))
            Toggle("特别通行证", isOn: boolParamBinding(index: index, key: "specialaccess", default: false))
            Toggle("限时签到奖励（横向版式）", isOn: boolParamBinding(index: index, key: "signinevent", default: false))
        }
    }

    @ViewBuilder
    private func switchThemeParamsFormSections(index: Int) -> some View {
        let themesBinding = Binding<String>(
            get: {
                guard taskFlow.indices.contains(index) else { return "" }
                if case .string(let s) = taskFlow[index].params["themes"] { return s }
                if case .array(let arr) = taskFlow[index].params["themes"] {
                    return arr.compactMap(\.stringValue).joined(separator: ", ")
                }
                return ""
            },
            set: { newVal in
                guard taskFlow.indices.contains(index) else { return }
                taskFlow[index].params["themes"] = .string(newVal)
                isDirty = true
            }
        )
        Section {
            TextField("例如：日间 或 夜间, 银凇", text: themesBinding)
                .autocorrectionDisabled()

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(["日间", "夜间", "银凇", "远航"], id: \.self) { preset in
                        Button(preset) {
                            themesBinding.wrappedValue = preset
                        }
                        .font(.system(size: 12, weight: .semibold))
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    }
                }
                .padding(.vertical, 2)
            }
        } header: {
            Text("主界面装扮主题")
        } footer: {
            Text("需与游戏内主界面装扮名称一致；填多个用逗号分隔时每次随机切换，留空则跳过。建议流程开头切「日间」提升识别稳定性，结束前再切回喜欢的主题。")
        }
    }

    @ViewBuilder
    private func closedownParamsFormSections(index: Int) -> some View {
        Section("结束前识别") {
            Toggle("关闭前识别仓库库存", isOn: boolParamBinding(index: index, key: "recognizeDepotBeforeClose", default: false))
            Toggle("关闭前识别干员练度", isOn: boolParamBinding(index: index, key: "recognizeOperBoxBeforeClose", default: false))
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
                if scheduleEntries.isEmpty {
                    Text("尚未设置触发时间点")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(scheduleEntries) { entry in
                                HStack(spacing: 6) {
                                    Button {
                                        if let idx = scheduleEntries.firstIndex(where: { $0.time == entry.time }) {
                                            scheduleEntries[idx].enabled.toggle()
                                            isDirty = true
                                        }
                                    } label: {
                                        HStack(spacing: 5) {
                                            Circle()
                                                .fill(entry.enabled ? Color.accentColor : Color.secondary.opacity(0.4))
                                                .frame(width: 6, height: 6)
                                            Text(entry.time)
                                                .font(.system(size: 13.5, weight: .bold, design: .monospaced))
                                                .foregroundStyle(entry.enabled ? .primary : .secondary)
                                        }
                                    }
                                    .buttonStyle(.plain)
                                    Button {
                                        scheduleEntries.removeAll { $0.time == entry.time }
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
                                .opacity(entry.enabled ? 1 : 0.65)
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
                        if let idx = scheduleEntries.firstIndex(where: { $0.time == formatted }) {
                            scheduleEntries[idx].enabled = true
                            isDirty = true
                        } else {
                            scheduleEntries.append(AutomationScheduleEntry(time: formatted, enabled: true))
                            scheduleEntries.sort { $0.time < $1.time }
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

    private func defaultTaskType(for commandID: String) -> String {
        switch commandID {
        case "startup": return "StartUp"
        case "fight": return "Fight"
        case "infrast": return "Infrast"
        case "recruit": return "Recruit"
        case "mall": return "Mall"
        case "award": return "Award"
        case "switchtheme": return "SwitchTheme"
        case "closedown": return "CloseDown"
        default: return commandID
        }
    }

    private func addTask(commandID: String) {
        let initialParams: [String: JSONValue] = commandID == "switchtheme" ? ["themes": .string("日间")] : [:]
        let item = AutomationTaskItem(
            id: "\(commandID)-\(Int(Date().timeIntervalSince1970))",
            commandId: commandID,
            taskType: defaultTaskType(for: commandID),
            name: AutomationTaskItem.defaultName(for: commandID),
            enabled: true,
            params: initialParams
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
            scheduleEntries = a.schedule?.normalizedEntries ?? []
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
        let enabledTimes = scheduleEntries.filter(\.enabled).map(\.time)
        let payload = AutomationConfigPayload(
            taskFlow: taskFlow,
            schedule: AutomationScheduleConfig(enabled: scheduleEnabled, times: enabledTimes, entries: scheduleEntries)
        )
        do {
            try await appState.client.saveAutomationConfig(payload)
            if scheduleEnabled && !enabledTimes.isEmpty {
                try await appState.client.setupSchedule(times: enabledTimes, taskFlow: taskFlow)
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
