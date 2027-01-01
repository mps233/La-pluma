import Foundation

public enum DashboardFeedTone: String, Sendable, Equatable {
    case accent
    case mastery
    case success
    case warning
    case danger
    case info
}

public enum DashboardFeedTarget: String, Sendable, Equatable {
    case drops
    case combat
    case automation
    case training
    case roguelike
}

public struct MasteryOutcome: Sendable, Equatable {
    public let status: String
    public let at: Date
    public let message: String

    public init(status: String, at: Date, message: String) {
        self.status = status
        self.at = at
        self.message = message
    }
}

public struct ScheduleEventSummary: Sendable, Equatable, Identifiable {
    public let id: String
    public let badge: String
    public let title: String
    public let detail: String?
    public let tone: DashboardFeedTone
    public let timestamp: String?

    public init(
        id: String,
        badge: String,
        title: String,
        detail: String? = nil,
        tone: DashboardFeedTone,
        timestamp: String? = nil
    ) {
        self.id = id
        self.badge = badge
        self.title = title
        self.detail = detail
        self.tone = tone
        self.timestamp = timestamp
    }
}

public struct DashboardFeedEntry: Sendable, Equatable, Identifiable {
    public let id: String
    public let badge: String
    public let tone: DashboardFeedTone
    public let title: String
    public let modeBadge: String?
    public let detail: String?
    public let meta: String?
    public let itemDetails: [DropItemSummary]
    public let timeLabel: String?
    public let sortAt: TimeInterval?
    public let live: Bool
    public let target: DashboardFeedTarget

    public init(
        id: String,
        badge: String,
        tone: DashboardFeedTone,
        title: String,
        modeBadge: String? = nil,
        detail: String? = nil,
        meta: String? = nil,
        itemDetails: [DropItemSummary] = [],
        timeLabel: String? = nil,
        sortAt: TimeInterval? = nil,
        live: Bool = false,
        target: DashboardFeedTarget
    ) {
        self.id = id
        self.badge = badge
        self.tone = tone
        self.title = title
        self.modeBadge = modeBadge
        self.detail = detail
        self.meta = meta
        self.itemDetails = itemDetails
        self.timeLabel = timeLabel
        self.sortAt = sortAt
        self.live = live
        self.target = target
    }
}

/// Shared unified "今日动态" feed builder kept in 1:1 parity with Web's `dashboardFeed.ts` & `executionSummary.ts`.
public enum DashboardFeedBuilder {
    private static let activeMasteryPhases: Set<String> = ["starting", "running", "training", "verifying"]

    private static let actionMeta: [String: (badge: String, label: String)] = [
        "recruit": ("公招", "公开招募"),
        "infrast": ("基建", "基建换班"),
        "mall": ("信用", "信用收支"),
        "award": ("奖励", "领取奖励"),
        "fight": ("作战", "理智作战"),
    ]

    // MARK: - Timestamp Helpers

    public static func parseTimestamp(_ raw: String?, calendar: Calendar = .current) -> (label: String?, timestamp: TimeInterval?) {
        guard let trimmed = nonEmpty(raw) else { return (nil, nil) }
        if let date = parseISO8601(trimmed) {
            return (formatHourMinute(date, calendar: calendar), date.timeIntervalSince1970)
        }
        if trimmed.count >= 16, trimmed[trimmed.index(trimmed.startIndex, offsetBy: 10)] == " " {
            let start = trimmed.index(trimmed.startIndex, offsetBy: 11)
            let label = String(trimmed[start..<trimmed.index(start, offsetBy: 5)])
            return (label, nil)
        }
        if let match = trimmed.firstMatch(of: /^(\d{2}:\d{2})/) {
            return (String(match.output.1), nil)
        }
        return (nil, nil)
    }

    private static func formatDateTimestamp(_ date: Date, calendar: Calendar = .current) -> (label: String, timestamp: TimeInterval) {
        (formatHourMinute(date, calendar: calendar), date.timeIntervalSince1970)
    }

