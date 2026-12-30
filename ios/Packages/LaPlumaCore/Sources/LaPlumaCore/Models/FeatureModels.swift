import Foundation

// MARK: - Automation Tasks & Schedule

public struct AutomationTaskItem: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var commandId: String?
    public var taskType: String?
    public var name: String?
    public var enabled: Bool
    public var params: [String: JSONValue]

    public var resolvedCommandID: String {
        if let cid = commandId, !cid.isEmpty { return cid }
        return id.split(separator: "-").first.map(String.init) ?? id
    }

    public var displayName: String {
        if let name, !name.isEmpty { return name }
        return Self.defaultName(for: resolvedCommandID)
    }

    public static func defaultName(for commandID: String) -> String {
        switch commandID {
        case "startup": return "启动游戏"
        case "fight": return "理智作战"
        case "infrast": return "基建换班"
        case "recruit": return "自动公招"
        case "mall": return "信用商店"
        case "award": return "领取奖励"
        case "switchtheme": return "切换主题"
        case "closedown": return "关闭游戏"
        default: return commandID
        }
    }

    public static func systemImage(for commandID: String) -> String {
        switch commandID {
        case "startup": return "power.circle.fill"
        case "fight": return "flame.fill"
        case "infrast": return "building.2.fill"
        case "recruit": return "person.badge.plus"
        case "mall": return "bag.fill"
        case "award": return "gift.fill"
        case "switchtheme": return "paintpalette.fill"
        case "closedown": return "moon.zzz.fill"
        default: return "gearshape.fill"
        }
    }

    public var paramSummary: String {
        switch resolvedCommandID {
        case "fight":
            var parts: [String] = []
            if case .array(let stages) = params["stages"], !stages.isEmpty {
                let names = stages.compactMap { item -> String? in
                    switch item {
                    case .string(let s): return s.isEmpty ? nil : s
                    case .object(let o):
                        if case .string(let s) = o["stage"], !s.isEmpty { return s }
                        return nil
                    default: return nil
                    }
                }
                if !names.isEmpty { parts.append(names.prefix(3).joined(separator: " → ")) }
            } else if case .string(let stage) = params["stage"], !stage.isEmpty {
                parts.append(stage)
            }
            if let med = params["medicine"]?.intValue, med > 0 { parts.append("吃药 ×\(med)") }
            if let stone = params["stone"]?.intValue, stone > 0 { parts.append("碎石 ×\(stone)") }
            return parts.isEmpty ? "当前活动 / 默认关卡" : parts.joined(separator: " · ")
        case "infrast":
            if case .string(let drones) = params["drones"], !drones.isEmpty, drones != "_NotUse" {
                return "无人机：\(drones)"
            }
            return "自动基建换班"
        case "recruit":
            if case .bool(true) = params["expedite"] { return "自动招募 · 加急" }
            return "自动刷新与招募"
        case "mall":
            if case .bool(true) = params["shopping"] { return "收取信用并购物" }
            return "访问好友并收信用"
        case "startup":
            if case .string(let ct) = params["clientType"], !ct.isEmpty { return ct }
            return "启动客户端"
        case "award":
            return "日常/周常/邮件奖励"
        case "switchtheme":
            if case .string(let raw) = params["themes"], !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return "主题：\(raw)"
            }
            if case .array(let arr) = params["themes"] {
                let names = arr.compactMap(\.stringValue).filter { !$0.isEmpty }
                if !names.isEmpty { return "主题：\(names.joined(separator: " / "))" }
            }
            return "留空时跳过"
        case "closedown":
            return "任务结束后关闭游戏"
        default:
            return ""
        }
    }

    public init(
        id: String,
        commandId: String? = nil,
        taskType: String? = nil,
        name: String? = nil,
        enabled: Bool = true,
        params: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.commandId = commandId
        self.taskType = taskType
        self.name = name
        self.enabled = enabled
        self.params = params
    }

    private enum CodingKeys: String, CodingKey {
        case id, commandId, taskType, name, enabled, params
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.commandId = try? c.decode(String.self, forKey: .commandId)
        self.taskType = try? c.decode(String.self, forKey: .taskType)
        self.name = try? c.decode(String.self, forKey: .name)
        self.enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? true
        self.params = (try? c.decode([String: JSONValue].self, forKey: .params)) ?? [:]
    }
}

public struct AutomationScheduleEntry: Codable, Sendable, Equatable, Identifiable {
    public let id: UUID
    public var time: String
    public var enabled: Bool

    private enum CodingKeys: String, CodingKey {
        case time, enabled
    }

    public init(id: UUID = UUID(), time: String, enabled: Bool = true) {
        self.id = id
        self.time = time
        self.enabled = enabled
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = UUID()
        self.time = (try? c.decode(String.self, forKey: .time)) ?? "04:00"
        self.enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? true
    }

    public static func == (lhs: AutomationScheduleEntry, rhs: AutomationScheduleEntry) -> Bool {
        lhs.time == rhs.time && lhs.enabled == rhs.enabled
    }
}

public struct AutomationScheduleConfig: Codable, Sendable, Equatable {
    public var enabled: Bool?
    public var times: [String]?
    public var entries: [AutomationScheduleEntry]?

    public var normalizedEntries: [AutomationScheduleEntry] {
        if let entries, !entries.isEmpty { return entries }
        return (times ?? []).map { AutomationScheduleEntry(time: $0, enabled: true) }
    }

    public init(enabled: Bool? = false, times: [String]? = nil, entries: [AutomationScheduleEntry]? = nil) {
        self.enabled = enabled
        self.times = times
        self.entries = entries
    }
}

public struct AutomationConfigPayload: Codable, Sendable, Equatable {
    public var taskFlow: [AutomationTaskItem]
    public var schedule: AutomationScheduleConfig?

    public init(taskFlow: [AutomationTaskItem] = [], schedule: AutomationScheduleConfig? = nil) {
        self.taskFlow = taskFlow
        self.schedule = schedule
    }

    private enum CodingKeys: String, CodingKey {
        case taskFlow, schedule
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.taskFlow = (try? c.decode([AutomationTaskItem].self, forKey: .taskFlow)) ?? []
        self.schedule = try? c.decode(AutomationScheduleConfig.self, forKey: .schedule)
    }
}

// MARK: - Copilot & Combat

public struct CopilotSearchEntry: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let uri: String
    public let views: Int?
    public let hotScore: Double?
    public let stageName: String?
    public let title: String?
    public let difficulty: Int?
    public let difficultyMode: String?

    public var displayTitle: String {
        if let title, !title.isEmpty { return title }
        if let stageName, !stageName.isEmpty { return "\(stageName) 作业 #\(id)" }
        return "作业 #\(id)"
    }

    public var difficultyLabel: String {
        switch difficultyMode {
        case "raid": return "突袭"
        case "both": return "普通/突袭"
        case "normal": return "普通"
        default: return difficulty == 2 ? "突袭" : "普通"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case id, uri, views, hotScore, stageName, title, difficulty, difficultyMode
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let str = try? c.decode(String.self, forKey: .id) {
            self.id = str
        } else if let num = try? c.decode(Int.self, forKey: .id) {
            self.id = String(num)
        } else {
            self.id = UUID().uuidString
        }
        self.uri = (try? c.decode(String.self, forKey: .uri)) ?? "maa://\(self.id)"
        self.views = try? c.decode(Int.self, forKey: .views)
        self.hotScore = try? c.decode(Double.self, forKey: .hotScore)
        self.stageName = try? c.decode(String.self, forKey: .stageName)
        self.title = try? c.decode(String.self, forKey: .title)
        self.difficulty = try? c.decode(Int.self, forKey: .difficulty)
        self.difficultyMode = try? c.decode(String.self, forKey: .difficultyMode)
    }
}

public struct CopilotRecommendedRef: Codable, Sendable, Equatable {
    public let uri: String
}

public struct CopilotSearchResponse: Codable, Sendable, Equatable {
    public let stage: String?
    public let copilots: [CopilotSearchEntry]
    public let recommended: CopilotRecommendedRef?

    private enum CodingKeys: String, CodingKey {
        case stage, copilots, recommended
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.stage = try? c.decode(String.self, forKey: .stage)
        self.copilots = (try? c.decode([CopilotSearchEntry].self, forKey: .copilots)) ?? []
        self.recommended = try? c.decode(CopilotRecommendedRef.self, forKey: .recommended)
    }
}

public struct ParadoxSearchResponse: Codable, Sendable, Equatable {
    public let `operator`: String?
    public let copilots: [CopilotSearchEntry]
    public let recommended: CopilotRecommendedRef?

    private enum CodingKeys: String, CodingKey {
        case `operator`, copilots, recommended
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.operator = try? c.decode(String.self, forKey: .operator)
        self.copilots = (try? c.decode([CopilotSearchEntry].self, forKey: .copilots)) ?? []
        self.recommended = try? c.decode(CopilotRecommendedRef.self, forKey: .recommended)
    }
}

public struct ActivityCopilotCandidate: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String?
    public let stageCount: Int?
    public let views: Int?
    public let recommended: Bool?

    public var displayName: String {
        if let name, !name.isEmpty { name } else { "作业集 #\(id)" }
    }

    private enum CodingKeys: String, CodingKey {
        case id, setId, name, title, stageCount, views, recommended
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let s = try? c.decode(String.self, forKey: .id) {
            self.id = s
        } else if let s = try? c.decode(String.self, forKey: .setId) {
            self.id = s
        } else if let n = try? c.decode(Int.self, forKey: .id) {
            self.id = String(n)
        } else {
            self.id = UUID().uuidString
        }
        self.name = (try? c.decode(String.self, forKey: .name)) ?? (try? c.decode(String.self, forKey: .title))
        self.stageCount = try? c.decode(Int.self, forKey: .stageCount)
        self.views = try? c.decode(Int.self, forKey: .views)
        self.recommended = try? c.decode(Bool.self, forKey: .recommended)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(stageCount, forKey: .stageCount)
        try c.encodeIfPresent(views, forKey: .views)
        try c.encodeIfPresent(recommended, forKey: .recommended)
    }
}

public struct ActivityCopilotCandidatesResponse: Codable, Sendable, Equatable {
    public let candidates: [ActivityCopilotCandidate]

    private enum CodingKeys: String, CodingKey {
        case candidates, sets, items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let list = try? c.decode([ActivityCopilotCandidate].self, forKey: .candidates) {
            self.candidates = list
        } else if let list = try? c.decode([ActivityCopilotCandidate].self, forKey: .sets) {
            self.candidates = list
        } else if let list = try? c.decode([ActivityCopilotCandidate].self, forKey: .items) {
            self.candidates = list
        } else {
            self.candidates = []
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(candidates, forKey: .candidates)
    }
}

// MARK: - Logs

public enum LogLevel: String, Codable, Sendable, CaseIterable, Identifiable {
    case error = "ERROR"
    case warn = "WARN"
    case info = "INFO"
    case debug = "DEBUG"

    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .error: return "错误"
        case .warn: return "警告"
        case .info: return "信息"
        case .debug: return "调试"
        }
    }

    public static func normalize(_ raw: String?) -> LogLevel {
        switch (raw ?? "").uppercased() {
        case "ERR", "ERROR": return .error
        case "WRN", "WARN", "WARNING": return .warn
        case "DBG", "DEBUG", "TRC", "TRACE": return .debug
        default: return .info
        }
    }
}

public struct RealtimeLogEntry: Sendable, Equatable, Identifiable {
    public let id: String
    public let sequence: Int?
    public let time: String
    public let level: LogLevel
    public let message: String
    public let rawMessage: String

    public init(
        id: String = UUID().uuidString,
        sequence: Int? = nil,
        time: String,
        level: LogLevel,
        message: String,
        rawMessage: String? = nil
    ) {
        self.id = sequence.map { "seq-\($0)" } ?? id
        self.sequence = sequence
        self.time = time
        self.level = level
        self.message = message
        self.rawMessage = rawMessage ?? message
    }
}

public struct RawRealtimeLogItem: Decodable, Sendable {
    public let sequence: Int?
    public let time: String?
    public let level: String?
    public let message: String?
}

public struct RealtimeLogsResponse: Decodable, Sendable {
    public let logs: [RawRealtimeLogItem]

    private enum CodingKeys: String, CodingKey { case logs, lines, entries }

    public init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(),
           let arr = try? single.decode([RawRealtimeLogItem].self) {
            self.logs = arr
            return
        }
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.logs = (try? c.decode([RawRealtimeLogItem].self, forKey: .logs))
            ?? (try? c.decode([RawRealtimeLogItem].self, forKey: .entries))
            ?? []
    }
}

public struct LogFileInfo: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let name: String
    public let path: String
    public let size: Int?
    public let modified: String?

    public var id: String { path }
}

public struct LogFileContent: Codable, Sendable, Equatable {
    public let content: String
    public let totalLines: Int?
    public let returnedLines: Int?
}

