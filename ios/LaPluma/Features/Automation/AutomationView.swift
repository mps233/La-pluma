import LaPlumaCore
import SwiftUI

struct AutomationView: View {
    @Environment(AppState.self) private var appState
    @State private var taskFlow: [AutomationTaskItem] = []
    @State private var scheduleEnabled = false
    @State private var scheduleTimes: [String] = []
    @State private var isLoading = false
    @State private var isSaving = false
    @State private var isDirty = false
    @State private var editingTask: AutomationTaskItem?
    @State private var showAddTimeSheet = false
    @State private var showWebEditor = false
    @State private var newScheduleDate = Calendar.current.date(bySettingHour: 4, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var hapticTrigger = false

    private let availableCommands = ["startup", "fight", "infrast", "recruit", "mall", "award", "closedown"]

    var body: some View {
        NavigationStack {
            List {
                if appState.isFlowRunning {
                    Section {
                        runningBanner
                    }
                }

                Section {
                    if isLoading && taskFlow.isEmpty {
                        HStack {
                            Spacer()
                            ProgressView("加载任务流…")
                            Spacer()
                        }
                        .padding(.vertical, 20)
                    } else if taskFlow.isEmpty {
                        ContentUnavailableView(
                            "暂无自动化步骤",
                            systemImage: "infinity",
                            description: Text("点击右上角 + 添加启动、作战、基建、公招等步骤")
                        )
                    } else {
                        ForEach(taskFlow) { task in
                            taskRow(task)
                        }
                        .onDelete { offsets in
                            taskFlow.remove(atOffsets: offsets)
                            isDirty = true
                        }
                        .onMove { from, to in
                            taskFlow.move(fromOffsets: from, toOffset: to)
                            isDirty = true
                        }
                    }
                } header: {
                    HStack {
                        Text("今日任务流 (\(taskFlow.filter(\.enabled).count)/\(taskFlow.count))")
                        Spacer()
                        Menu {
                            ForEach(availableCommands, id: \.self) { cmd in
                                Button {
                                    addTask(commandID: cmd)
                                } label: {
                                    Label(
                                        AutomationTaskItem.defaultName(for: cmd),
                                        systemImage: AutomationTaskItem.systemImage(for: cmd)
                                    )
                                }
                            }
                        } label: {
                            Label("添加步骤", systemImage: "plus.circle.fill")
                                .font(.caption.weight(.semibold))
                                .textCase(nil)
                        }
                    }
                }

                Section("定时调度") {
                    Toggle("启用每日定时执行", isOn: $scheduleEnabled)
                        .onChange(of: scheduleEnabled) { _, _ in isDirty = true }

                    if scheduleTimes.isEmpty {
                        Text("尚未设置定时触发时间")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(scheduleTimes, id: \.self) { time in
                            HStack {
                                Image(systemName: "clock.fill")
                                    .foregroundStyle(scheduleEnabled ? Color.accentColor : .secondary)
                                Text(time)
                                    .font(.body.monospacedDigit().weight(.medium))
                                Spacer()
                            }
                        }
                        .onDelete { offsets in
                            scheduleTimes.remove(atOffsets: offsets)
                            isDirty = true
                        }
                    }

                    Button {
                        showAddTimeSheet = true
                    } label: {
                        Label("添加触发时间", systemImage: "plus")
                    }
                }

                Section {
                    if appState.isFlowRunning {
                        Button(role: .destructive) {
                            hapticTrigger.toggle()
                            Task { await appState.stopCurrentTask() }
                        } label: {
                            HStack {
                                Spacer()
                                Label("停止当前运行", systemImage: "stop.fill")
                                    .font(.headline)
                                Spacer()
                            }
                            .padding(.vertical, 4)
                        }
                    } else {
                        Button {
                            hapticTrigger.toggle()
                            Task { await runFlowNow() }
                        } label: {
                            HStack {
                                Spacer()
                                Label("立即执行今日流程", systemImage: "play.fill")
                                    .font(.headline)
                                Spacer()
                            }
                            .padding(.vertical, 4)
                        }
                        .disabled(taskFlow.filter(\.enabled).isEmpty || !appState.serviceOnline)
                    }

                    if isDirty {
                        Button {
                            hapticTrigger.toggle()
                            Task { await saveAll() }
                        } label: {
                            HStack {
                                Spacer()
                                if isSaving {
                                    ProgressView().padding(.trailing, 6)
                                }
                                Text(isSaving ? "保存中…" : "保存流程与定时设置")
                                    .font(.subheadline.weight(.semibold))
                                Spacer()
                            }
                        }
                        .disabled(isSaving)
                    }
                }
            }
            .refreshable { await loadConfig() }
            .navigationTitle("自动化")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    EditButton()
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showWebEditor = true
                    } label: {
                        Image(systemName: "slider.horizontal.3")
                    }
                    .accessibilityLabel("高级参数编辑器")
                }
            }
            .task { await loadConfig() }
            .sheet(item: $editingTask) { task in
                AutomationTaskEditorSheet(task: task) { updated in
                    if let idx = taskFlow.firstIndex(where: { $0.id == updated.id }) {
                        taskFlow[idx] = updated
                        isDirty = true
                    }
                }
            }
            .sheet(isPresented: $showAddTimeSheet) {
                NavigationStack {
                    VStack(spacing: 20) {
                        DatePicker("选择每日时间", selection: $newScheduleDate, displayedComponents: .hourAndMinute)
                            .datePickerStyle(.wheel)
                            .labelsHidden()
                    }
                    .navigationTitle("添加定时")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("取消") { showAddTimeSheet = false }
                        }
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
            .sheet(isPresented: $showWebEditor) {
                EmbeddedWebTabView(title: "自动化（高级）", path: "/app/automation")
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    private var runningBanner: some View {
        HStack(spacing: 12) {
            Image(systemName: "waveform.path.ecg")
                .font(.title3.weight(.semibold))
                .foregroundStyle(.green)
            VStack(alignment: .leading, spacing: 2) {
                Text(appState.runningTaskTitle)
                    .font(.headline)
                if !appState.runningStepProgress.isEmpty {
                    Text(appState.runningStepProgress)
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            Button("停止", role: .destructive) {
                Task { await appState.stopCurrentTask() }
            }
            .buttonStyle(.borderedProminent)
            .tint(.red)
            .controlSize(.small)
        }
        .padding(.vertical, 4)
    }

    private func taskRow(_ task: AutomationTaskItem) -> some View {
        HStack(spacing: 12) {
            Image(systemName: AutomationTaskItem.systemImage(for: task.resolvedCommandID))
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(task.enabled ? Color.accentColor : .secondary)
                .frame(width: 32, height: 32)
                .background(
                    (task.enabled ? Color.accentColor : Color.secondary).opacity(0.14),
                    in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                )

            Button {
                editingTask = task
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(task.displayName)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(task.enabled ? .primary : .secondary)
                    if !task.paramSummary.isEmpty {
                        Text(task.paramSummary)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Toggle("", isOn: Binding(
                get: { task.enabled },
                set: { newValue in
                    if let idx = taskFlow.firstIndex(where: { $0.id == task.id }) {
                        taskFlow[idx].enabled = newValue
                        isDirty = true
                    }
                }
            ))
            .labelsHidden()
        }
        .padding(.vertical, 2)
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
        isDirty = true
    }

    private func loadConfig() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let cfg = try await appState.client.loadAutomationConfig()
            taskFlow = cfg.taskFlow
            scheduleEnabled = cfg.schedule?.enabled == true
            scheduleTimes = cfg.schedule?.normalizedEntries.filter(\.enabled).map(\.time) ?? []
            isDirty = false
        } catch {
            appState.showToast("读取流程失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func saveAll() async {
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
        if isDirty {
            await saveAll()
        }
        do {
            try await appState.client.executeAutomationFlow(taskFlow)
            appState.showToast("已开始执行今日流程")
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }
}

private struct AutomationTaskEditorSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State var task: AutomationTaskItem
    let onSave: (AutomationTaskItem) -> Void

    @State private var stageText = ""
    @State private var medicineCount = 0
    @State private var stoneCount = 0
    @State private var timesText = ""
    @State private var expediteRecruit = false
    @State private var mallShopping = true
    @State private var visitFriends = true

    var body: some View {
        NavigationStack {
            Form {
                Section("基本设置") {
                    LabeledContent("任务类型", value: task.displayName)
                    Toggle("启用此步骤", isOn: $task.enabled)
                }

                if task.resolvedCommandID == "fight" {
                    Section("作战参数") {
                        TextField("关卡代号（如 1-7、CE-6，留空打活动）", text: $stageText)
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                        TextField("作战次数（留空刷完理智）", text: $timesText)
                            .keyboardType(.numberPad)
                        Stepper("理智药上限：\(medicineCount)", value: $medicineCount, in: 0...99)
                        Stepper("源石上限：\(stoneCount)", value: $stoneCount, in: 0...20)
                    }
                } else if task.resolvedCommandID == "recruit" {
                    Section("公招参数") {
                        Toggle("使用加急许可", isOn: $expediteRecruit)
                    }
                } else if task.resolvedCommandID == "mall" {
                    Section("信用商店参数") {
                        Toggle("访问好友基建", isOn: $visitFriends)
                        Toggle("自动信用购物", isOn: $mallShopping)
                    }
                } else {
                    Section("说明") {
                        Text("此步骤的进阶参数已保留原有配置，如需细调可点击右上角高级编辑器。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle(task.displayName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("应用") {
                        applyChanges()
                        onSave(task)
                        dismiss()
                    }
                }
            }
            .onAppear(perform: hydrateFields)
        }
    }

    private func hydrateFields() {
        switch task.resolvedCommandID {
        case "fight":
            if case .array(let stages) = task.params["stages"], let first = stages.first {
                if case .string(let s) = first {
                    stageText = s
                } else if case .object(let o) = first, case .string(let s) = o["stage"] {
                    stageText = s
                }
            } else {
                stageText = task.params["stage"]?.stringValue ?? ""
            }
            medicineCount = task.params["medicine"]?.intValue ?? 0
            stoneCount = task.params["stone"]?.intValue ?? 0
            timesText = task.params["times"]?.stringValue ?? ""
        case "recruit":
            expediteRecruit = task.params["expedite"]?.boolValue ?? false
        case "mall":
            visitFriends = task.params["visit_friends"]?.boolValue ?? true
            mallShopping = task.params["shopping"]?.boolValue ?? true
        default:
            break
        }
    }

    private func applyChanges() {
        switch task.resolvedCommandID {
        case "fight":
            let trimmed = stageText.trimmingCharacters(in: .whitespacesAndNewlines)
            task.params["stage"] = .string(trimmed)
            if !trimmed.isEmpty {
                task.params["stages"] = .array([.object(["stage": .string(trimmed), "times": .string(timesText)])])
            }
            task.params["medicine"] = .number(Double(medicineCount))
            task.params["stone"] = .number(Double(stoneCount))
            task.params["times"] = .string(timesText.trimmingCharacters(in: .whitespacesAndNewlines))
        case "recruit":
            task.params["expedite"] = .bool(expediteRecruit)
        case "mall":
            task.params["visit_friends"] = .bool(visitFriends)
            task.params["shopping"] = .bool(mallShopping)
        default:
            break
        }
    }
}