    private static func formatHourMinute(_ date: Date, calendar: Calendar) -> String {
        let comps = calendar.dateComponents([.hour, .minute], from: date)
        let hour = (comps.hour ?? 0).formatted(.number.precision(.integerLength(2...)).grouping(.never))
        let minute = (comps.minute ?? 0).formatted(.number.precision(.integerLength(2...)).grouping(.never))
        return "\(hour):\(minute)"
    }

    private static func parseISO8601(_ raw: String) -> Date? {
        (try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(raw, strategy: .iso8601))
    }

    // MARK: - Execution Summary & Action Formatting (mirrors executionSummary.ts)

    public static func formatExecutionSummary(_ value: JSONValue?) -> String? {
        guard let value else { return nil }
        switch value {
        case .string(let s):
            return nonEmpty(s)
        case .object(let dict):
            let ok = finiteNumber(dict["successCount"])
            let fail = finiteNumber(dict["failedCount"])
            let skip = finiteNumber(dict["skippedCount"])
            let ms = finiteNumber(dict["durationMs"])
            var parts: [String] = []
            if let ok { parts.append("成功 \(Int(ok))") }
            if let fail, fail > 0 { parts.append("失败 \(Int(fail))") }
            if let skip, skip > 0 { parts.append("跳过 \(Int(skip))") }
            if let ms { parts.append("\(max(1, Int((ms / 1000).rounded()))) 秒") }
            return parts.isEmpty ? nil : parts.joined(separator: " · ")
        default:
            return nil
        }
    }

    public static func getExecutionLastTask(_ value: JSONValue?) -> String? {
        guard case .object(let dict) = value else { return nil }
        return lastTask(in: dict["actions"])
            ?? lastTask(in: dict["summaries"])
            ?? lastTask(in: dict["errors"])
    }