public enum LogLineParser {
    private static let taskNameMap: [String: String] = [
        "StartUp": "启动游戏",
        "CloseDown": "关闭游戏",
        "Fight": "作战",
        "Award": "领取奖励",
        "Mall": "信用商店",
        "Recruit": "自动公招",
        "Infrast": "基建换班",
        "Depot": "仓库识别",
        "OperBox": "干员识别",
        "OperProgress": "干员专精",
        "Roguelike": "集成战略",
        "Reclamation": "生息演算",
        "ReclamationAlgorithm": "生息演算",
        "Copilot": "作业执行",
        "SSSCopilot": "保全作业",
        "ParadoxCopilot": "悖论模拟",
        "StrongholdProtocol": "卫戍协议",
        "Custom": "自定义导航",
    ]

    private static let facilityNameMap: [String: String] = [
        "Mfg": "制造站",
        "Trade": "贸易站",
        "Power": "发电站",
        "Control": "控制中枢",
        "Reception": "会客室",
        "Office": "办公室",
        "Dorm": "宿舍",
        "Processing": "加工站",
        "Training": "训练室",
        "Recycle": "回收站",
        "AssistantChange": "副手",
    ]

    private static let productNameMap: [String: String] = [
        "PureGold": "赤金",
        "BattleRecord": "作战记录",
        "Exp": "作战记录",
        "OriginiumShard": "源石碎片",
        "Originium": "源石碎片",
        "Chip": "芯片组",
        "LMD": "龙门币",
        "Money": "龙门币",
        "Orundum": "合成玉",
        "Drone": "无人机",
        "HR": "公招加速",
        "MoodAddition": "心情恢复",
        "General": "线索",
        "Placeholder": "回收产物",
        "SkillLevel": "技能专精",
    ]

    private static let copilotActionNameMap: [String: String] = [
        "Deploy": "部署",
        "Skill": "开技能",
        "Retreat": "撤退",
        "SpeedUp": "二倍速",
        "SwitchSpeed": "切换二倍速",
        "BulletTime": "子弹时间",
        "SkillDaemon": "技能托管",
        "MoveCamera": "移动视角",
        "Output": "提示",
    ]

    private static let probeSubTaskNotes: [String: (LogLevel, String)] = [
        "NotUsePrts": (.info, "检查代理指挥：未勾选（正常，继续执行作业）"),
        "LastBattleStageName": (.info, "检查上次作战关卡：未匹配（改用常规寻关）"),
        "Annihilation": (.info, "检查当期剿灭入口：未找到（尝试其他入口）"),
        "BattleStartPre": (.warn, "未识别到开始行动按钮（继续尝试下一步）"),
        "BattleStartAll": (.error, "未识别到关卡备战界面（请确认是否已进入目标关卡）"),
        "CreditShop-NoMoney": (.info, "信用商店：信用点数不足或已全部购完"),
        "EndOfClueExchange": (.info, "会客室：暂无已结束的线索交流"),
        "UnlockClues": (.info, "会客室：无可解锁的新线索"),
        "InfrastClueSelfFull": (.info, "会客室：自有线索未满（无需清理）"),
        "InfrastClearButton": (.info, "基建排班：当前设施无需清空干员"),
        "InfrastOperListTabSkillUnClicked": (.info, "基建排班：技能排序标签已选中"),
        "InfrastTrainingCompleted": (.info, "训练室：当前专精尚未完成"),
        "InfrastTrainingCompleted2": (.info, "训练室：当前专精尚未完成"),
        "InfrastTrainingMasterybusy": (.info, "训练室：当前空闲（无人正在专精）"),
        "ShamareThumbnail": (.info, "基建排班：未检测到巫恋排班缩略图"),
        "MiniGame@MaterialSynthesis@Ingredient1Available": (.info, "加工站合成：检测子材料 1 状态"),
        "MiniGame@MaterialSynthesis@Ingredient1Unavailable": (.info, "加工站合成：子材料 1 充足，无需拆解"),
        "MiniGame@MaterialSynthesis@Ingredient2Available": (.info, "加工站合成：检测子材料 2 状态"),
        "MiniGame@MaterialSynthesis@Ingredient2Unavailable": (.info, "加工站合成：子材料 2 充足，无需拆解"),
        "MiniGame@MaterialSynthesis@Ingredient3Available": (.info, "加工站合成：检测子材料 3 状态"),
        "MiniGame@MaterialSynthesis@Ingredient3Unavailable": (.info, "加工站合成：子材料 3 充足，无需拆解"),
        "MiniGame@MaterialSynthesis@LowMood": (.info, "加工站合成：干员心情正常"),
        "MiniGame@MaterialSynthesis@NoOperator": (.info, "加工站合成：已配置加工站干员"),
        "MiniGame@MaterialSynthesis@Satisfied": (.info, "加工站合成：继续检查材料缺口"),
        "OperProgress@MasteryMaterial1Required": (.info, "专精准备：核对上位材料库存"),
        "OperProgress@MasteryMaterial2JumpProcessingUnable": (.info, "专精准备：检查是否需要跳转加工站"),
        "OperProgress@MasteryMaterialMissing": (.info, "专精准备：材料齐全，无需补充合成"),
        "OperProgress@MasterySelectSkillMaxAlready3": (.info, "专精准备：目标技能尚未满级，继续执行"),
        "OperProgress@MasterySkillSummaryRequired": (.info, "专精准备：核对技巧概要库存"),
    ]

    public static func parse(_ raw: RawRealtimeLogItem) -> RealtimeLogEntry {
        let msg = raw.message ?? ""
        let parsed = parseLine(msg, fallbackTime: raw.time, fallbackLevel: raw.level)
        return RealtimeLogEntry(
            sequence: raw.sequence,
            time: parsed.time,
            level: parsed.level,
            message: parsed.message,
            rawMessage: msg
        )
    }

    public static func parseLine(
        _ line: String,
        fallbackTime: String? = nil,
        fallbackLevel: String? = nil
    ) -> RealtimeLogEntry {
        var time = ""
        var level = LogLevel.normalize(fallbackLevel)
        var body = line

        // Format: [2026-12-16 23:05:12.123][INFO] message
        if let match = line.firstMatch(of: /^\[(\d{4}-\d{2}-\d{2}\s+(\d{2}:\d{2}:\d{2})(?:\.\d+)?)\]\[([A-Za-z]+)\](?:\[[^\]]*\])*\s*(.*)$/) {
            time = String(match.output.2)
            level = LogLevel.normalize(String(match.output.3))
            body = String(match.output.4)
        } else if let match = line.firstMatch(of: /^\[(\d{4}-\d{2}-\d{2}\s+(\d{2}:\d{2}:\d{2}))\s+([A-Za-z]+)\]\s*(.*)$/) {
            time = String(match.output.2)
            level = LogLevel.normalize(String(match.output.3))
            body = String(match.output.4)
        } else if let fallbackTime, !fallbackTime.isEmpty {
            time = formatFallbackTime(fallbackTime)
        }

