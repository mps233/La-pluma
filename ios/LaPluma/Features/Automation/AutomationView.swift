import LaPlumaCore
import SwiftUI

struct AutomationView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    @State private var taskFlow: [AutomationTaskItem] = []
    @State private var selectedTaskID: String?
    @State private var scheduleEnabled = false
    @State private var scheduleTimes: [String] = []
    @State private var notifications = NotificationSettingsModel()

    @State private var isLoading = false
    @State private var isSaving = false
    @State private var isDirty = false
    @State private var isNotifDirty = false
    @State private var showAddTimeSheet = false
    @State private var showWebEditor = false
    @State private var newScheduleDate = Calendar.current.date(bySettingHour: 4, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var hapticTrigger = false

    private let availableCommands = ["startup", "fight", "infrast", "recruit", "mall", "award", "closedown"]

    private var selectedIndex: Int? {
        guard let id = selectedTaskID else { return taskFlow.isEmpty ? nil : 0 }
        return taskFlow.firstIndex(where: { $0.id == id }) ?? (taskFlow.isEmpty ? nil : 0)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if appState.isFlowRunning {
                        runningBannerCard
                    }

                    // 1. Sequence Card (matching Web .automation-sequence-panel)
                    sequenceCard

                    // 2. Inline Parameter Editor for Selected Step (matching Web .automation-editor-column)
                    if let idx = selectedIndex, taskFlow.indices.contains(idx) {
                        inlineEditorCard(index: idx)
                    }

                    // 3. Schedule Card (matching Web .automation-schedule-panel)
                    scheduleCard

                    // 4. Notification Card (matching Web .automation-notification-card)
                    notificationCard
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
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showWebEditor = true
                    } label: {
                        Image(systemName: "slider.horizontal.3")
                    }
                    .accessibilityLabel("高级参数编辑器")
                }
            }
            .task { await loadAll() }
            .sheet(isPresented: $showAddTimeSheet) {
                addScheduleTimeSheet
            }
            .sheet(isPresented: $showWebEditor) {
                EmbeddedWebTabView(title: "自动化（高级）", path: "/app/automation")
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
        }
    }

    // MARK: - Running Banner

    private var runningBannerCard: some View {
        LaPlumaCard(cornerRadius: 18, padding: 14) {
            HStack(spacing: 12) {
                Image(systemName: "waveform.path.ecg")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.green)
                    .frame(width: 34, height: 34)
                    .background(Color.green.opacity(0.16), in: Circle())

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
            icon: "list.number",
            title: "任务流程",
            subtitle: "点按任意步骤在下方直接编辑参数",
            tint: .accentColor
        ) {
            HStack(spacing: 8) {
                LaPlumaBadge(
                    text: "\(taskFlow.filter(\.enabled).count)/\(taskFlow.count)",
                    tint: .accentColor
                )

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
                        Image(systemName: "infinity")
                            .font(.title2)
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
        let isSelected = (selectedIndex == index)
        return HStack(spacing: 10) {
            // Numbered Step Node (matching .automation-sequence-node)
            Text(String(format: "%02d", index + 1))
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .foregroundStyle(isSelected ? .white : (task.enabled ? Color.accentColor : .secondary))
                .frame(width: 26, height: 26)
                .background(
                    isSelected
                        ? Color.accentColor
                        : (task.enabled ? Color.accentColor.opacity(0.14) : LaPlumaPalette.cardMutedFill(colorScheme)),
                    in: Circle()
                )

            Image(systemName: AutomationTaskItem.systemImage(for: task.resolvedCommandID))
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(task.enabled ? .primary : .secondary)
                .frame(width: 20)

            VStack(alignment: .leading, spacing: 1.5) {
                Text(task.displayName)
                    .font(.system(size: 14, weight: isSelected ? .bold : .semibold))
                    .foregroundStyle(task.enabled ? .primary : .secondary)
                if !task.paramSummary.isEmpty {
                    Text(task.paramSummary)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            // Reorder compact menu
            Menu {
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
                    isSelected
                        ? (colorScheme == .dark ? Color.white.opacity(0.08) : Color.accentColor.opacity(0.08))
                        : Color.clear
                )
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(
                    isSelected ? Color.accentColor.opacity(0.32) : Color.clear,
                    lineWidth: 1
                )
        )
        .contentShape(Rectangle())
        .onTapGesture {
            withAnimation(.spring(duration: 0.28, bounce: 0.16)) {
                selectedTaskID = task.id
            }
        }
    }

    // MARK: - 2. Inline Parameter Editor Card

    private func inlineEditorCard(index: Int) -> some View {
        let task = taskFlow[index]
        return LaPlumaSectionCard(
            icon: AutomationTaskItem.systemImage(for: task.resolvedCommandID),
            title: task.displayName,
            subtitle: "参数修改后点上方「保存」同步至服务端",
            tint: .accentColor
        ) {
            LaPlumaBadge(text: String(format: "#%02d", index + 1), tint: .accentColor)
        } bodyContent: {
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

    @ViewBuilder
    private func fightParamsEditor(index: Int) -> some View {
        let stageBinding = Binding<String>(
            get: { primaryFightStage(taskFlow[index]) },
            set: { newVal in
                let trimmed = newVal.trimmingCharacters(in: .whitespacesAndNewlines)
                taskFlow[index].params["stage"] = .string(trimmed)
                let t = taskFlow[index].params["times"]?.stringValue ?? ""
                if !trimmed.isEmpty {
                    taskFlow[index].params["stages"] = .array([.object(["stage": .string(trimmed), "times": .string(t)])])
                } else {
                    taskFlow[index].params["stages"] = .array([])
                }
                isDirty = true
            }
        )
        let timesBinding = Binding<String>(
            get: { taskFlow[index].params["times"]?.stringValue ?? "" },
            set: { newVal in
                taskFlow[index].params["times"] = .string(newVal)
                isDirty = true
            }
        )
        let medBinding = Binding<Int>(
            get: { taskFlow[index].params["medicine"]?.intValue ?? 0 },
            set: { taskFlow[index].params["medicine"] = .number(Double($0)); isDirty = true }
        )
        let stoneBinding = Binding<Int>(
            get: { taskFlow[index].params["stone"]?.intValue ?? 0 },
            set: { taskFlow[index].params["stone"] = .number(Double($0)); isDirty = true }
        )

        VStack(alignment: .leading, spacing: 12) {
            LaPlumaTextField(
                label: "目标关卡（留空刷当前活动 / 默认）",
                placeholder: "如 1-7、CE-6、LS-6",
                text: stageBinding,
                autocap: .characters
            )

            // Quick chips from open today stages
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    let stages = appState.snapshot.openStages.map(\.stage) + ["1-7", "CE-6", "LS-6", "AP-5"]
                    let unique = Array(NSOrderedSet(array: stages).compactMap { $0 as? String }.prefix(6))
                    ForEach(unique, id: \.self) { st in
                        let active = stageBinding.wrappedValue.uppercased() == st.uppercased()
                        Button(st) {
                            stageBinding.wrappedValue = st
                        }
                        .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                        .foregroundStyle(active ? .white : .primary)
                        .buttonStyle(.plain)
                    }
                }
            }

            LaPlumaTextField(
                label: "作战次数（留空刷完理智）",
                placeholder: "无限",
                text: timesBinding,
                keyboard: .numberPad
            )

            LaPlumaPillStepper(title: "使用理智药上限", value: medBinding, range: 0...99)
            LaPlumaPillStepper(title: "使用源石上限", value: stoneBinding, range: 0...20)
        }
    }

    @ViewBuilder
    private func infrastParamsEditor(index: Int) -> some View {
        let droneOptions: [(String, String)] = [
            ("_NotUse", "不使用"),
            ("Money", "龙门币"),
            ("SyntheticJade", "合成玉"),
            ("CombatRecord", "作战记录"),
            ("PureGold", "赤金"),
            ("OriginStone", "源石碎片"),
        ]
        let currentDrone = taskFlow[index].params["drones"]?.stringValue ?? "_NotUse"

        VStack(alignment: .leading, spacing: 12) {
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
                        .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                        .foregroundStyle(active ? .white : .primary)
                        .buttonStyle(.plain)
                    }
                }
            }

            LaPlumaToggleRow(
                title: "自动补货（贸易站 / 制造站）",
                isOn: boolParamBinding(index: index, key: "replenish", default: true)
            )
            LaPlumaToggleRow(
                title: "会客室线索交流",
                isOn: boolParamBinding(index: index, key: "reception_clue_exchange", default: true)
            )
        }
    }

    @ViewBuilder
    private func recruitParamsEditor(index: Int) -> some View {
        VStack(spacing: 12) {
            LaPlumaToggleRow(title: "自动刷新 3 星词条", isOn: boolParamBinding(index: index, key: "refresh", default: true))
            LaPlumaToggleRow(title: "使用加急许可", isOn: boolParamBinding(index: index, key: "expedite", default: false))
            LaPlumaToggleRow(title: "跳过小车词条", isOn: boolParamBinding(index: index, key: "skip_robot", default: true))
        }
    }

    @ViewBuilder
    private func mallParamsEditor(index: Int) -> some View {
        VStack(spacing: 12) {
            LaPlumaToggleRow(title: "访问好友基建收信用", isOn: boolParamBinding(index: index, key: "visit_friends", default: true))
            LaPlumaToggleRow(title: "自动信用商店购物", isOn: boolParamBinding(index: index, key: "shopping", default: true))
            LaPlumaToggleRow(title: "仅购买打折商品", isOn: boolParamBinding(index: index, key: "only_buy_discount", default: false))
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
            Toggle("", isOn: $scheduleEnabled)
                .labelsHidden()
                .tint(Color.accentColor)
                .onChange(of: scheduleEnabled) { _, _ in
                    if !isLoading { isDirty = true }
                }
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

    // MARK: - 4. Notification Card

    private var notificationCard: some View {
        LaPlumaSectionCard(
            icon: "bell.badge.fill",
            title: "任务通知",
            subtitle: notifications.enabled ? "流程完成后自动推送汇报" : "通知已关闭",
            tint: .purple
        ) {
            Toggle("", isOn: $notifications.enabled)
                .labelsHidden()
                .tint(Color.accentColor)
                .onChange(of: notifications.enabled) { _, _ in isNotifDirty = true }
        } bodyContent: {
            VStack(alignment: .leading, spacing: 12) {
                if notifications.enabled {
                    LaPlumaToggleRow(title: "Webhook 推送", isOn: $notifications.channels.webhook.enabled)
                        .onChange(of: notifications.channels.webhook.enabled) { _, _ in isNotifDirty = true }
                    if notifications.channels.webhook.enabled {
                        LaPlumaTextField(label: "Webhook URL", placeholder: "https://...", text: $notifications.channels.webhook.url, keyboard: .URL)
                            .onChange(of: notifications.channels.webhook.url) { _, _ in isNotifDirty = true }
                        LaPlumaTextField(label: "请求标头", placeholder: "Authorization: Bearer ...", text: $notifications.channels.webhook.header)
                            .onChange(of: notifications.channels.webhook.header) { _, _ in isNotifDirty = true }
                    }

                    Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)

                    LaPlumaToggleRow(title: "Telegram Bot 推送", isOn: $notifications.channels.telegram.enabled)
                        .onChange(of: notifications.channels.telegram.enabled) { _, _ in isNotifDirty = true }
                    if notifications.channels.telegram.enabled {
                        LaPlumaTextField(label: "Bot Token", placeholder: "123456:ABC...", text: $notifications.channels.telegram.botToken, isSecure: true)
                            .onChange(of: notifications.channels.telegram.botToken) { _, _ in isNotifDirty = true }
                        LaPlumaTextField(label: "Chat ID", placeholder: "-100...", text: $notifications.channels.telegram.chatId)
                            .onChange(of: notifications.channels.telegram.chatId) { _, _ in isNotifDirty = true }
                    }
                } else {
                    Text("开启后可在流程完成或异常中断时通过 Webhook / Telegram 收到通知。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                if isNotifDirty {
                    Button {
                        hapticTrigger.toggle()
                        Task { await saveNotifications() }
                    } label: {
                        Text("保存通知设置")
                            .font(.system(size: 13, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .frame(height: 28)
                    }
                    .buttonStyle(.glassProminent)
                }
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

    private func primaryFightStage(_ task: AutomationTaskItem) -> String {
        if case .array(let stages) = task.params["stages"], let first = stages.first {
            if case .string(let s) = first { return s }
            if case .object(let o) = first, case .string(let s) = o["stage"] { return s }
        }
        return task.params["stage"]?.stringValue ?? ""
    }

    private func boolParamBinding(index: Int, key: String, default fallback: Bool) -> Binding<Bool> {
        Binding(
            get: { taskFlow[index].params[key]?.boolValue ?? fallback },
            set: { taskFlow[index].params[key] = .bool($0); isDirty = true }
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
        selectedTaskID = item.id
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
        if selectedTaskID == removed.id {
            selectedTaskID = taskFlow.first?.id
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
            if selectedTaskID == nil { selectedTaskID = taskFlow.first?.id }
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

    private func saveNotifications() async {
        do {
            try await appState.client.saveNotificationConfig(notifications)
            isNotifDirty = false
            appState.showToast("通知配置已保存")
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