    public static func formatExecutionActionSummary(
        _ list: [[String: JSONValue]],
        state: String? = nil
    ) -> String? {
        guard !list.isEmpty else { return nil }

        func all(_ kind: String) -> Bool {
            list.allSatisfy { $0["action"]?.stringValue == kind }
        }

        let ok = list.filter { $0["status"]?.stringValue == "success" }.count
        let skip = list.filter { $0["status"]?.stringValue == "skipped" }.count
        let fail = list.filter { $0["status"]?.stringValue == "failed" }.count

        if all("recruit") {
            let started = sumIntField(list, "startedCount")
            let collected = sumIntField(list, "collectedCount")
            let expedited = sumIntField(list, "expeditedCount")
            let refreshed = sumIntField(list, "refreshCount")
            let highest = list.reduce(0) { max($0, Int(finiteNumber($1["highestLevel"]) ?? 0)) }
            let preserved = list.filter {
                if case .array(let tags) = $0["preservedTags"] { return !tags.isEmpty }
                return false
            }.count
            var parts = [fail > 0 ? "公招失败" : "公招完成"]
            if started > 0 { parts.append("招募 \(started) 次") }
            if collected > 0 { parts.append("收取 \(collected) 次") }
            if expedited > 0 { parts.append("加急 \(expedited) 次") }
            if refreshed > 0 { parts.append("刷新 \(refreshed) 次") }
            if highest > 0 { parts.append("最高 \(highest) 星") }
            if preserved > 0 { parts.append("保留 \(preserved) 个槽位") }
            if fail > 0 { parts.append("失败 \(fail) 项") }
            if parts.count == 1 && skip > 0 { parts[0] = "公招已跳过" }
            return parts.joined(separator: " · ")
        }

        if all("infrast") {
            let first = list[0]
            if skip > 0, case .array(let fac) = first["configuredFacilities"], fac.isEmpty {
                return "基建任务 · 已跳过"
            }
            var parts = [fail > 0 ? "基建失败" : "基建完成"]
            if first["rewardCollected"]?.boolValue == true { parts.append("收取产物") }
            if first["rotationApplied"]?.boolValue == true { parts.append("完成换班") }
            if first["droneUsed"]?.boolValue == true { parts.append("使用无人机") }
            let recv = Int(finiteNumber(first["cluesReceived"]) ?? 0)
            let sent = Int(finiteNumber(first["cluesSent"]) ?? 0)
            if recv > 0 { parts.append("收线索 \(recv) 次") }
            if sent > 0 { parts.append("送线索 \(sent) 次") }
            if first["clueExchange"]?.boolValue == true { parts.append("线索交流") }
            if first["trainingContinued"]?.boolValue == true {
                parts.append("继续专精")
            } else if first["trainingCompleted"]?.boolValue == true {
                parts.append("专精完成")
            } else if first["trainingProcessing"]?.boolValue == true {
                parts.append("专精进行中")
            }
            if parts.count == 1, case .array(let fac) = first["configuredFacilities"] {
                parts.append("\(fac.count) 类设施")
            }
            if parts.count == 1 && skip > 0 { parts.append("已跳过") }
            return parts.joined(separator: " · ")
        }

        if all("mall") {
            let first = list[0]
            if skip > 0 { return "信用收支 · 已跳过" }
            let visited = Int(finiteNumber(first["visitedCount"]) ?? 0)
            let bought = Int(finiteNumber(first["purchasedCount"]) ?? 0)
            var parts = [fail > 0 ? "信用收支失败" : "信用收支完成"]
            if visited > 0 { parts.append("访问 \(visited) 位好友") }
            if first["creditCollected"]?.boolValue == true { parts.append("领取信用") }
            if bought > 0 { parts.append("购买 \(bought) 件") }
            if first["noMoney"]?.boolValue == true { parts.append("信用不足") }
            if first["visitLimited"]?.boolValue == true { parts.append("访问已达上限") }
            if first["noFriends"]?.boolValue == true { parts.append("暂无好友") }
            return parts.joined(separator: " · ")
        }

        if all("fight") {
            let times = sumIntField(list, "times")
            let drops = sumIntField(list, "dropCount")
            var stages: [String] = []
            for item in list {
                if let stage = nonEmpty(item["stage"]?.stringValue), !stages.contains(stage) {
                    stages.append(stage)
                }
            }
            let lead: String
            if fail > 0 {
                lead = ok > 0 ? "作战部分完成" : "作战失败"
            } else if ok > 0 {
                lead = "作战完成"
            } else {
                lead = "作战任务"
            }
            var parts = [lead]
            if stages.count == 1 && times > 0 {
                parts.append("\(stages[0]) \(times) 次")
            } else if stages.count > 1 {
                parts.append("\(stages.count) 个关卡")
                if times > 0 { parts.append("共 \(times) 次") }
            }
            if drops > 0 { parts.append("掉落 \(drops) 种") }
            if skip > 0 { parts.append("跳过 \(skip) 个") }
            if fail > 0 { parts.append("失败 \(fail) 个") }
            if list.contains(where: { $0["sanityDepleted"]?.boolValue == true }) {
                parts.append("理智耗尽")
            }
            return parts.joined(separator: " · ")
        }

        let isAward = all("award")
        let lead: String
        switch state {
        case "stopped": lead = "流程已终止"
        case "interrupted": lead = "流程已中断"
        case "failed": lead = ok > 0 ? "流程部分失败" : "流程执行失败"
        default: lead = isAward ? "奖励检查完成" : "流程执行完成"
        }
        var parts = [lead]
        if ok > 0 { parts.append("\(isAward && state == nil ? "领取" : "成功") \(ok) 项") }
        if skip > 0 { parts.append("跳过 \(skip) 项") }
        if fail > 0 { parts.append("失败 \(fail) 项") }
        return parts.joined(separator: " · ")
    }

    // MARK: - Schedule Events Extraction (mirrors dashboardFeed.ts)