        let summary = summarizeIfCallback(body, level: &level) ?? body
        return RealtimeLogEntry(time: time, level: level, message: summary, rawMessage: line)
    }

    public static func formatFallbackTime(_ raw: String, timeZone: TimeZone = .current) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let date = parseISO8601Date(trimmed) {
            var cal = Calendar(identifier: .gregorian)
            cal.timeZone = timeZone
            let c = cal.dateComponents([.hour, .minute, .second], from: date)
            return String(format: "%02d:%02d:%02d", c.hour ?? 0, c.minute ?? 0, c.second ?? 0)
        }
        if let tMatch = trimmed.firstMatch(of: /(\d{2}:\d{2}:\d{2})/) {
            return String(tMatch.output.1)
        }
        return String(trimmed.prefix(8))
    }

    private static func parseISO8601Date(_ raw: String) -> Date? {
        guard raw.contains("T") else { return nil }
        if let d = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(raw) {
            return d
        }
        return try? Date.ISO8601FormatStyle(includingFractionalSeconds: false).parse(raw)
    }

    private static func formatDropsList(_ raw: Any?) -> String? {
        guard let drops = raw as? [[String: Any]] else { return nil }
        let items = drops.compactMap { d -> String? in
            guard let name = (d["itemName"] as? String) ?? (d["item_name"] as? String), !name.isEmpty else { return nil }
            let qty = (d["quantity"] as? Int) ?? (d["count"] as? Int)
            return qty.map { "\(name) ×\($0)" } ?? name
        }
        return items.isEmpty ? nil : items.joined(separator: "、")
    }

    private static func summarizeIfCallback(_ body: String, level: inout LogLevel) -> String? {
        guard let match = body.firstMatch(of: /^Assistant::append_callback \| (\w+)\s+(\{.*\})$/),
              let data = String(match.output.2).data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }

        let event = String(match.output.1)
        let rawTask = (json["taskchain"] as? String) ?? (json["subtask"] as? String) ?? (json["class"] as? String) ?? ""
        let taskName = taskNameMap[rawTask] ?? (rawTask.isEmpty ? "任务" : rawTask)
        let details = (json["details"] as? [String: Any]) ?? [:]
        let firstList = (json["first"] as? [String]) ?? []
        let firstStep = firstList.first ?? ""

        switch event {
        case "TaskChainStart": return "任务开始：\(taskName)"
        case "TaskChainCompleted": return "任务完成：\(taskName)"
        case "TaskChainStopped":
            level = .warn
            return "任务已停止：\(taskName)"
        case "TaskChainError":
            level = .error
            return "任务失败：\(taskName)"
        case "ConnectionInfo":
            let what = json["what"] as? String ?? ""
            switch what {
            case "EmulatorFPS":
                if let fps = details["fps"] as? Int { return "模拟器帧率：\(fps) FPS" }
                return "模拟器帧率信息已更新"
            case "ScreencapCost":
                if let avg = details["avg"] as? Int, let minV = details["min"] as? Int, let maxV = details["max"] as? Int {
                    return "截图耗时：平均 \(avg) ms（\(minV)–\(maxV) ms）"
                }
                if let avg = details["avg"] as? Int { return "截图耗时：平均 \(avg) ms" }
                return "截图耗时统计完成"
            default:
                return what.isEmpty ? "设备连接信息" : "设备连接信息：\(what)"
            }
        case "AsyncCallInfo":
            let what = json["what"] as? String ?? ""
            if what == "Connect" {
                let ok = (details["ret"] as? Bool) == true
                if !ok {
                    level = .error
                    return "设备连接失败"
                }
                if let cost = details["cost"] as? Int { return "设备连接完成，耗时 \(cost) ms" }
                return "设备连接完成"
            }
            return what.isEmpty ? "异步调用完成" : "异步调用：\(what)"
        case "SubTaskStart":
            let subTaskName = details["task"] as? String ?? ""
            if subTaskName == "StageDrops-Stars-3" { return "三星通关" }
            if subTaskName == "StageDrops-Adverse" || subTaskName == "StageDrops-Stars-Adverse" { return "险情通关" }
            if subTaskName == "ClickCornerUntilStartButton" { return "战斗结算完成，返回备战界面" }
            if subTaskName.hasSuffix("FightMissionFailed") {
                level = .error
                return "作战失败"
            }
            return subTaskName.isEmpty ? "执行步骤：\(taskName)" : "执行步骤：\(taskName)（\(subTaskName)）"
        case "SubTaskError":
            if let note = probeSubTaskNotes[firstStep] {
                level = note.0
                return note.1
            }
            level = .error
            return firstStep.isEmpty ? "执行步骤失败：\(taskName)" : "执行步骤失败：\(taskName)（\(firstStep)）"
        case "SubTaskExtraInfo":
            let what = json["what"] as? String ?? ""
            switch what {
            case "StageDrops":
                if let list = formatDropsList(details["drops"]) { return "掉落：\(list)" }
                return "关卡结算完成"
            case "InfrastRecycleProduct":
                if let list = formatDropsList(details["drops"]) { return "基建收取产物：\(list)" }
                return "基建收取产物完成"
            case "DepotInfo":
                return "仓库识别数据已生成"
            case "OperBoxInfo":
                return "干员识别数据已生成"
            case "EnterFacility", "InfrastConfirmButton", "ProductOfFacility":
                let rawFac = details["facility"] as? String ?? ""
                let fac = facilityNameMap[rawFac] ?? (rawFac.isEmpty ? "基建设施" : rawFac)
                let facLabel = (details["index"] as? Int).map { "\(fac) \($0 + 1)" } ?? fac
                if what == "EnterFacility" { return "基建换班：进入\(facLabel)" }
                if what == "InfrastConfirmButton" { return "基建换班：已确认\(facLabel)排班" }
                let rawProd = details["product"] as? String ?? ""
                let prod = productNameMap[rawProd] ?? rawProd
                return prod.isEmpty ? "基建产物：\(facLabel)" : "基建产物：\(facLabel) · \(prod)"
            case "InfrastTrainingTimeLeft":
                let op = details["operator"] as? String ?? ""
                let sk = details["skill"] as? String ?? ""
                let lvl = details["level"] as? Int
                let rem = details["time"] as? String ?? ""
                let target = [op, sk].filter { !$0.isEmpty }.joined(separator: "·")
                let lvlText = lvl.map { " M\($0)" } ?? ""
                let timeText = rem.isEmpty ? "" : "（剩余 \(rem)）"
                return target.isEmpty ? "训练室专精进行中\(timeText)" : "训练室专精中：\(target)\(lvlText)\(timeText)"
            case "RecruitTagsDetected":
                if let tags = details["tags"] as? [String], !tags.isEmpty {
                    return "公招识别标签：\(tags.joined(separator: "、"))"
                }
                return "公招标签识别完成"
            case "RecruitTagsSelected":
                if let tags = details["tags"] as? [String], !tags.isEmpty {
                    return "公招已选标签：\(tags.joined(separator: "、"))"
                }
                return "公招已选定标签"
            case "RecruitTagsRefreshed":
                if let cnt = details["count"] as? Int, let lim = details["refresh_limit"] as? Int {
                    return "公招：已刷新标签（第 \(cnt)/\(lim) 次）"
                }
                return "公招：已刷新标签"
            case "RecruitSpecialTag":
                level = .warn
                if let tag = details["tag"] as? String, !tag.isEmpty {
                    return "公招发现稀有标签：\(tag)"
                }
                if let tags = details["tags"] as? [String], !tags.isEmpty {
                    return "公招发现稀有标签：\(tags.joined(separator: "、"))"
                }
                return "公招发现稀有标签"
            case "RecruitResult":
                let lvl = details["level"] as? Int
                let tags = (details["tags"] as? [String]) ?? []
                let parts = [lvl.map { "\($0)★" }, tags.isEmpty ? nil : tags.joined(separator: "、")].compactMap { $0 }
                return parts.isEmpty ? "公招已完成选择" : "公招选择：\(parts.joined(separator: " · "))"
            case "RecruitNoPermit":
                level = .warn
                return "公招：已无招聘许可"
            case "RecruitRefresh":
                return "公招：已刷新标签"
            case "SanityBeforeStage", "SanityAfterStage":
                let cur = (details["current_sanity"] as? Int) ?? (details["current"] as? Int)
                let maxVal = (details["max_sanity"] as? Int) ?? (details["max"] as? Int)
                let prefix = what == "SanityBeforeStage" ? "战前理智" : "战后理智"
                if let cur, let maxVal { return "\(prefix)：\(cur)/\(maxVal)" }
                if let cur { return "\(prefix)：\(cur)" }
                return prefix
            case "FightTimes":
                let series = details["series"] as? Int
                let sanity = details["sanity_cost"] as? Int
                let done = details["times_finished"] as? Int
                var parts: [String] = []
                if let series { parts.append("连战 \(series) 次") }
                if let sanity { parts.append("预计消耗 \(sanity) 理智") }
                if let done, done > 0 { parts.append("已完成 \(done) 次") }
                return parts.isEmpty ? "理智作战次数已计算" : "理智作战：\(parts.joined(separator: " · "))"
            case "AnnihilationEntryNotFound":
                level = .warn
                return "作战导航：未找到剿灭作战入口"
            case "CopilotListLoadTaskFileSuccess":
                let stage = (details["stage_name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let idx = details["id"] as? Int
                let runLabel = idx.map { "（第 \($0 + 1) 轮）" } ?? ""
                if !stage.isEmpty { return "加载作业：\(stage)\(runLabel)" }
                if let file = details["file_name"] as? String, !file.isEmpty {
                    let base = (file as NSString).lastPathComponent
                    return "加载作业文件：\(base)\(runLabel)"
                }
                return "开始加载作业文件\(runLabel)"
            case "BattleFormation":
                if let ops = details["formation"] as? [String], !ops.isEmpty {
                    return "作业编队目标：\(ops.joined(separator: "、"))"
                }
                return "开始自动编队"
            case "BattleFormationSelected":
                let group = details["group_name"] as? String ?? ""
                let selected = details["selected"] as? String ?? ""
                if !selected.isEmpty {
                    if !group.isEmpty && group != selected {
                        return "自动编队已选：\(group) → \(selected)"
                    }
                    return "自动编队已选：\(selected)"
                }
                return "自动编队选择干员"
            case "CopilotAction":
                let rawAct = details["action"] as? String ?? ""
                let act = copilotActionNameMap[rawAct] ?? rawAct
                let target = details["target"] as? String ?? ""
                let parts = [act, target].filter { !$0.isEmpty }.joined(separator: " ")
                return parts.isEmpty ? "战斗进行中" : "战斗进行中：\(parts)"
            case "MaterialSynthesisStart":
                return "加工站：开始检查并合成材料"
            case "MaterialSynthesisMaterial":
                let mat = details["material"] as? String ?? ""
                let cnt = details["count"] as? Int
                if !mat.isEmpty, let cnt { return "加工站：准备合成 \(mat) ×\(cnt)" }
                return mat.isEmpty ? "加工站：核对合成目标" : "加工站：准备合成 \(mat)"
            case "MaterialSynthesisOperator":
                let mat = details["material"] as? String ?? ""
                return mat.isEmpty ? "加工站：配置副产物干员" : "加工站：为合成 \(mat) 配置干员"
            case "MaterialSynthesisCraft":
                let mat = details["material"] as? String ?? ""
                let cnt = details["count"] as? Int
                if !mat.isEmpty, let cnt { return "加工站：已合成 \(mat) ×\(cnt)" }
                return mat.isEmpty ? "加工站：已执行材料合成" : "加工站：已合成 \(mat)"
            case "MaterialSynthesisCompleted":
                return "加工站：材料合成完成"
            case "OperProgressDetail":
                let name = details["name"] as? String ?? ""
                let res = details["result"] as? String ?? ""
                let detail = details["result_detail"] as? String ?? ""
                let statusText: String = {
                    if detail == "AlreadySatisfied" { return "已达标" }
                    if res == "Success" { return "成功" }
                    if res == "Failed" { return "失败" }
                    return detail.isEmpty ? res : detail
                }()
                let masteries = (details["skill_mastery"] as? [Int]) ?? []
                let masteryText = masteries.isEmpty ? "" : "（专精 \(masteries.map { "M\($0)" }.joined(separator: "/"))）"
                return name.isEmpty ? "干员专精核验：\(statusText)" : "干员专精核验：\(name) · \(statusText)\(masteryText)"
            case "OperProgressSummary":
                let ok = details["success"] as? Int ?? 0
                let skip = details["skipped"] as? Int ?? 0
                let fail = details["failed"] as? Int ?? 0
                return "干员专精汇总：成功 \(ok) · 跳过 \(skip) · 失败 \(fail)"
            case "ExceededLimit":
                let sub = details["task"] as? String ?? ""
                switch sub {
                case "FullStageNavigation": return "关卡导航：已完成地图横向扫描"
                case "GoLastBattle": return "作战导航：当前不在上次关卡，切换常规寻关"
                case "ReturnButton", "StartUp": return "界面检测：当前已在主界面"
                case "CloseStonePage": return "作战准备：跳过源石弹窗检测"
                default: return sub.isEmpty ? "步骤检测完成：\(taskName)" : "步骤检测完成：\(taskName)（\(sub)）"
                }
            case "RoguelikeSettlement":
                let floor = details["floor"] as? Int
                let step = details["step"] as? Int
                let recruit = details["recruit"] as? Int
                let score = details["score"] as? Int
                let prog = [floor.map { "\($0)层" }, step.map { "\($0)步" }].compactMap { $0 }.joined(separator: " ")
                let parts = [prog.isEmpty ? nil : prog, recruit.map { "招募 \($0)" }, score.map { "得分 \($0)" }].compactMap { $0 }
                return parts.isEmpty ? "肉鸽结算完成" : "肉鸽结算：\(parts.joined(separator: " · "))"
            case "RoguelikeInvestment":
                let cnt = details["count"] as? Int
                let dep = details["deposit"] as? Int
                let depTxt = dep.flatMap { $0 >= 0 ? "（存款 \($0)）" : nil } ?? ""
                if let cnt, cnt >= 0 { return "肉鸽投资：\(cnt)\(depTxt)" }
                return "肉鸽投资完成\(depTxt)"
            case "RoguelikeEvent":
                if let name = details["name"] as? String, !name.isEmpty { return "肉鸽事件：\(name)" }
                return "肉鸽事件"
            default:
                return what.isEmpty ? "任务信息：\(taskName)" : "任务信息：\(taskName)（\(what)）"
            }
        default:
            return "\(taskName)：\(event)"
        }
    }
}

// MARK: - Training Detailed & Drop Statistics

public struct TrainingMaterialNode: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let iconId: String?
    public let count: Int?
    public let have: Int?
    public let needed: Int?
    public let stillNeeded: Int?
    public let craftable: Bool?
    public let children: [TrainingMaterialNode]?

    public var resolvedIconID: String? {
        if let iconId, !iconId.isEmpty { return iconId }
        return id.isEmpty ? nil : id
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, iconId, count, have, needed, stillNeeded, craftable, children
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        if let s = try? c.decode(String.self, forKey: .iconId), !s.isEmpty {
            self.iconId = s
        } else if let n = try? c.decode(Int.self, forKey: .iconId) {
            self.iconId = String(n)
        } else {
            self.iconId = nil
        }
        self.count = (try? c.decode(Double.self, forKey: .count)).map { Int($0.rounded()) }
        self.have = (try? c.decode(Double.self, forKey: .have)).map { Int($0.rounded()) }
        self.needed = (try? c.decode(Double.self, forKey: .needed)).map { Int($0.rounded()) }
        self.stillNeeded = (try? c.decode(Double.self, forKey: .stillNeeded)).map { Int($0.rounded()) }
        self.craftable = try? c.decode(Bool.self, forKey: .craftable)
        self.children = try? c.decode([TrainingMaterialNode].self, forKey: .children)
    }
}

public struct TrainingOperatorMeta: Codable, Sendable, Equatable {
    public let name: String
    public let rarity: Int?
    public let profession: String?
}

public struct TrainingQueueDetailedItem: Codable, Sendable, Equatable, Identifiable {
    public let operatorId: String
    public let `operator`: TrainingOperatorMeta?
    public let operatorName: String?
    public let currentElite: Int?
    public let targetElite: Int?
    public let progress: Double?
    public let isComplete: Bool?
    public let materials: [TrainingMaterialNode]?

    public var id: String { operatorId }
    public var displayName: String { `operator`?.name ?? operatorName ?? operatorId }
    public var rarity: Int { `operator`?.rarity ?? 6 }
}

public struct TrainingAutomationSettings: Codable, Sendable, Equatable {
    public var autoSwitch: Bool
    public var notifyOnComplete: Bool
    public var autoRunMission: Bool

    public init(autoSwitch: Bool = false, notifyOnComplete: Bool = true, autoRunMission: Bool = true) {
        self.autoSwitch = autoSwitch
        self.notifyOnComplete = notifyOnComplete
        self.autoRunMission = autoRunMission
    }

    private enum CodingKeys: String, CodingKey {
        case autoSwitch, notifyOnComplete, autoRunMission
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.autoSwitch = (try? c.decode(Bool.self, forKey: .autoSwitch)) ?? false
        self.notifyOnComplete = (try? c.decode(Bool.self, forKey: .notifyOnComplete)) ?? true
        self.autoRunMission = (try? c.decode(Bool.self, forKey: .autoRunMission)) ?? true
    }
}

public struct TrainingQueueFullResponse: Codable, Sendable, Equatable {
    public let queue: [TrainingQueueDetailedItem]
    public let settings: TrainingAutomationSettings?
    public let lastUpdated: String?
}

public struct DropStatTotal: Codable, Sendable, Equatable {
    public let sanity: Int
    public let battles: Int
    public let medicine: Int
    public let stone: Int
}

public struct DropStatItemEntry: Codable, Sendable, Equatable {
    public let count: Int
    public let iconId: String?
    public let stages: [String: Int]

    private enum CodingKeys: String, CodingKey { case count, iconId, stages }

    public init(count: Int, iconId: String? = nil, stages: [String: Int] = [:]) {
        self.count = count
        self.iconId = iconId
        self.stages = stages
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let n = try? c.decode(Int.self, forKey: .count) {
            self.count = n
        } else if let d = try? c.decode(Double.self, forKey: .count) {
            self.count = Int(d.rounded())
        } else {
            self.count = 0
        }
        if let s = try? c.decode(String.self, forKey: .iconId), !s.isEmpty {
            self.iconId = s
        } else if let n = try? c.decode(Int.self, forKey: .iconId) {
            self.iconId = String(n)
        } else {
            self.iconId = nil
        }
        if let rawDouble = try? c.decode([String: Double].self, forKey: .stages) {
            self.stages = rawDouble.mapValues { Int($0.rounded()) }
        } else if let rawInt = try? c.decode([String: Int].self, forKey: .stages) {
            self.stages = rawInt
        } else {
            self.stages = [:]
        }
    }
}

public struct DropStatStageEntry: Codable, Sendable, Equatable {
    public let battles: Int
    public let sanity: Int
    public let items: [String: Int]?
}

public struct DropDailyTrendPoint: Codable, Sendable, Equatable, Identifiable {
    public let date: String
    public let sanity: Int
    public let medicine: Int?
    public let stone: Int?
    public let battles: Int
    public let items: [String: Int]

    public var id: String { date }

    private enum CodingKeys: String, CodingKey {
        case date, sanity, medicine, stone, battles, items
    }

    public init(
        date: String,
        sanity: Int,
        medicine: Int? = nil,
        stone: Int? = nil,
        battles: Int,
        items: [String: Int] = [:]
    ) {
        self.date = date
        self.sanity = sanity
        self.medicine = medicine
        self.stone = stone
        self.battles = battles
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.date = (try? c.decode(String.self, forKey: .date)) ?? ""
        self.sanity = (try? c.decode(Int.self, forKey: .sanity)) ?? Int((try? c.decode(Double.self, forKey: .sanity)) ?? 0)
        self.medicine = (try? c.decode(Int.self, forKey: .medicine)) ?? (try? c.decode(Double.self, forKey: .medicine)).map { Int($0.rounded()) }
        self.stone = (try? c.decode(Int.self, forKey: .stone)) ?? (try? c.decode(Double.self, forKey: .stone)).map { Int($0.rounded()) }
        self.battles = (try? c.decode(Int.self, forKey: .battles)) ?? Int((try? c.decode(Double.self, forKey: .battles)) ?? 0)
        if let rawDouble = try? c.decode([String: Double].self, forKey: .items) {
            self.items = rawDouble.mapValues { Int($0.rounded()) }
        } else if let rawInt = try? c.decode([String: Int].self, forKey: .items) {
            self.items = rawInt
        } else {
            self.items = [:]
        }
    }
}

public struct DropStatisticsResponse: Codable, Sendable, Equatable {
    public let total: DropStatTotal
    public let items: [String: DropStatItemEntry]
    public let stages: [String: DropStatStageEntry]
    public let dailyTrend: [DropDailyTrendPoint]?
}

// MARK: - System Config, Version & Notifications

public struct MaaResourceStatus: Codable, Sendable, Equatable {
    public let lastUpdated: String?
    public let status: String?
    public let message: String?
}

public struct MaaVersionInfo: Codable, Sendable, Equatable {
    public let cli: String?
    public let core: String?
    public let raw: String?
    public let resource: MaaResourceStatus?
}

public struct AppUpdateStatus: Codable, Sendable, Equatable {
    public let currentVersion: String
    public let latestVersion: String?
    public let hasUpdate: Bool
    public let releaseName: String?
    public let releaseUrl: String?
    public let downloadUrl: String?
    public let assetName: String?
    public let assetSize: Int64?
    public let installUrl: String?
    public let installAssetName: String?
    public let installAssetSize: Int64?
    public let publishedAt: String?
    public let notes: String?
    public let platform: String?
    public let arch: String?
    public let canAutoInstall: Bool?
    public let canRemoteInstall: Bool?
    public let checkError: String?
}

public struct AppUpdateProgress: Codable, Sendable, Equatable {
    public let active: Bool
    public let phase: String
    public let downloaded: Int64?
    public let total: Int64?
    public let percent: Int?
    public let message: String?
    public let mode: String?
    public let error: String?

    public init(
        active: Bool,
        phase: String,
        downloaded: Int64? = nil,
        total: Int64? = nil,
        percent: Int? = nil,
        message: String? = nil,
        mode: String? = nil,
        error: String? = nil
    ) {
        self.active = active
        self.phase = phase
        self.downloaded = downloaded
        self.total = total
        self.percent = percent
        self.message = message
        self.mode = mode
        self.error = error
    }
}

public struct AppUpdateInstallResponse: Codable, Sendable, Equatable {
    public let started: Bool
    public let targetVersion: String?
    public let assetName: String?
    public let progress: AppUpdateProgress?
}

public struct MaaUpdateProgress: Codable, Sendable, Equatable {
    public let active: Bool
    public let kind: String?
    public let phase: String?
    public let bytesDownloaded: Int64?
    public let totalBytes: Int64?
    public let percent: Int?
    public let message: String?

    public init(
        active: Bool = false,
        kind: String? = nil,
        phase: String? = nil,
        bytesDownloaded: Int64? = nil,
        totalBytes: Int64? = nil,
        percent: Int? = nil,
        message: String? = nil
    ) {
        self.active = active
        self.kind = kind
        self.phase = phase
        self.bytesDownloaded = bytesDownloaded
        self.totalBytes = totalBytes
        self.percent = percent
        self.message = message
    }
}

public struct MaaConnectionSettings: Codable, Sendable, Equatable {
    public var adb_path: String
    public var address: String
    public var config: String?
    public var client_type: String?
    public var touch_mode: String?
    public var gpu_ocr: String?
    public var auto_reconnect: Bool?
    public var deployment_with_pause: Bool?
    public var adb_lite_enabled: Bool?

    public init(
        adb_path: String = "",
        address: String = "",
        config: String? = nil,
        client_type: String? = "Official",
        touch_mode: String? = nil,
        gpu_ocr: String? = nil,
        auto_reconnect: Bool? = true,
        deployment_with_pause: Bool? = false,
        adb_lite_enabled: Bool? = false
    ) {
        self.adb_path = adb_path
        self.address = address
        self.config = config
        self.client_type = client_type
        self.touch_mode = touch_mode
        self.gpu_ocr = gpu_ocr
        self.auto_reconnect = auto_reconnect
        self.deployment_with_pause = deployment_with_pause
        self.adb_lite_enabled = adb_lite_enabled
    }

    private enum CodingKeys: String, CodingKey {
        case adb_path, address, config, client_type, touch_mode, gpu_ocr, auto_reconnect, deployment_with_pause, adb_lite_enabled
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.adb_path = (try? c.decode(String.self, forKey: .adb_path)) ?? ""
        self.address = (try? c.decode(String.self, forKey: .address)) ?? ""
        self.config = try? c.decode(String.self, forKey: .config)
        self.client_type = try? c.decode(String.self, forKey: .client_type)
        self.touch_mode = try? c.decode(String.self, forKey: .touch_mode)
        if let s = try? c.decode(String.self, forKey: .gpu_ocr) {
            self.gpu_ocr = s
        } else if let n = try? c.decode(Int.self, forKey: .gpu_ocr) {
            self.gpu_ocr = String(n)
        } else {
            self.gpu_ocr = nil
        }
        self.auto_reconnect = try? c.decode(Bool.self, forKey: .auto_reconnect)
        self.deployment_with_pause = try? c.decode(Bool.self, forKey: .deployment_with_pause)
        self.adb_lite_enabled = try? c.decode(Bool.self, forKey: .adb_lite_enabled)
    }
}

public struct ResourceSourceConfig: Codable, Sendable, Equatable {
    public var type: String
    public var hasCdk: Bool
    public var cdkMasked: String?
    public var checkInterval: Int?

    public init(type: String = "git", hasCdk: Bool = false, cdkMasked: String? = nil, checkInterval: Int? = 600) {
        self.type = type
        self.hasCdk = hasCdk
        self.cdkMasked = cdkMasked
        self.checkInterval = checkInterval
    }

    private enum CodingKeys: String, CodingKey {
        case type, hasCdk, cdkMasked, checkInterval
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.type = (try? c.decode(String.self, forKey: .type)) ?? "git"
        self.hasCdk = (try? c.decode(Bool.self, forKey: .hasCdk)) ?? false
        self.cdkMasked = try? c.decode(String.self, forKey: .cdkMasked)
        self.checkInterval = try? c.decode(Int.self, forKey: .checkInterval)
    }
}

public struct ResourceSourceUpdate: Encodable, Sendable, Equatable {
    public let type: String
    public let cdk: String?
    public let checkInterval: Int?

    public init(type: String, cdk: String? = nil, checkInterval: Int? = nil) {
        self.type = type
        self.cdk = cdk
        self.checkInterval = checkInterval
    }
}

public struct ConnectionTestResult: Codable, Sendable, Equatable {
    public let connected: Bool?
    public let message: String?
}

public struct TelegramChannelConfig: Codable, Sendable, Equatable {
    public var enabled: Bool
    public var botToken: String
    public var chatId: String

    public init(enabled: Bool = false, botToken: String = "", chatId: String = "") {
        self.enabled = enabled
        self.botToken = botToken
        self.chatId = chatId
    }

    private enum CodingKeys: String, CodingKey { case enabled, botToken, chatId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? false
        self.botToken = (try? c.decode(String.self, forKey: .botToken)) ?? ""
        if let s = try? c.decode(String.self, forKey: .chatId) {
            self.chatId = s
        } else if let n = try? c.decode(Int64.self, forKey: .chatId) {
            self.chatId = String(n)
        } else {
            self.chatId = ""
        }
    }
}

public struct WebhookChannelConfig: Codable, Sendable, Equatable {
    public var enabled: Bool
    public var url: String
    public var header: String
    public var secret: String

    public init(enabled: Bool = false, url: String = "", header: String = "", secret: String = "") {
        self.enabled = enabled
        self.url = url
        self.header = header
        self.secret = secret
    }

    private enum CodingKeys: String, CodingKey { case enabled, url, header, secret }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? false
        self.url = (try? c.decode(String.self, forKey: .url)) ?? ""
        self.header = (try? c.decode(String.self, forKey: .header)) ?? ""
        self.secret = (try? c.decode(String.self, forKey: .secret)) ?? ""
    }
}

public struct NotificationChannelsConfig: Codable, Sendable, Equatable {
    public var telegram: TelegramChannelConfig
    public var webhook: WebhookChannelConfig

    public init(
        telegram: TelegramChannelConfig = TelegramChannelConfig(),
        webhook: WebhookChannelConfig = WebhookChannelConfig()
    ) {
        self.telegram = telegram
        self.webhook = webhook
    }

    private enum CodingKeys: String, CodingKey { case telegram, webhook }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.telegram = (try? c.decode(TelegramChannelConfig.self, forKey: .telegram)) ?? TelegramChannelConfig()
        self.webhook = (try? c.decode(WebhookChannelConfig.self, forKey: .webhook)) ?? WebhookChannelConfig()
    }
}

public struct NotificationSettingsModel: Codable, Sendable, Equatable {
    public var enabled: Bool
    public var channels: NotificationChannelsConfig

    public init(enabled: Bool = false, channels: NotificationChannelsConfig = NotificationChannelsConfig()) {
        self.enabled = enabled
        self.channels = channels
    }

    private enum CodingKeys: String, CodingKey { case enabled, channels }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? false
        self.channels = (try? c.decode(NotificationChannelsConfig.self, forKey: .channels)) ?? NotificationChannelsConfig()
    }
}

public struct NotificationTestResult: Codable, Sendable, Equatable {
    public let success: Bool
    public let message: String
}

public struct NotificationTestResponse: Decodable, Sendable {
    public let channel: String?
    public let result: NotificationTestResult
}

// MARK: - Operator Mastery Catalog & Detail

public struct MasterySkillSummary: Codable, Sendable, Equatable, Identifiable {
    public let index: Int
    public let skillId: String
    public let name: String
    public let iconId: String?
    public let currentMastery: Int?

    public var id: String { "\(index)-\(skillId)" }

    private enum CodingKeys: String, CodingKey {
        case index, skillId, name, iconId, currentMastery
    }

    public init(index: Int, skillId: String, name: String, iconId: String? = nil, currentMastery: Int? = nil) {
        self.index = index
        self.skillId = skillId
        self.name = name
        self.iconId = iconId
        self.currentMastery = currentMastery
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.index = Int((try? c.decode(Double.self, forKey: .index)) ?? 1)
        self.skillId = (try? c.decode(String.self, forKey: .skillId)) ?? ""
        self.name = (try? c.decode(String.self, forKey: .name)) ?? "技能 \(self.index)"
        self.iconId = try? c.decode(String.self, forKey: .iconId)
        if let v = try? c.decode(Int.self, forKey: .currentMastery) {
            self.currentMastery = max(0, min(3, v))
        } else if let d = try? c.decode(Double.self, forKey: .currentMastery) {
            self.currentMastery = max(0, min(3, Int(d)))
        } else {
            self.currentMastery = nil
        }
    }
}