    public static func extractScheduleEvents(from lastResult: JSONValue?) -> [ScheduleEventSummary] {
        guard case .object(let root) = lastResult else { return [] }
        var events: [ScheduleEventSummary] = []
        var finishedByTask: [String: String] = [:]

        if case .array(let taskResults) = root["taskResults"] {
            for raw in taskResults {
                guard case .object(let item) = raw else { continue }
                let name = nonEmpty(item["name"]?.stringValue) ?? nonEmpty(item["id"]?.stringValue)
                let finishedAt = nonEmpty(item["finishedAt"]?.stringValue) ?? nonEmpty(item["startedAt"]?.stringValue)
                if let name, let finishedAt {
                    finishedByTask[name] = finishedAt
                }
            }
        }

        if case .array(let errors) = root["errors"] {
            for (idx, raw) in errors.enumerated() {
                if events.count >= 12 { break }
                guard case .object(let err) = raw else { continue }
                guard let msg = nonEmpty(err["error"]?.stringValue) else { continue }
                let task = nonEmpty(err["task"]?.stringValue) ?? "流程任务"
                events.append(ScheduleEventSummary(
                    id: "sched-err-\(idx)",
                    badge: "异常",
                    title: task,
                    detail: msg,
                    tone: .danger,
                    timestamp: finishedByTask[task]
                ))
            }
        }

        if case .array(let actions) = root["actions"] {
            var groupOrder: [String] = []
            var grouped: [String: [[String: JSONValue]]] = [:]
            for raw in actions {
                guard case .object(let item) = raw else { continue }
                let kind = nonEmpty(item["action"]?.stringValue) ?? "other"
                let status = nonEmpty(item["status"]?.stringValue) ?? "success"
                // Successful fight drops are already captured with richer item icons in drops/today.
                if kind == "fight" && status != "failed" && item["sanityDepleted"]?.boolValue != true {
                    continue
                }
                if grouped[kind] == nil {
                    groupOrder.append(kind)
                    grouped[kind] = []
                }
                grouped[kind]?.append(item)
            }

            for kind in groupOrder {
                if events.count >= 12 { break }
                guard let list = grouped[kind], !list.isEmpty else { continue }
                guard let summary = formatExecutionActionSummary(list) else { continue }
                let meta = actionMeta[kind] ?? ("流程", "自动化任务")
                let hasFail = list.contains { $0["status"]?.stringValue == "failed" }
                let allSkipped = list.allSatisfy { $0["status"]?.stringValue == "skipped" }
                let hasWarn = list.contains {
                    $0["sanityDepleted"]?.boolValue == true || $0["noMoney"]?.boolValue == true
                }
                let tone: DashboardFeedTone = hasFail ? .danger : (allSkipped || hasWarn) ? .warning : .success
                let segments = summary.components(separatedBy: " · ")
                let head = segments.first.flatMap(nonEmpty) ?? meta.label
                let detail = segments.count > 1 ? segments.dropFirst().joined(separator: " · ") : nil
                let firstTaskName = list.compactMap { nonEmpty($0["task"]?.stringValue) }.first
                let ts = firstTaskName.flatMap { finishedByTask[$0] }
                events.append(ScheduleEventSummary(
                    id: "sched-action-\(kind)",
                    badge: meta.badge,
                    title: head,
                    detail: detail,
                    tone: tone,
                    timestamp: ts
                ))
            }
        }

        return Array(events.prefix(12))
    }

    // MARK: - Unified Feed Builder