public struct MasteryCandidate: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let rarity: Int
    public let profession: String
    public let currentElite: Int
    public let currentLevel: Int
    public let owned: Bool
    public let skillCount: Int
    public let skills: [MasterySkillSummary]
    public let eligible: Bool
    public let disabledReason: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, rarity, profession, currentElite, currentLevel
        case owned, skillCount, skills, eligible, disabledReason
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? ""
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        self.rarity = Int((try? c.decode(Double.self, forKey: .rarity)) ?? 6)
        self.profession = (try? c.decode(String.self, forKey: .profession)) ?? ""
        self.currentElite = Int((try? c.decode(Double.self, forKey: .currentElite)) ?? 0)
        self.currentLevel = Int((try? c.decode(Double.self, forKey: .currentLevel)) ?? 1)
        self.owned = (try? c.decode(Bool.self, forKey: .owned)) ?? false
        self.skillCount = (try? c.decode(Int.self, forKey: .skillCount)) ?? 0
        self.skills = (try? c.decode([MasterySkillSummary].self, forKey: .skills)) ?? []
        self.eligible = (try? c.decode(Bool.self, forKey: .eligible)) ?? false
        self.disabledReason = try? c.decode(String.self, forKey: .disabledReason)
    }
}

public struct MasteryCandidateListResponse: Decodable, Sendable, Equatable {
    public let operators: [MasteryCandidate]
    public let total: Int

    private enum CodingKeys: String, CodingKey { case operators, total }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.operators = (try? c.decode([MasteryCandidate].self, forKey: .operators)) ?? []
        self.total = (try? c.decode(Int.self, forKey: .total)) ?? self.operators.count
    }
}

public struct MasteryMaterialNode: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let iconId: String?
    public let count: Int
    public let have: Int
    public let needed: Int
    public let stillNeeded: Int

    private enum CodingKeys: String, CodingKey {
        case id, name, iconId, count, have, needed, stillNeeded
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        self.iconId = try? c.decode(String.self, forKey: .iconId)
        self.count = Int((try? c.decode(Double.self, forKey: .count)) ?? 0)
        self.have = Int((try? c.decode(Double.self, forKey: .have)) ?? 0)
        self.needed = Int((try? c.decode(Double.self, forKey: .needed)) ?? 0)
        self.stillNeeded = Int((try? c.decode(Double.self, forKey: .stillNeeded)) ?? 0)
    }
}

public struct MasteryLevelDetail: Codable, Sendable, Equatable {
    public let level: Int
    public let materialNodes: [MasteryMaterialNode]

    private enum CodingKeys: String, CodingKey { case level, materialNodes }

    public init(level: Int, materialNodes: [MasteryMaterialNode] = []) {
        self.level = level
        self.materialNodes = materialNodes
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.level = Int((try? c.decode(Double.self, forKey: .level)) ?? 1)
        self.materialNodes = (try? c.decode([MasteryMaterialNode].self, forKey: .materialNodes)) ?? []
    }
}

public struct MasterySkillDetailLevel: Codable, Sendable, Equatable, Identifiable {
    public let masteryLevel: Int
    public let description: String
    public let spCost: Int
    public let initSp: Int
    public let duration: Double
    public let maxChargeTime: Int?

    public var id: Int { masteryLevel }

    private enum CodingKeys: String, CodingKey {
        case masteryLevel, description, spCost, initSp, duration, maxChargeTime
    }

    public init(masteryLevel: Int, description: String, spCost: Int, initSp: Int, duration: Double, maxChargeTime: Int? = nil) {
        self.masteryLevel = masteryLevel
        self.description = description
        self.spCost = spCost
        self.initSp = initSp
        self.duration = duration
        self.maxChargeTime = maxChargeTime
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.masteryLevel = Int((try? c.decode(Double.self, forKey: .masteryLevel)) ?? 0)
        self.description = (try? c.decode(String.self, forKey: .description)) ?? ""
        self.spCost = Int((try? c.decode(Double.self, forKey: .spCost)) ?? 0)
        self.initSp = Int((try? c.decode(Double.self, forKey: .initSp)) ?? 0)
        self.duration = (try? c.decode(Double.self, forKey: .duration)) ?? 0
        if let v = try? c.decode(Int.self, forKey: .maxChargeTime), v > 1 {
            self.maxChargeTime = v
        } else {
            self.maxChargeTime = nil
        }
    }
}

public struct MasterySkillDetail: Codable, Sendable, Equatable, Identifiable {
    public let index: Int
    public let skillId: String
    public let name: String
    public let iconId: String?
    public let iconUrl: String?
    public let spType: String?
    public let skillType: String?
    public let levelDetails: [MasterySkillDetailLevel]
    public let currentMastery: Int?
    public let levels: [MasteryLevelDetail]
    public let nextMaterialNodes: [MasteryMaterialNode]

    public var id: String { "\(index)-\(skillId)" }

    public func materialNodes(forDeclaredLevel declaredLevel: Int) -> [MasteryMaterialNode] {
        let targetNext = min(3, max(1, declaredLevel + 1))
        if let match = levels.first(where: { $0.level == targetNext }), !match.materialNodes.isEmpty {
            return match.materialNodes
        }
        return nextMaterialNodes
    }

    private enum CodingKeys: String, CodingKey {
        case index, skillId, name, iconId, iconUrl, spType, skillType, levelDetails, currentMastery, levels, nextMaterialNodes
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.index = Int((try? c.decode(Double.self, forKey: .index)) ?? 1)
        self.skillId = (try? c.decode(String.self, forKey: .skillId)) ?? ""
        self.name = (try? c.decode(String.self, forKey: .name)) ?? "技能 \(self.index)"
        self.iconId = try? c.decode(String.self, forKey: .iconId)
        self.iconUrl = try? c.decode(String.self, forKey: .iconUrl)
        self.spType = try? c.decode(String.self, forKey: .spType)
        self.skillType = try? c.decode(String.self, forKey: .skillType)
        self.levelDetails = (try? c.decode([MasterySkillDetailLevel].self, forKey: .levelDetails)) ?? []
        if let v = try? c.decode(Int.self, forKey: .currentMastery) {
            self.currentMastery = max(0, min(3, v))
        } else if let d = try? c.decode(Double.self, forKey: .currentMastery) {
            self.currentMastery = max(0, min(3, Int(d)))
        } else {
            self.currentMastery = nil
        }
        self.levels = (try? c.decode([MasteryLevelDetail].self, forKey: .levels)) ?? []
        self.nextMaterialNodes = (try? c.decode([MasteryMaterialNode].self, forKey: .nextMaterialNodes)) ?? []
    }
}

public struct MasteryOperatorDetail: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let rarity: Int
    public let profession: String
    public let currentElite: Int
    public let currentLevel: Int
    public let owned: Bool
    public let skills: [MasterySkillDetail]

    private enum CodingKeys: String, CodingKey {
        case id, name, rarity, profession, currentElite, currentLevel, owned, skills
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? ""
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        self.rarity = Int((try? c.decode(Double.self, forKey: .rarity)) ?? 6)
        self.profession = (try? c.decode(String.self, forKey: .profession)) ?? ""
        self.currentElite = Int((try? c.decode(Double.self, forKey: .currentElite)) ?? 0)
        self.currentLevel = Int((try? c.decode(Double.self, forKey: .currentLevel)) ?? 1)
        self.owned = (try? c.decode(Bool.self, forKey: .owned)) ?? false
        self.skills = (try? c.decode([MasterySkillDetail].self, forKey: .skills)) ?? []
    }
}

public struct MasteryAddItemInput: Encodable, Sendable, Equatable {
    public let operatorId: String
    public let skillIndex: Int
    public let targetLevel: Int
    public let declaredLevel: Int

    public init(operatorId: String, skillIndex: Int, targetLevel: Int, declaredLevel: Int = 0) {
        self.operatorId = operatorId
        self.skillIndex = skillIndex
        self.targetLevel = targetLevel
        self.declaredLevel = declaredLevel
    }
}

// MARK: - Roguelike & Task Status

public struct RoguelikeSettlement: Codable, Sendable, Equatable {
    public let gamePass: Bool?
    public let floor: Int?
    public let step: Int?
    public let score: Int?
    public let exp: Int?
    public let recruit: Int?
}

public struct RoguelikeProgressInfo: Codable, Sendable, Equatable {
    public let status: String?
    public let theme: String?
    public let floor: Int?
    public let step: Int?
    public let currentTask: String?
    public let currentNode: String?
    public let lastEvent: String?
    public let investmentCount: Int?
    public let investmentTotal: Int?
    public let investmentFull: Bool?
    public let completedNodes: Int?
    public let runsCompleted: Int?
    public let recentEvents: [String]?
    public let settlement: RoguelikeSettlement?
}

public struct TaskStatusSnapshot: Codable, Sendable, Equatable {
    public let isRunning: Bool
    public let taskName: String?
    public let taskType: String?
    public let currentStage: String?
    public let currentStep: Int?
    public let totalSteps: Int?
    public let roguelikeProgress: RoguelikeProgressInfo?

    private enum CodingKeys: String, CodingKey {
        case isRunning, taskName, taskType, currentStage, currentStep, totalSteps, roguelikeProgress
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.isRunning = (try? c.decode(Bool.self, forKey: .isRunning)) ?? false
        self.taskName = try? c.decode(String.self, forKey: .taskName)
        self.taskType = try? c.decode(String.self, forKey: .taskType)
        self.currentStage = try? c.decode(String.self, forKey: .currentStage)
        self.currentStep = try? c.decode(Int.self, forKey: .currentStep)
        self.totalSteps = try? c.decode(Int.self, forKey: .totalSteps)
        self.roguelikeProgress = try? c.decode(RoguelikeProgressInfo.self, forKey: .roguelikeProgress)
    }
}

public struct RoguelikeUserConfigPayload: Codable, Sendable, Equatable {
    public var taskInputs: [String: String]?
    public var advancedParams: [String: [String: JSONValue]]?

    public init(taskInputs: [String: String]? = nil, advancedParams: [String: [String: JSONValue]]? = nil) {
        self.taskInputs = taskInputs
        self.advancedParams = advancedParams
    }
}

// MARK: - Custom Tools

public struct CustomToolInfo: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let description: String
    public let requiresParams: Bool?
    public let paramsKey: String?
}

public struct CustomToolsListResponse: Codable, Sendable, Equatable {
    public let tools: [CustomToolInfo]

    private enum CodingKeys: String, CodingKey { case tools }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.tools = (try? c.decode([CustomToolInfo].self, forKey: .tools)) ?? []
    }
}

// MARK: - Training Operators & Planner

public struct TrainingOperatorCandidate: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let rarity: Int
    public let profession: String?
    public let currentElite: Int?
    public let currentLevel: Int?
    public let targetElite: Int?
    public let owned: Bool?
    public let canTrain: Bool?
    public let hasMaterialData: Bool?
    public let disabledReason: String?
}

public struct TrainingOperatorsListResponse: Decodable, Sendable, Equatable {
    public let operators: [TrainingOperatorCandidate]

    private enum CodingKeys: String, CodingKey { case operators }

    public init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(),
           let arr = try? single.decode([TrainingOperatorCandidate].self) {
            self.operators = arr
            return
        }
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.operators = (try? c.decode([TrainingOperatorCandidate].self, forKey: .operators)) ?? []
    }
}

public struct TrainingPlanStageMaterial: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let count: Int

    private enum CodingKeys: String, CodingKey { case id, name, count }

    public init(id: String, name: String, count: Int) {
        self.id = id
        self.name = name
        self.count = count
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        self.count = Int(((try? c.decode(Double.self, forKey: .count)) ?? 0).rounded())
    }
}

public struct TrainingPlanStage: Codable, Sendable, Equatable, Identifiable {
    public let stage: String
    public let stageName: String?
    public let totalTimes: Int?
    public let times: Int?
    public let sanity: Int?
    public let sanityPerRun: Int?
    public let isOpen: Bool?
    public let openReason: String?
    public let materials: [TrainingPlanStageMaterial]

    public var id: String { stage }
    public var resolvedTimes: Int { times ?? totalTimes ?? 0 }
    public var resolvedSanity: Int { sanity ?? (sanityPerRun.map { $0 * max(1, resolvedTimes) }) ?? 0 }

    private struct StageOpenObj: Decodable {
        let isOpen: Bool?
        let reason: String?
        let stageName: String?
    }

    private enum CodingKeys: String, CodingKey {
        case stage, stageName, totalTimes, times, sanity, sanityPerRun, isOpen, openReason, materials
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.stage = (try? c.decode(String.self, forKey: .stage)) ?? ""
        self.totalTimes = (try? c.decode(Double.self, forKey: .totalTimes)).map { Int($0.rounded()) }
        self.times = (try? c.decode(Double.self, forKey: .times)).map { Int($0.rounded()) }
        self.sanity = (try? c.decode(Double.self, forKey: .sanity)).map { Int($0.rounded()) }
        self.sanityPerRun = (try? c.decode(Double.self, forKey: .sanityPerRun)).map { Int($0.rounded()) }
        self.materials = (try? c.decode([TrainingPlanStageMaterial].self, forKey: .materials)) ?? []

        var parsedName = try? c.decode(String.self, forKey: .stageName)
        var parsedReason = try? c.decode(String.self, forKey: .openReason)
        if let openBool = try? c.decode(Bool.self, forKey: .isOpen) {
            self.isOpen = openBool
        } else if let openObj = try? c.decode(StageOpenObj.self, forKey: .isOpen) {
            self.isOpen = openObj.isOpen
            if parsedName == nil || parsedName?.isEmpty == true { parsedName = openObj.stageName }
            if parsedReason == nil { parsedReason = openObj.reason }
        } else {
            self.isOpen = nil
        }
        self.stageName = parsedName
        self.openReason = parsedReason
    }
}

public struct TrainingPlanSummary: Codable, Sendable, Equatable {
    public let totalStages: Int?
    public let totalTimes: Int?
    public let totalSanity: Int?
    public let backlogCount: Int?
    public let openStageCount: Int?
    public let closedStageCount: Int?
}

public struct TrainingPlanResponse: Codable, Sendable, Equatable {
    public let mode: String?
    public let operators: [JSONValue]?
    public let stages: [TrainingPlanStage]?
    public let openStages: [TrainingPlanStage]?
    public let closedStages: [TrainingPlanStage]?
    public let totalSanity: Int?
    public let estimatedTimeMinutes: Int?
    public let estimatedTime: String?
    public let warnings: [String]?
    public let summary: TrainingPlanSummary?
    public let materialHierarchy: [TrainingMaterialNode]?
    public let synthesisTree: [TrainingMaterialNode]?

    private enum CodingKeys: String, CodingKey {
        case mode, operators, stages, openStages, closedStages, totalSanity, estimatedTime, warnings, summary, materialHierarchy, synthesisTree
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.mode = try? c.decode(String.self, forKey: .mode)
        self.operators = try? c.decode([JSONValue].self, forKey: .operators)
        self.stages = try? c.decode([TrainingPlanStage].self, forKey: .stages)
        self.openStages = try? c.decode([TrainingPlanStage].self, forKey: .openStages)
        self.closedStages = try? c.decode([TrainingPlanStage].self, forKey: .closedStages)
        self.totalSanity = (try? c.decode(Double.self, forKey: .totalSanity)).map { Int($0.rounded()) }
        if let mins = try? c.decode(Int.self, forKey: .estimatedTime) {
            self.estimatedTimeMinutes = mins
            if mins > 0 {
                self.estimatedTime = mins >= 60 ? "约 \(mins / 60) 小时 \(mins % 60) 分钟" : "约 \(mins) 分钟"
            } else {
                self.estimatedTime = nil
            }
        } else if let s = try? c.decode(String.self, forKey: .estimatedTime) {
            self.estimatedTimeMinutes = Int(s)
            self.estimatedTime = s
        } else {
            self.estimatedTimeMinutes = nil
            self.estimatedTime = nil
        }
        self.warnings = try? c.decode([String].self, forKey: .warnings)
        self.summary = try? c.decode(TrainingPlanSummary.self, forKey: .summary)
        self.materialHierarchy = try? c.decode([TrainingMaterialNode].self, forKey: .materialHierarchy)
        self.synthesisTree = try? c.decode([TrainingMaterialNode].self, forKey: .synthesisTree)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(mode, forKey: .mode)
        try c.encodeIfPresent(operators, forKey: .operators)
        try c.encodeIfPresent(stages, forKey: .stages)
        try c.encodeIfPresent(openStages, forKey: .openStages)
        try c.encodeIfPresent(closedStages, forKey: .closedStages)
        try c.encodeIfPresent(totalSanity, forKey: .totalSanity)
        try c.encodeIfPresent(estimatedTimeMinutes, forKey: .estimatedTime)
        try c.encodeIfPresent(warnings, forKey: .warnings)
        try c.encodeIfPresent(summary, forKey: .summary)
    }
}

public struct ApplyTrainingPlanResponse: Codable, Sendable, Equatable {
    public let stageCount: Int?
    public let totalStages: Int?
}

// MARK: - Auth Sessions & PATs

public struct AuthSessionInfo: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let device: String?
    public let userAgent: String?
    public let remoteAddr: String?
    public let ipAddress: String?
    public let createdAt: String?
    public let lastUsedAt: String?
    public let current: Bool?

    public var resolvedDevice: String {
        if let device = device?.trimmingCharacters(in: .whitespacesAndNewlines), !device.isEmpty {
            return device
        }
        if let ua = userAgent?.trimmingCharacters(in: .whitespacesAndNewlines), !ua.isEmpty {
            if ua.contains("LaPluma") || ua.contains("CFNetwork") { return "iPhone · La Pluma App" }
            if ua.contains("iPhone") { return "iPhone 浏览器" }
            if ua.contains("Macintosh") { return "macOS · 浏览器" }
            return String(ua.prefix(24))
        }
        return "未知设备"
    }

    public var resolvedRemoteAddr: String {
        if let remoteAddr = remoteAddr?.trimmingCharacters(in: .whitespacesAndNewlines), !remoteAddr.isEmpty {
            return remoteAddr
        }
        if let ipAddress = ipAddress?.trimmingCharacters(in: .whitespacesAndNewlines), !ipAddress.isEmpty {
            return ipAddress
        }
        return "-"
    }

    public init(
        id: String,
        device: String? = nil,
        userAgent: String? = nil,
        remoteAddr: String? = nil,
        ipAddress: String? = nil,
        createdAt: String? = nil,
        lastUsedAt: String? = nil,
        current: Bool? = nil
    ) {
        self.id = id
        self.device = device
        self.userAgent = userAgent
        self.remoteAddr = remoteAddr
        self.ipAddress = ipAddress
        self.createdAt = createdAt
        self.lastUsedAt = lastUsedAt
        self.current = current
    }
}

public struct AuthSessionsResponse: Codable, Sendable, Equatable {
    public let sessions: [AuthSessionInfo]
}

public struct AuthPATInfo: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let prefix: String?
    public let createdAt: String?
    public let lastUsedAt: String?
    public let expiresAt: String?
}

public struct AuthTokensResponse: Codable, Sendable, Equatable {
    public let tokens: [AuthPATInfo]
}

public struct AuthPATIssued: Codable, Sendable, Equatable {
    public let token: String
    public let info: AuthPATInfo?
}

public struct AuthAuditEvent: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let userId: String?
    public let username: String?
    public let action: String
    public let device: String?
    public let remoteAddr: String?
    public let success: Bool
    public let detail: String?
    public let timestamp: String

    public init(
        id: String,
        userId: String? = nil,
        username: String? = nil,
        action: String,
        device: String? = nil,
        remoteAddr: String? = nil,
        success: Bool = true,
        detail: String? = nil,
        timestamp: String = ""
    ) {
        self.id = id
        self.userId = userId
        self.username = username
        self.action = action
        self.device = device
        self.remoteAddr = remoteAddr
        self.success = success
        self.detail = detail
        self.timestamp = timestamp
    }

    private enum CodingKeys: String, CodingKey {
        case id, userId, username, action, device, remoteAddr, success, detail, timestamp
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.userId = try? c.decode(String.self, forKey: .userId)
        self.username = try? c.decode(String.self, forKey: .username)
        self.action = (try? c.decode(String.self, forKey: .action)) ?? ""
        self.device = try? c.decode(String.self, forKey: .device)
        self.remoteAddr = try? c.decode(String.self, forKey: .remoteAddr)
        self.success = (try? c.decode(Bool.self, forKey: .success)) ?? true
        self.detail = try? c.decode(String.self, forKey: .detail)
        self.timestamp = (try? c.decode(String.self, forKey: .timestamp)) ?? ""
    }
}

public struct AuthAuditResponse: Codable, Sendable, Equatable {
    public let events: [AuthAuditEvent]

    private enum CodingKeys: String, CodingKey { case events }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.events = (try? c.decode([AuthAuditEvent].self, forKey: .events)) ?? []
    }
}

public struct AuthUsersResponse: Codable, Sendable, Equatable {
    public let users: [AuthUser]

    private enum CodingKeys: String, CodingKey { case users }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.users = (try? c.decode([AuthUser].self, forKey: .users)) ?? []
    }
}

public struct AuthUserEnvelope: Codable, Sendable, Equatable {
    public let user: AuthUser
}

// MARK: - Device Discovery, Auto-Update & Clipboard

public struct DiscoveredDevice: Codable, Sendable, Equatable, Identifiable {
    public var id: String { "\(address)|\(source)|\(adbPath ?? "")" }
    public let address: String
    public let state: String
    public let details: String?
    public let adbPath: String?
    public let source: String

    public init(
        address: String,
        state: String = "candidate",
        details: String? = nil,
        adbPath: String? = nil,
        source: String = "adb"
    ) {
        self.address = address
        self.state = state
        self.details = details
        self.adbPath = adbPath
        self.source = source
    }

    private enum CodingKeys: String, CodingKey {
        case address, state, details, adbPath, source
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.address = (try? c.decode(String.self, forKey: .address)) ?? ""
        self.state = (try? c.decode(String.self, forKey: .state)) ?? "unknown"
        self.details = try? c.decode(String.self, forKey: .details)
        self.adbPath = try? c.decode(String.self, forKey: .adbPath)
        self.source = (try? c.decode(String.self, forKey: .source)) ?? "adb"
    }
}

public struct DeviceDiscoveryResult: Codable, Sendable, Equatable {
    public let success: Bool
    public let message: String
    public let devices: [DiscoveredDevice]
    public let candidates: [DiscoveredDevice]

    public var allFound: [DiscoveredDevice] {
        var seen = Set<String>()
        var merged: [DiscoveredDevice] = []
        for d in devices + candidates where !d.address.isEmpty {
            if seen.insert(d.address).inserted {
                merged.append(d)
            }
        }
        return merged
    }

    private enum CodingKeys: String, CodingKey {
        case success, message, devices, candidates
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.success = (try? c.decode(Bool.self, forKey: .success)) ?? true
        self.message = (try? c.decode(String.self, forKey: .message)) ?? ""
        self.devices = (try? c.decode([DiscoveredDevice].self, forKey: .devices)) ?? []
        self.candidates = (try? c.decode([DiscoveredDevice].self, forKey: .candidates)) ?? []
    }
}

public struct AutoUpdateConfig: Codable, Sendable, Equatable {
    public var enabled: Bool
    public var time: String
    public var updateCore: Bool
    public var updateResources: Bool

    public init(
        enabled: Bool = false,
        time: String = "04:00",
        updateCore: Bool = true,
        updateResources: Bool = true
    ) {
        self.enabled = enabled
        self.time = time
        self.updateCore = updateCore
        self.updateResources = updateResources
    }

    private enum CodingKeys: String, CodingKey {
        case enabled, time, updateCore, updateResources
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? false
        self.time = (try? c.decode(String.self, forKey: .time)) ?? "04:00"
        self.updateCore = (try? c.decode(Bool.self, forKey: .updateCore)) ?? true
        self.updateResources = (try? c.decode(Bool.self, forKey: .updateResources)) ?? true
    }
}

public struct ClipboardPayload: Codable, Sendable, Equatable {
    public let text: String
}

// MARK: - OperBox, Depot, Mastery Preflight & Log Cleanup (P2)

public struct OperBoxOperatorItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let rarity: Int
    public let own: Bool
    public let elite: Int?
    public let level: Int?
    public let potential: Int?
    public let profession: String?
    public let maxMastery: Int
    public let maxEquipLevel: Int

    public init(
        id: String,
        name: String,
        rarity: Int = 0,
        own: Bool = true,
        elite: Int? = nil,
        level: Int? = nil,
        potential: Int? = nil,
        profession: String? = nil,
        maxMastery: Int = 0,
        maxEquipLevel: Int = 0
    ) {
        self.id = id
        self.name = name
        self.rarity = rarity
        self.own = own
        self.elite = elite
        self.level = level
        self.potential = potential
        self.profession = profession
        self.maxMastery = maxMastery
        self.maxEquipLevel = maxEquipLevel
    }
}

public struct OperBoxDataResponse: Decodable, Sendable, Equatable {
    public let timestamp: String?
    public let source: String?
    public let operCount: Int
    public let totalOperCount: Int
    public let operators: [OperBoxOperatorItem]

    private enum CodingKeys: String, CodingKey {
        case timestamp, source, operCount, totalOperCount, data, allOpers, operators
    }