    public static func build(
        snapshot: DashboardSnapshot,
        masteryOutcome: MasteryOutcome? = nil,
        calendar: Calendar = .current
    ) -> [DashboardFeedEntry] {
        var liveEntries: [DashboardFeedEntry] = []
        var timedEntries: [DashboardFeedEntry] = []
        var summaryEntries: [DashboardFeedEntry] = []

        // 1. Live active operations (pinned to top)
        if let activeRun = snapshot.currentRun.run, activeRun.isActive {
            let stage = nonEmpty(activeRun.progress?.currentStage)
            let task = runTaskName(activeRun)
            let step = activeRun.progress?.currentStep
            let total = activeRun.progress?.totalSteps
            let stepText: String? = if let step, step > 0, let total, total > 0 {
                "第 \(step)/\(total) 步"
            } else {
                nil
            }
            let rawMsg = nonEmpty(activeRun.progress?.message)
            let redundantMsg: Bool = if let rawMsg, let step, let total, stepText != nil {
                rawMsg.contains("(\(step)/\(total))") && (task.isEmpty || rawMsg.contains(task))
            } else {
                false
            }
            let detailParts = [stepText, redundantMsg ? nil : rawMsg].compactMap(nonEmpty)
            let detail = detailParts.isEmpty ? "任务执行中" : detailParts.joined(separator: " · ")
            let title: String = if let stage, stage != task {
                "\(stage) · \(task)"
            } else {
                stage ?? task
            }
            liveEntries.append(DashboardFeedEntry(
                id: "live-run-\(activeRun.runId)",
                badge: activeRun.kind == "copilot" ? "作业" : "运行",
                tone: .info,
                title: title,
                detail: detail,
                live: true,
                target: runTarget(activeRun)
            ))
        } else if snapshot.execution.isRunning {
            let execStep: Int? = if let s = snapshot.execution.currentStep, s >= 0 { s + 1 } else { nil }
            let execTotal: Int? = if let t = snapshot.execution.totalSteps, t > 0 { t } else { nil }
            let stepText: String? = if let execStep, let execTotal {
                "第 \(execStep)/\(execTotal) 步"
            } else {
                nil
            }
            let detailParts = [stepText, nonEmpty(snapshot.execution.message)].compactMap { $0 }
            liveEntries.append(DashboardFeedEntry(
                id: "live-schedule",
                badge: "运行",
                tone: .info,
                title: nonEmpty(snapshot.execution.currentTask) ?? "今日流程",
                detail: detailParts.isEmpty ? "正在执行自动化流程" : detailParts.joined(separator: " · "),
                live: true,
                target: .automation
            ))
        }

        if let mastery = snapshot.mastery, mastery.isRunning {
            let item = masteryActiveItem(mastery)
            let title: String = if let item {
                item.skillName.isEmpty ? item.operatorName : "\(item.operatorName) · \(item.skillName)"
            } else {
                "技能专精队列"
            }
            liveEntries.append(DashboardFeedEntry(
                id: "live-mastery",
                badge: "专精",
                tone: .mastery,
                title: title,
                detail: masteryStateText(mastery),
                live: true,
                target: .training
            ))
        }

        // 2. Recent mastery completion / block outcome
        if let outcome = masteryOutcome {
            let t = formatDateTimestamp(outcome.at, calendar: calendar)
            let isCompleted = outcome.status == "completed"
            let title = isCompleted
                ? "专精队列已完成"
                : outcome.status == "interrupted" ? "专精状态待复核" : "专精队列受阻"
            timedEntries.append(DashboardFeedEntry(
                id: "mastery-outcome-\(Int(outcome.at.timeIntervalSince1970 * 1000))",
                badge: "专精",
                tone: isCompleted ? .success : .warning,
                title: title,
                detail: nonEmpty(outcome.message),
                timeLabel: t.label,
                sortAt: t.timestamp,
                target: .training
            ))
        }

        // 3. Today's drops & copilot clears (most important persistent records)
        let recentDrops = Array(snapshot.todayDrops.reversed().prefix(20))
        for (idx, record) in recentDrops.enumerated() {
            let t = parseTimestamp(record.timestamp, calendar: calendar)
            let meta = formatDropMeta(record)
            let stage = record.resolvedStage
            if record.source == "copilot" {
                var detailParts = ["作业通关"]
                if let meta { detailParts.append(meta) }
                timedEntries.append(DashboardFeedEntry(
                    id: "drop-\(idx)-\(stage)",
                    badge: "作业",
                    tone: .success,
                    title: stage,
                    modeBadge: record.mode == "raid" ? "突袭" : nil,
                    detail: detailParts.joined(separator: " · "),
                    timeLabel: t.label,
                    sortAt: t.timestamp,
                    target: .combat
                ))
                continue
            }

            let items = record.resolvedItems
            if !items.isEmpty {
                timedEntries.append(DashboardFeedEntry(
                    id: "drop-\(idx)-\(stage)",
                    badge: "掉落",
                    tone: .accent,
                    title: stage,
                    meta: meta,
                    itemDetails: items,
                    timeLabel: t.label,
                    sortAt: t.timestamp,
                    target: .drops
                ))
            } else {
                let fallbackDetail: String
                if let itemName = nonEmpty(record.itemName), itemName != "暂无材料明细" {
                    fallbackDetail = itemName
                } else if let meta {
                    fallbackDetail = "刷图完成 · \(meta)"
                } else {
                    fallbackDetail = "刷图完成"
                }
                timedEntries.append(DashboardFeedEntry(
                    id: "drop-\(idx)-\(stage)",
                    badge: "掉落",
                    tone: .accent,
                    title: stage,
                    detail: fallbackDetail,
                    timeLabel: t.label,
                    sortAt: t.timestamp,
                    target: .drops
                ))
            }
        }

        // 4. Recent completed/failed non-idle run (for failures/stops or non-drop tasks like roguelike)
        if let lastRun = snapshot.currentRun.lastRun, !lastRun.isActive {
            let isFailure = lastRun.state == "failed"
            let isStopped = lastRun.state == "stopped"
            let showRun = isFailure || isStopped || lastRun.kind == "roguelike"
            if showRun {
                let t = parseTimestamp(lastRun.finishedAt ?? lastRun.startedAt, calendar: calendar)
                let task = runTaskName(lastRun)
                let errMsg = nonEmpty(lastRun.error?.message)
                let summary = nonEmpty(runResultSummary(lastRun))
                let badge = isFailure ? "异常" : isStopped ? "已停止" : lastRun.kind == "roguelike" ? "肉鸽" : "任务"
                let tone: DashboardFeedTone = isFailure ? .danger : isStopped ? .warning : .success
                let detail = errMsg ?? summary ?? (isFailure ? "执行失败" : isStopped ? "已手动停止" : "已完成")
                timedEntries.append(DashboardFeedEntry(
                    id: "last-run-\(lastRun.runId)",
                    badge: badge,
                    tone: tone,
                    title: task,
                    detail: detail,
                    timeLabel: t.label,
                    sortAt: t.timestamp,
                    target: runTarget(lastRun)
                ))
            }
        }

        // 5. Structured schedule execution results (recruit / infrast / mall / award / errors)
        let rawResult = snapshot.execution.effectiveResult
        let events = extractScheduleEvents(from: rawResult)
        if !events.isEmpty {
            for ev in events {
                let t = parseTimestamp(ev.timestamp, calendar: calendar)
                let entry = DashboardFeedEntry(
                    id: ev.id,
                    badge: ev.badge,
                    tone: ev.tone,
                    title: ev.title,
                    detail: ev.detail,
                    timeLabel: t.label,
                    sortAt: t.timestamp,
                    target: .automation
                )
                if t.timestamp != nil {
                    timedEntries.append(entry)
                } else {
                    summaryEntries.append(entry)
                }
            }
        } else if let lastSummary = formatExecutionSummary(rawResult) {
            let lastTask = nonEmpty(snapshot.execution.resolvedLastTaskName)
                ?? getExecutionLastTask(rawResult)
                ?? "今日流程"
            summaryEntries.append(DashboardFeedEntry(
                id: "sched-last-summary",
                badge: "流程",
                tone: .success,
                title: lastTask,
                detail: lastSummary,
                target: .automation
            ))
        }

        // Stable sort: explicit timestamps newest-first; tie-break preserves original relative order.
        let indexed = timedEntries.enumerated().map { (idx: $0.offset, entry: $0.element) }
        let sortedTimed = indexed.sorted { lhs, rhs in
            let ta = lhs.entry.sortAt ?? 0
            let tb = rhs.entry.sortAt ?? 0
            if ta != tb { return ta > tb }
            return lhs.idx < rhs.idx
        }.map(\.entry)

        return Array((liveEntries + sortedTimed + summaryEntries).prefix(24))
    }