    public init(
        timestamp: String? = nil,
        source: String? = nil,
        operCount: Int = 0,
        totalOperCount: Int = 0,
        operators: [OperBoxOperatorItem] = []
    ) {
        self.timestamp = timestamp
        self.source = source
        self.operCount = operCount
        self.totalOperCount = totalOperCount
        self.operators = operators
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.timestamp = try? c.decode(String.self, forKey: .timestamp)
        self.source = try? c.decode(String.self, forKey: .source)
        let rawData = (try? c.decode([JSONValue].self, forKey: .data))
            ?? (try? c.decode([JSONValue].self, forKey: .operators))
            ?? []
        let rawAll = (try? c.decode([JSONValue].self, forKey: .allOpers)) ?? []

        var detailByKey: [String: OperBoxOperatorItem] = [:]
        var orderedKeys: [String] = []

        func parseEntry(_ val: JSONValue, defaultOwn: Bool) -> OperBoxOperatorItem? {
            guard case .object(let o) = val else { return nil }
            let id = o["id"]?.stringValue ?? ""
            let name = o["name"]?.stringValue ?? id
            guard !id.isEmpty || !name.isEmpty else { return nil }
            let rarity = o["rarity"]?.intValue ?? 0
            let own = o["own"]?.boolValue ?? defaultOwn
            let elite = o["elite"]?.intValue
            let level = o["level"]?.intValue
            let potential = o["potential"]?.intValue
            let profession = o["profession"]?.stringValue
            var maxMastery = 0
            if case .array(let skills) = o["skills"] {
                for sk in skills {
                    if case .object(let s) = sk, let lv = s["level"]?.intValue {
                        maxMastery = max(maxMastery, lv)
                    }
                }
            }
            var maxEquip = 0
            if case .array(let equips) = o["equips"] {
                for eq in equips {
                    if case .object(let e) = eq, e["locked"]?.boolValue != true, let lv = e["level"]?.intValue {
                        maxEquip = max(maxEquip, lv)
                    }
                }
            }
            return OperBoxOperatorItem(
                id: id.isEmpty ? name : id,
                name: name.isEmpty ? id : name,
                rarity: rarity,
                own: own,
                elite: elite,
                level: level,
                potential: potential,
                profession: profession,
                maxMastery: maxMastery,
                maxEquipLevel: maxEquip
            )
        }

        for entry in rawData {
            if let op = parseEntry(entry, defaultOwn: true) {
                let key = op.id
                if detailByKey[key] == nil { orderedKeys.append(key) }
                detailByKey[key] = op
            }
        }
        for entry in rawAll {
            if let base = parseEntry(entry, defaultOwn: false) {
                let key = base.id
                if let existing = detailByKey[key] {
                    detailByKey[key] = OperBoxOperatorItem(
                        id: existing.id,
                        name: existing.name.isEmpty ? base.name : existing.name,
                        rarity: existing.rarity > 0 ? existing.rarity : base.rarity,
                        own: existing.own || base.own,
                        elite: existing.elite ?? base.elite,
                        level: existing.level ?? base.level,
                        potential: existing.potential ?? base.potential,
                        profession: existing.profession ?? base.profession,
                        maxMastery: existing.maxMastery,
                        maxEquipLevel: existing.maxEquipLevel
                    )
                } else {
                    orderedKeys.append(key)
                    detailByKey[key] = base
                }
            }
        }

        let merged = orderedKeys.compactMap { detailByKey[$0] }
        self.operators = merged
        self.operCount = (try? c.decode(Int.self, forKey: .operCount)) ?? merged.count(where: \.own)
        self.totalOperCount = (try? c.decode(Int.self, forKey: .totalOperCount)) ?? merged.count
    }
}

public struct DepotItemEntry: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let count: Int
    public let iconId: String?
    public let classifyType: String
    public let sortId: Double

    public var resolvedIconID: String {
        if let iconId, !iconId.isEmpty { return iconId }
        return id
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, count, icon, iconId, classifyType, sortId
    }

    public init(
        id: String,
        name: String,
        count: Int,
        iconId: String? = nil,
        classifyType: String = "MATERIAL",
        sortId: Double = 0
    ) {
        self.id = id
        self.name = name
        self.count = count
        self.iconId = iconId
        self.classifyType = classifyType
        self.sortId = sortId
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.name = (try? c.decode(String.self, forKey: .name)) ?? self.id
        if let i = try? c.decode(Int.self, forKey: .count) {
            self.count = i
        } else if let d = try? c.decode(Double.self, forKey: .count) {
            self.count = Int(d)
        } else if let s = try? c.decode(String.self, forKey: .count), let i = Int(s) {
            self.count = i
        } else {
            self.count = 0
        }
        if let s = try? c.decode(String.self, forKey: .iconId), !s.isEmpty {
            self.iconId = s
        } else if let i = try? c.decode(Int.self, forKey: .iconId) {
            self.iconId = String(i)
        } else if let s = try? c.decode(String.self, forKey: .icon), !s.isEmpty {
            self.iconId = s
        } else if let i = try? c.decode(Int.self, forKey: .icon) {
            self.iconId = String(i)
        } else {
            self.iconId = nil
        }
        self.classifyType = (try? c.decode(String.self, forKey: .classifyType)) ?? "MATERIAL"
        self.sortId = (try? c.decode(Double.self, forKey: .sortId)) ?? 0
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(count, forKey: .count)
        try c.encodeIfPresent(iconId, forKey: .iconId)
        try c.encode(classifyType, forKey: .classifyType)
        try c.encode(sortId, forKey: .sortId)
    }
}

public struct DepotDataResponse: Codable, Sendable, Equatable {
    public let timestamp: String?
    public let source: String?
    public let itemCount: Int
    public let items: [DepotItemEntry]
    public let complete: Bool

    private enum CodingKeys: String, CodingKey {
        case timestamp, source, itemCount, items, complete
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.timestamp = try? c.decode(String.self, forKey: .timestamp)
        self.source = try? c.decode(String.self, forKey: .source)
        self.items = (try? c.decode([DepotItemEntry].self, forKey: .items)) ?? []
        self.itemCount = (try? c.decode(Int.self, forKey: .itemCount)) ?? self.items.count
        self.complete = (try? c.decode(Bool.self, forKey: .complete)) ?? true
    }
}

public struct MasteryPreflightDataDetails: Codable, Sendable, Equatable {
    public let available: Bool
    public let operatorCount: Int
    public let error: String?

    private enum CodingKeys: String, CodingKey { case available, operatorCount, error }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.available = (try? c.decode(Bool.self, forKey: .available)) ?? false
        self.operatorCount = (try? c.decode(Int.self, forKey: .operatorCount)) ?? 0
        self.error = try? c.decode(String.self, forKey: .error)
    }
}

public struct MasteryRuntimeSupport: Codable, Sendable, Equatable {
    public let supported: Bool
    public let cli: String?
    public let core: String?
    public let minimumCli: String?
    public let minimumCore: String?
    public let reason: String?

    private enum CodingKeys: String, CodingKey {
        case supported, cli, core, minimumCli, minimumCore, reason
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.supported = (try? c.decode(Bool.self, forKey: .supported)) ?? false
        self.cli = try? c.decode(String.self, forKey: .cli)
        self.core = try? c.decode(String.self, forKey: .core)
        self.minimumCli = try? c.decode(String.self, forKey: .minimumCli)
        self.minimumCore = try? c.decode(String.self, forKey: .minimumCore)
        self.reason = try? c.decode(String.self, forKey: .reason)
    }
}

public struct MasteryPreflightResponse: Codable, Sendable, Equatable {
    public let supported: Bool
    public let masteryData: MasteryPreflightDataDetails?
    public let runtime: MasteryRuntimeSupport?
    public let clientType: String?

    public var isReady: Bool {
        supported && (masteryData?.available ?? true) && (runtime?.supported ?? true)
    }

    public var blockingReason: String? {
        if let err = masteryData?.error, !err.isEmpty { return err }
        if let reason = runtime?.reason, !reason.isEmpty { return reason }
        if !supported { return "当前服务端环境不支持自动专精" }
        return nil
    }

    private enum CodingKeys: String, CodingKey {
        case supported, masteryData, runtime, clientType
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.supported = (try? c.decode(Bool.self, forKey: .supported)) ?? false
        self.masteryData = try? c.decode(MasteryPreflightDataDetails.self, forKey: .masteryData)
        self.runtime = try? c.decode(MasteryRuntimeSupport.self, forKey: .runtime)
        self.clientType = try? c.decode(String.self, forKey: .clientType)
    }
}

public struct LogCleanupResult: Codable, Sendable, Equatable {
    public let removed: Int
    public let freedBytes: Int64
    public let remainingBytes: Int64

    private enum CodingKeys: String, CodingKey { case removed, freedBytes, remainingBytes }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.removed = (try? c.decode(Int.self, forKey: .removed)) ?? 0
        self.freedBytes = (try? c.decode(Int64.self, forKey: .freedBytes)) ?? 0
        self.remainingBytes = (try? c.decode(Int64.self, forKey: .remainingBytes)) ?? 0
    }
}

// MARK: - JSONValue Convenience

extension JSONValue {
    public var stringValue: String? {
        if case .string(let s) = self { return s }
        if case .number(let n) = self { return String(Int(n)) }
        return nil
    }

    public var intValue: Int? {
        if case .number(let n) = self { return Int(n) }
        if case .string(let s) = self { return Int(s) }
        return nil
    }

    public var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }

    public var doubleValue: Double? {
        if case .number(let n) = self { return n }
        if case .string(let s) = self { return Double(s) }
        return nil
    }

    public var stringArrayValue: [String]? {
        if case .array(let arr) = self {
            return arr.compactMap(\.stringValue)
        }
        return nil
    }

    public var intArrayValue: [Int]? {
        if case .array(let arr) = self {
            return arr.compactMap(\.intValue)
        }
        return nil
    }

    /// Reads either a comma/newline-separated string or a JSON string array as a comma-joined string.
    public var commaJoinedString: String? {
        if case .string(let s) = self { return s }
        if case .array(let arr) = self {
            return arr.compactMap(\.stringValue).joined(separator: ",")
        }
        return nil
    }

    /// Reads either a boolean-flag object (`{"hot_water": true}`) or legacy string array (`["hot_water"]`) as a set of enabled keys.
    public var enabledFlagKeys: Set<String>? {
        switch self {
        case .object(let dict):
            return Set(dict.compactMap { key, value in
                value.boolValue == true ? key : nil
            })
        case .array(let arr):
            return Set(arr.compactMap(\.stringValue))
        default:
            return nil
        }
    }
}

// MARK: - Operator Module Training

public struct ModuleMissionState: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let desc: String
    public let jumpStageId: String?
    public let jumpStageCode: String?
    public let status: String

    public var isCompleted: Bool { status == "completed" }

    private enum CodingKeys: String, CodingKey {
        case id, desc, jumpStageId, jumpStageCode, status
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.desc = (try? c.decode(String.self, forKey: .desc)) ?? ""
        self.jumpStageId = try? c.decode(String.self, forKey: .jumpStageId)
        self.jumpStageCode = try? c.decode(String.self, forKey: .jumpStageCode)
        self.status = (try? c.decode(String.self, forKey: .status)) ?? "pending"
    }
}

public struct ModuleMaterialCost: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let count: Int

    private enum CodingKeys: String, CodingKey { case id, name, count }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        self.count = (try? c.decode(Double.self, forKey: .count)).map { Int($0.rounded()) } ?? 0
    }
}

public struct ModuleLevelCost: Codable, Sendable, Equatable, Identifiable {
    public let level: Int
    public let lmd: Int
    public let materials: [ModuleMaterialCost]

    public var id: Int { level }

    private enum CodingKeys: String, CodingKey { case level, lmd, materials }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.level = (try? c.decode(Int.self, forKey: .level)) ?? 1
        self.lmd = (try? c.decode(Double.self, forKey: .lmd)).map { Int($0.rounded()) } ?? 0
        self.materials = (try? c.decode([ModuleMaterialCost].self, forKey: .materials)) ?? []
    }
}