    // MARK: - Private Helpers

    private static func runTarget(_ run: AgentRun) -> DashboardFeedTarget {
        if run.kind == "copilot" { return .combat }
        if run.kind == "roguelike" { return .roguelike }
        return .automation
    }

    private static func runTaskName(_ run: AgentRun) -> String {
        if let cur = nonEmpty(run.progress?.currentTask) { return cur }
        if let stage = nonEmpty(run.progress?.currentStage) { return stage }
        for item in run.allTaskResults.reversed() {
            if let name = nonEmpty(item.name) { return name }
        }
        return "自动化任务"
    }

    private static func runResultSummary(_ run: AgentRun) -> String {
        let results = run.allTaskResults
        guard !results.isEmpty else { return "" }
        let statuses = results.map(taskResultStatus)
        let ok = statuses.filter { $0 == "success" }.count
        if ok == results.count { return "全部 \(results.count) 项完成" }
        let fail = statuses.filter { $0 == "failed" }.count
        let skip = statuses.filter { $0 == "skipped" || $0 == "stopped" }.count
        var parts: [String] = []
        if ok > 0 { parts.append("成功 \(ok)") }
        if fail > 0 { parts.append("失败 \(fail)") }
        if skip > 0 { parts.append("跳过 \(skip)") }
        return "\(parts.joined(separator: "，")) / \(results.count) 项"
    }

    private static func taskResultStatus(_ result: AgentRunTaskResult) -> String {
        if let s = result.status, ["success", "failed", "skipped", "stopped"].contains(s) {
            return s
        }
        if let st = result.state {
            if st == "succeeded" || st == "success" { return "success" }
            if ["failed", "skipped", "stopped"].contains(st) { return st }
            if st == "running" { return "running" }
        }
        return result.status == "running" ? "running" : "pending"
    }

    private static func masteryActiveItem(_ status: MasteryQueueStatus) -> MasteryQueueItem? {
        if let active = status.activeItem, active.phase != "completed" && active.phase != "skipped" {
            return active
        }
        return status.items?.first { item in
            item.enabled && (activeMasteryPhases.contains(item.phase) || item.phase == "queued" || item.phase == "blocked")
        }
    }

    private static func masteryStateText(_ status: MasteryQueueStatus) -> String {
        switch status.campaign.status {
        case "paused": return "已暂停"
        case "interrupted": return "待复核"
        case "blocked": return "受阻"
        case "completed": return "已完成"
        default: break
        }
        guard let item = masteryActiveItem(status) else { return "等待目标" }
        let next = item.confirmedLevel + 1
        switch item.phase {
        case "training": return "M\(item.startedLevel ?? next) 训练中"
        case "starting": return "正在启动 M\(next)"
        case "running": return "正在推进 M\(next)"
        case "verifying": return "正在复核 M\(next)"
        case "blocked": return nonEmpty(item.blocked?.message) ?? "目标受阻"
        case "queued": return "等待执行 M\(next)"
        case "completed": return "已完成"
        default: return "等待执行"
        }
    }

    private static func formatDropMeta(_ record: DropRecordSummary) -> String? {
        var parts: [String] = []
        if let times = record.times, times > 1 {
            parts.append("\(times) 次")
        }
        if let sanity = record.sanity, sanity.isFinite, sanity > 0 {
            parts.append("\(Int(sanity.rounded())) 理智")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private static func lastTask(in value: JSONValue?) -> String? {
        guard case .array(let entries) = value else { return nil }
        for raw in entries.reversed() {
            if case .object(let dict) = raw, let task = nonEmpty(dict["task"]?.stringValue) {
                return task
            }
        }
        return nil
    }

    private static func finiteNumber(_ value: JSONValue?) -> Double? {
        guard let d = value?.doubleValue, d.isFinite else { return nil }
        return d
    }

    private static func sumIntField(_ list: [[String: JSONValue]], _ key: String) -> Int {
        Int(list.reduce(0.0) { $0 + (finiteNumber($1[key]) ?? 0) })
    }

    private static func nonEmpty(_ raw: String?) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }
}