public struct OperatorModuleInfo: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let icon: String?
    public let typeIcon: String?
    public let typeName1: String?
    public let typeName2: String?
    public let typeLabel: String
    public let order: Int
    public let unlockEvolvePhase: Int
    public let unlockLevel: Int
    public let unlockFavor: Int
    public let hasUnlockMission: Bool
    public let missions: [ModuleMissionState]
    public let levels: [ModuleLevelCost]
    public let currentLevel: Int
    public let locked: Bool
    public let equipped: Bool
    public let unlockReady: Bool
    public let canUpgrade: Bool
    public let levelKnown: Bool

    public var maxLevel: Int {
        levels.map(\.level).max() ?? 3
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, icon, typeIcon, typeName1, typeName2, typeLabel, order
        case unlockEvolvePhase, unlockLevel, unlockFavor, hasUnlockMission, missions, levels
        case currentLevel, locked, equipped, unlockReady, canUpgrade, levelKnown
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        self.icon = try? c.decode(String.self, forKey: .icon)
        self.typeIcon = try? c.decode(String.self, forKey: .typeIcon)
        self.typeName1 = try? c.decode(String.self, forKey: .typeName1)
        self.typeName2 = try? c.decode(String.self, forKey: .typeName2)
        self.typeLabel = (try? c.decode(String.self, forKey: .typeLabel)) ?? "模组"
        self.order = (try? c.decode(Int.self, forKey: .order)) ?? 0
        self.unlockEvolvePhase = (try? c.decode(Int.self, forKey: .unlockEvolvePhase)) ?? 2
        self.unlockLevel = (try? c.decode(Int.self, forKey: .unlockLevel)) ?? 60
        self.unlockFavor = (try? c.decode(Int.self, forKey: .unlockFavor)) ?? 100
        self.hasUnlockMission = (try? c.decode(Bool.self, forKey: .hasUnlockMission)) ?? false
        self.missions = (try? c.decode([ModuleMissionState].self, forKey: .missions)) ?? []
        self.levels = (try? c.decode([ModuleLevelCost].self, forKey: .levels)) ?? []
        self.currentLevel = (try? c.decode(Int.self, forKey: .currentLevel)) ?? 0
        self.locked = (try? c.decode(Bool.self, forKey: .locked)) ?? (self.currentLevel == 0)
        self.equipped = (try? c.decode(Bool.self, forKey: .equipped)) ?? false
        self.unlockReady = (try? c.decode(Bool.self, forKey: .unlockReady)) ?? false
        self.canUpgrade = (try? c.decode(Bool.self, forKey: .canUpgrade)) ?? false
        self.levelKnown = (try? c.decode(Bool.self, forKey: .levelKnown)) ?? false
    }
}

public struct ModuleOperatorCandidate: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let rarity: Int
    public let profession: String
    public let professionId: String?
    public let owned: Bool
    public let currentElite: Int
    public let currentLevel: Int
    public let currentFavor: Int
    public let modules: [OperatorModuleInfo]
    public let hasModuleData: Bool
    public let unlockedCount: Int
    public let maxedCount: Int
    public let totalModules: Int
    public let canTrain: Bool
    public let disabledReason: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, rarity, profession, professionId, owned
        case currentElite, currentLevel, currentFavor, modules
        case hasModuleData, unlockedCount, maxedCount, totalModules, canTrain, disabledReason
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        self.rarity = (try? c.decode(Double.self, forKey: .rarity)).map { Int($0.rounded()) } ?? 6
        self.profession = (try? c.decode(String.self, forKey: .profession)) ?? ""
        self.professionId = try? c.decode(String.self, forKey: .professionId)
        self.owned = (try? c.decode(Bool.self, forKey: .owned)) ?? false
        self.currentElite = (try? c.decode(Double.self, forKey: .currentElite)).map { Int($0.rounded()) } ?? 0
        self.currentLevel = (try? c.decode(Double.self, forKey: .currentLevel)).map { Int($0.rounded()) } ?? 0
        self.currentFavor = (try? c.decode(Double.self, forKey: .currentFavor)).map { Int($0.rounded()) } ?? 0
        self.modules = (try? c.decode([OperatorModuleInfo].self, forKey: .modules)) ?? []
        self.hasModuleData = (try? c.decode(Bool.self, forKey: .hasModuleData)) ?? false
        self.unlockedCount = (try? c.decode(Int.self, forKey: .unlockedCount)) ?? 0
        self.maxedCount = (try? c.decode(Int.self, forKey: .maxedCount)) ?? 0
        self.totalModules = (try? c.decode(Int.self, forKey: .totalModules)) ?? self.modules.count
        self.canTrain = (try? c.decode(Bool.self, forKey: .canTrain)) ?? false
        self.disabledReason = try? c.decode(String.self, forKey: .disabledReason)
    }
}

public struct ModuleOperatorCounts: Codable, Sendable, Equatable {
    public let upgradable: Int
    public let owned: Int
    public let all: Int

    public init(upgradable: Int = 0, owned: Int = 0, all: Int = 0) {
        self.upgradable = upgradable
        self.owned = owned
        self.all = all
    }
}

public struct ModuleCatalogResponse: Codable, Sendable, Equatable {
    public let operators: [ModuleOperatorCandidate]
    public let count: Int
    public let counts: ModuleOperatorCounts
    public let hasModuleData: Bool
    public let hasSklandEquips: Bool
    public let missionProgressSupported: Bool

    private enum CodingKeys: String, CodingKey {
        case operators, count, counts, hasModuleData, hasSklandEquips, missionProgressSupported
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.operators = (try? c.decode([ModuleOperatorCandidate].self, forKey: .operators)) ?? []
        self.count = (try? c.decode(Int.self, forKey: .count)) ?? self.operators.count
        self.counts = (try? c.decode(ModuleOperatorCounts.self, forKey: .counts)) ?? ModuleOperatorCounts()
        self.hasModuleData = (try? c.decode(Bool.self, forKey: .hasModuleData)) ?? false
        self.hasSklandEquips = (try? c.decode(Bool.self, forKey: .hasSklandEquips)) ?? false
        self.missionProgressSupported = (try? c.decode(Bool.self, forKey: .missionProgressSupported)) ?? false
    }
}

public struct ModuleLMDRequirement: Codable, Sendable, Equatable {
    public let needed: Int
    public let have: Int
    public let stillNeeded: Int

    private enum CodingKeys: String, CodingKey { case needed, have, stillNeeded }

    public init(needed: Int = 0, have: Int = 0, stillNeeded: Int = 0) {
        self.needed = needed
        self.have = have
        self.stillNeeded = stillNeeded
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.needed = (try? c.decode(Double.self, forKey: .needed)).map { Int($0.rounded()) } ?? 0
        self.have = (try? c.decode(Double.self, forKey: .have)).map { Int($0.rounded()) } ?? 0
        self.stillNeeded = (try? c.decode(Double.self, forKey: .stillNeeded)).map { Int($0.rounded()) } ?? 0
    }
}

public struct ModuleQueueItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let operatorId: String
    public let moduleId: String
    public let currentLevel: Int
    public let targetLevel: Int
    public let priority: Int
    public let addedAt: String?
    public let missionCompleted: Bool
    public let missionStatus: String?
    public let missionLastError: String?
    public let missionCopilotUri: String?
    public let `operator`: TrainingOperatorMeta?
    public let module: OperatorModuleInfo
    public let materials: [TrainingMaterialNode]
    public let lmd: ModuleLMDRequirement
    public let isComplete: Bool
    public let progress: Double

    public var displayName: String { `operator`?.name ?? operatorId }
    public var rarity: Int { `operator`?.rarity ?? 6 }

    private enum CodingKeys: String, CodingKey {
        case id, operatorId, moduleId, currentLevel, targetLevel, priority, addedAt
        case missionCompleted, missionStatus, missionLastError, missionCopilotUri
        case `operator`, module, materials, lmd, isComplete, progress
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.operatorId = (try? c.decode(String.self, forKey: .operatorId)) ?? ""
        self.moduleId = (try? c.decode(String.self, forKey: .moduleId)) ?? ""
        self.currentLevel = (try? c.decode(Int.self, forKey: .currentLevel)) ?? 0
        self.targetLevel = (try? c.decode(Int.self, forKey: .targetLevel)) ?? 3
        self.priority = (try? c.decode(Int.self, forKey: .priority)) ?? 0
        self.addedAt = try? c.decode(String.self, forKey: .addedAt)
        self.missionCompleted = (try? c.decode(Bool.self, forKey: .missionCompleted)) ?? false
        self.missionStatus = try? c.decode(String.self, forKey: .missionStatus)
        self.missionLastError = try? c.decode(String.self, forKey: .missionLastError)
        self.missionCopilotUri = try? c.decode(String.self, forKey: .missionCopilotUri)
        self.`operator` = try? c.decode(TrainingOperatorMeta.self, forKey: .`operator`)
        self.module = try c.decode(OperatorModuleInfo.self, forKey: .module)
        self.materials = (try? c.decode([TrainingMaterialNode].self, forKey: .materials)) ?? []
        self.lmd = (try? c.decode(ModuleLMDRequirement.self, forKey: .lmd)) ?? ModuleLMDRequirement()
        self.isComplete = (try? c.decode(Bool.self, forKey: .isComplete)) ?? false
        self.progress = (try? c.decode(Double.self, forKey: .progress)) ?? 0
    }
}

public struct ModuleQueueResponse: Codable, Sendable, Equatable {
    public let queue: [ModuleQueueItem]
    public let settings: TrainingAutomationSettings?
    public let lastUpdated: String?
    public let plan: TrainingPlanResponse?
    public let smartStagesSynced: Bool
    public let smartStageCount: Int

    private enum CodingKeys: String, CodingKey {
        case queue, settings, lastUpdated, plan, smartStagesSynced, smartStageCount
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.queue = (try? c.decode([ModuleQueueItem].self, forKey: .queue)) ?? []
        self.settings = try? c.decode(TrainingAutomationSettings.self, forKey: .settings)
        self.lastUpdated = try? c.decode(String.self, forKey: .lastUpdated)
        self.plan = try? c.decode(TrainingPlanResponse.self, forKey: .plan)
        self.smartStagesSynced = (try? c.decode(Bool.self, forKey: .smartStagesSynced)) ?? false
        self.smartStageCount = (try? c.decode(Int.self, forKey: .smartStageCount)) ?? 0
    }
}

public struct ModuleMissionCopilotCandidate: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let uri: String
    public let title: String
    public let details: String
    public let uploader: String
    public let views: Int
    public let stageName: String
    public let operators: [String]
    public let missingOperators: [String]
    public let canRunWithBox: Bool
    public let mentionsModule: Bool

    private enum CodingKeys: String, CodingKey {
        case id, uri, title, details, uploader, views, stageName, operators, missingOperators, canRunWithBox, mentionsModule
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let s = try? c.decode(String.self, forKey: .id) {
            self.id = s
        } else if let n = try? c.decode(Int.self, forKey: .id) {
            self.id = String(n)
        } else {
            self.id = UUID().uuidString
        }
        self.uri = (try? c.decode(String.self, forKey: .uri)) ?? "prts://\(self.id)"
        self.title = (try? c.decode(String.self, forKey: .title)) ?? "无标题"
        self.details = (try? c.decode(String.self, forKey: .details)) ?? ""
        self.uploader = (try? c.decode(String.self, forKey: .uploader)) ?? ""
        self.views = (try? c.decode(Double.self, forKey: .views)).map { Int($0.rounded()) } ?? 0
        self.stageName = (try? c.decode(String.self, forKey: .stageName)) ?? ""
        self.operators = (try? c.decode([String].self, forKey: .operators)) ?? []
        self.missingOperators = (try? c.decode([String].self, forKey: .missingOperators)) ?? []
        self.canRunWithBox = (try? c.decode(Bool.self, forKey: .canRunWithBox)) ?? self.missingOperators.isEmpty
        self.mentionsModule = (try? c.decode(Bool.self, forKey: .mentionsModule)) ?? false
    }
}

public struct ModuleMissionCopilotsResponse: Codable, Sendable, Equatable {
    public let operatorId: String
    public let operatorName: String
    public let moduleId: String
    public let moduleName: String
    public let typeLabel: String
    public let stageId: String
    public let stageCode: String
    public let recommendedLoopTimes: Int
    public let missions: [ModuleMissionState]
    public let copilots: [ModuleMissionCopilotCandidate]
    public let recommended: ModuleMissionCopilotCandidate?

    private enum CodingKeys: String, CodingKey {
        case operatorId, operatorName, moduleId, moduleName, typeLabel, stageId, stageCode, recommendedLoopTimes, missions, copilots, recommended
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.operatorId = (try? c.decode(String.self, forKey: .operatorId)) ?? ""
        self.operatorName = (try? c.decode(String.self, forKey: .operatorName)) ?? ""
        self.moduleId = (try? c.decode(String.self, forKey: .moduleId)) ?? ""
        self.moduleName = (try? c.decode(String.self, forKey: .moduleName)) ?? ""
        self.typeLabel = (try? c.decode(String.self, forKey: .typeLabel)) ?? "模组"
        self.stageId = (try? c.decode(String.self, forKey: .stageId)) ?? ""
        self.stageCode = (try? c.decode(String.self, forKey: .stageCode)) ?? ""
        self.recommendedLoopTimes = max(1, (try? c.decode(Int.self, forKey: .recommendedLoopTimes)) ?? 1)
        self.missions = (try? c.decode([ModuleMissionState].self, forKey: .missions)) ?? []
        self.copilots = (try? c.decode([ModuleMissionCopilotCandidate].self, forKey: .copilots)) ?? []
        self.recommended = try? c.decode(ModuleMissionCopilotCandidate.self, forKey: .recommended)
    }
}
