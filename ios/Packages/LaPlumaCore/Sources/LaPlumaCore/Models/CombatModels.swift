import Foundation

// MARK: - Combat Modes & Persistent User Config (Web combat-tasks schema)

public enum CombatFormationMode: String, CaseIterable, Identifiable, Codable, Sendable {
    case auto
    case on
    case off

    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .auto: return "自动决定"
        case .on: return "自动编队"
        case .off: return "保留当前"
        }
    }
}

public enum CombatRaidMode: String, CaseIterable, Identifiable, Codable, Sendable {
    case normal
    case raid
    case both

    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .normal: return "普通"
        case .raid: return "突袭"
        case .both: return "普通+突袭"
        }
    }
    public var fullLabel: String {
        switch self {
        case .normal: return "普通模式"
        case .raid: return "突袭模式"
        case .both: return "普通+突袭"
        }
    }

    public static func normalize(_ raw: String?) -> CombatRaidMode {
        switch raw?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "1", "raid": return .raid
        case "2", "both": return .both
        default: return .normal
        }
    }
}

public enum CopilotSetExecutionMode: String, CaseIterable, Identifiable, Codable, Sendable {
    case cli
    case manual

    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .cli: return "连续执行"
        case .manual: return "手动逐关"
        }
    }

    public static func normalize(_ raw: String?) -> CopilotSetExecutionMode {
        switch raw?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "manual": return .manual
        default: return .cli
        }
    }
}

public enum CombatSupportUsage: String, CaseIterable, Identifiable, Codable, Sendable {
    case none = "0"
    case whenMissingOne = "1"
    case specific = "2"
    case random = "3"

    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .none: return "不使用助战"
        case .whenMissingOne: return "缺一个时使用"
        case .specific: return "使用指定助战"
        case .random: return "使用随机助战"
        }
    }
}

public struct CombatCopilotAdvancedParams: Codable, Sendable, Equatable {
    public var ignoreRequirements: Bool
    public var loopTimes: String
    public var raid: String
    public var formationIndex: String
    public var addTrust: Bool
    public var useSanityPotion: Bool
    public var supportUsage: String
    public var supportName: String
    public var allowOneMissingOperator: Bool
    public var userAdditional: String

    public init(
        ignoreRequirements: Bool = true,
        loopTimes: String = "1",
        raid: String = "normal",
        formationIndex: String = "",
        addTrust: Bool = false,
        useSanityPotion: Bool = false,
        supportUsage: String = "0",
        supportName: String = "",
        allowOneMissingOperator: Bool = true,
        userAdditional: String = ""
    ) {
        self.ignoreRequirements = ignoreRequirements
        self.loopTimes = loopTimes
        self.raid = raid
        self.formationIndex = formationIndex
        self.addTrust = addTrust
        self.useSanityPotion = useSanityPotion
        self.supportUsage = supportUsage
        self.supportName = supportName
        self.allowOneMissingOperator = allowOneMissingOperator
        self.userAdditional = userAdditional
    }

    public var loopTimesInt: Int {
        get { max(1, Int(loopTimes.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 1) }
        set { loopTimes = String(max(1, newValue)) }
    }

    public var raidMode: CombatRaidMode {
        get { CombatRaidMode.normalize(raid) }
        set { raid = newValue.rawValue }
    }

    public var supportUsageEnum: CombatSupportUsage {
        get { CombatSupportUsage(rawValue: supportUsage) ?? .none }
        set { supportUsage = newValue.rawValue }
    }

    private enum CodingKeys: String, CodingKey {
        case ignoreRequirements, loopTimes, raid, formationIndex, addTrust
        case useSanityPotion, supportUsage, supportName, allowOneMissingOperator, userAdditional
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ignoreRequirements = (try? c.decode(Bool.self, forKey: .ignoreRequirements)) ?? true
        if let s = try? c.decode(String.self, forKey: .loopTimes) {
            self.loopTimes = s.isEmpty ? "1" : s
        } else if let n = try? c.decode(Int.self, forKey: .loopTimes) {
            self.loopTimes = String(max(1, n))
        } else {
            self.loopTimes = "1"
        }
        if let s = try? c.decode(String.self, forKey: .raid) {
            self.raid = CombatRaidMode.normalize(s).rawValue
        } else if let n = try? c.decode(Int.self, forKey: .raid) {
            self.raid = CombatRaidMode.normalize(String(n)).rawValue
        } else {
            self.raid = "normal"
        }
        if let s = try? c.decode(String.self, forKey: .formationIndex) {
            self.formationIndex = s
        } else if let n = try? c.decode(Int.self, forKey: .formationIndex) {
            self.formationIndex = String(n)
        } else {
            self.formationIndex = ""
        }
        self.addTrust = (try? c.decode(Bool.self, forKey: .addTrust)) ?? false
        self.useSanityPotion = (try? c.decode(Bool.self, forKey: .useSanityPotion)) ?? false
        if let s = try? c.decode(String.self, forKey: .supportUsage) {
            self.supportUsage = s.isEmpty ? "0" : s
        } else if let n = try? c.decode(Int.self, forKey: .supportUsage) {
            self.supportUsage = String(n)
        } else {
            self.supportUsage = "0"
        }
        self.supportName = (try? c.decode(String.self, forKey: .supportName)) ?? ""
        self.allowOneMissingOperator = (try? c.decode(Bool.self, forKey: .allowOneMissingOperator)) ?? true
        self.userAdditional = (try? c.decode(String.self, forKey: .userAdditional)) ?? ""
    }
}

public struct CombatSSSAdvancedParams: Codable, Sendable, Equatable {
    public var loopTimes: String

    public init(loopTimes: String = "1") {
        self.loopTimes = loopTimes
    }

    public var loopTimesInt: Int {
        get { max(1, Int(loopTimes.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 1) }
        set { loopTimes = String(max(1, newValue)) }
    }

    private enum CodingKeys: String, CodingKey { case loopTimes }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let s = try? c.decode(String.self, forKey: .loopTimes) {
            self.loopTimes = s.isEmpty ? "1" : s
        } else if let n = try? c.decode(Int.self, forKey: .loopTimes) {
            self.loopTimes = String(max(1, n))
        } else {
            self.loopTimes = "1"
        }
    }
}

public struct CombatAdvancedParamsPayload: Codable, Sendable, Equatable {
    public var copilot: CombatCopilotAdvancedParams
    public var ssscopilot: CombatSSSAdvancedParams

    public init(
        copilot: CombatCopilotAdvancedParams = CombatCopilotAdvancedParams(),
        ssscopilot: CombatSSSAdvancedParams = CombatSSSAdvancedParams()
    ) {
        self.copilot = copilot
        self.ssscopilot = ssscopilot
    }

    private enum CodingKeys: String, CodingKey { case copilot, ssscopilot }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.copilot = (try? c.decode(CombatCopilotAdvancedParams.self, forKey: .copilot)) ?? CombatCopilotAdvancedParams()
        self.ssscopilot = (try? c.decode(CombatSSSAdvancedParams.self, forKey: .ssscopilot)) ?? CombatSSSAdvancedParams()
    }
}

public struct CombatUserConfig: Codable, Sendable, Equatable {
    public var taskInputs: [String: String]
    public var advancedParams: CombatAdvancedParamsPayload
    public var autoFormation: [String: String]
    public var copilotSetExecutionMode: String
    public var copilotSetSelections: [String: [Int]]

    public init(
        taskInputs: [String: String] = [:],
        advancedParams: CombatAdvancedParamsPayload = CombatAdvancedParamsPayload(),
        autoFormation: [String: String] = ["copilot": "auto"],
        copilotSetExecutionMode: String = "cli",
        copilotSetSelections: [String: [Int]] = [:]
    ) {
        self.taskInputs = taskInputs
        self.advancedParams = advancedParams
        self.autoFormation = autoFormation
        self.copilotSetExecutionMode = copilotSetExecutionMode
        self.copilotSetSelections = copilotSetSelections
    }

    public var copilotFormationMode: CombatFormationMode {
        get { CombatFormationMode(rawValue: autoFormation["copilot"] ?? "auto") ?? .auto }
        set { autoFormation["copilot"] = newValue.rawValue }
    }

    public var setExecutionMode: CopilotSetExecutionMode {
        get { CopilotSetExecutionMode.normalize(copilotSetExecutionMode) }
        set { copilotSetExecutionMode = newValue.rawValue }
    }

    private enum CodingKeys: String, CodingKey {
        case taskInputs, advancedParams, autoFormation, copilotSetExecutionMode, copilotSetSelections
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.taskInputs = (try? c.decode([String: String].self, forKey: .taskInputs)) ?? [:]
        self.advancedParams = (try? c.decode(CombatAdvancedParamsPayload.self, forKey: .advancedParams)) ?? CombatAdvancedParamsPayload()
        if let rawForm = try? c.decode([String: JSONValue].self, forKey: .autoFormation) {
            var normalized: [String: String] = [:]
            for (k, v) in rawForm {
                switch v {
                case .bool(true): normalized[k] = "on"
                case .bool(false): normalized[k] = "off"
                case .string(let s) where ["on", "off", "auto"].contains(s): normalized[k] = s
                default: normalized[k] = "auto"
                }
            }
            self.autoFormation = normalized.isEmpty ? ["copilot": "auto"] : normalized
        } else {
            self.autoFormation = ["copilot": "auto"]
        }
        let rawMode = try? c.decode(String.self, forKey: .copilotSetExecutionMode)
        self.copilotSetExecutionMode = CopilotSetExecutionMode.normalize(rawMode).rawValue
        self.copilotSetSelections = (try? c.decode([String: [Int]].self, forKey: .copilotSetSelections)) ?? [:]
    }

    /// Builds exact CLI args matching Web's `appendCommandOptions` in `CombatTasks.tsx`.
    public func buildSingleCopilotArgs(uris: [String]) -> [String] {
        var args = uris
        if copilotFormationMode == .on {
            args.append("--formation")
        }
        let adv = advancedParams.copilot
        if adv.raidMode != .normal {
            args.append(contentsOf: ["--raid", adv.raidMode.rawValue])
        }
        if adv.ignoreRequirements {
            args.append("--ignore-requirements")
        }
        let loops = adv.loopTimes.trimmingCharacters(in: .whitespacesAndNewlines)
        if !loops.isEmpty && loops != "0" {
            args.append(contentsOf: ["--loop-times", loops])
        }
        let formIdx = adv.formationIndex.trimmingCharacters(in: .whitespacesAndNewlines)
        if !formIdx.isEmpty {
            args.append(contentsOf: ["--formation-index", formIdx])
        }
        if adv.addTrust {
            args.append("--add-trust")
        }
        if adv.useSanityPotion {
            args.append("--use-sanity-potion")
        }
        let supUsage = adv.supportUsage.trimmingCharacters(in: .whitespacesAndNewlines)
        if !supUsage.isEmpty && supUsage != "0" {
            args.append(contentsOf: ["--support-unit-usage", supUsage])
        }
        let supName = adv.supportName.trimmingCharacters(in: .whitespacesAndNewlines)
        if !supName.isEmpty {
            args.append(contentsOf: ["--support-unit-name", supName])
        }
        return args
    }

    /// Builds exact CLI args for `ssscopilot` matching Web (`--loop-times`).
    public func buildSSSArgs(uri: String) -> [String] {
        var args = [uri]
        let loops = advancedParams.ssscopilot.loopTimes.trimmingCharacters(in: .whitespacesAndNewlines)
        if !loops.isEmpty && loops != "0" {
            args.append(contentsOf: ["--loop-times", loops])
        }
        return args
    }

    /// Builds options object for `/copilot-sets/{id}/execute`, `/manual/start`, and `/activity/run`.
    public func buildExecutionOptions(
        forceSanityPotion: Bool = false,
        nativeDelegation: Bool? = nil
    ) -> CopilotExecutionOptions {
        let adv = advancedParams.copilot
        return CopilotExecutionOptions(
            ignoreRequirements: adv.ignoreRequirements,
            loopTimes: adv.loopTimes,
            useSanityPotion: forceSanityPotion ? true : adv.useSanityPotion,
            addTrust: adv.addTrust,
            formationIndex: adv.formationIndex.isEmpty ? nil : adv.formationIndex,
            supportUsage: adv.supportUsage,
            supportName: adv.supportName.isEmpty ? nil : adv.supportName,
            allowOneMissingOperator: adv.allowOneMissingOperator,
            userAdditional: adv.userAdditional.isEmpty ? nil : adv.userAdditional,
            formationMode: copilotFormationMode.rawValue,
            nativeDelegation: nativeDelegation
        )
    }
}

public struct CopilotExecutionOptions: Encodable, Sendable, Equatable {
    public let ignoreRequirements: Bool
    public let loopTimes: String
    public let useSanityPotion: Bool
    public let addTrust: Bool
    public let formationIndex: String?
    public let supportUsage: String
    public let supportName: String?
    public let allowOneMissingOperator: Bool
    public let userAdditional: String?
    public let formationMode: String
    public let nativeDelegation: Bool?

    public init(
        ignoreRequirements: Bool = true,
        loopTimes: String = "1",
        useSanityPotion: Bool = false,
        addTrust: Bool = false,
        formationIndex: String? = nil,
        supportUsage: String = "0",
        supportName: String? = nil,
        allowOneMissingOperator: Bool = true,
        userAdditional: String? = nil,
        formationMode: String = "auto",
        nativeDelegation: Bool? = nil
    ) {
        self.ignoreRequirements = ignoreRequirements
        self.loopTimes = loopTimes
        self.useSanityPotion = useSanityPotion
        self.addTrust = addTrust
        self.formationIndex = formationIndex
        self.supportUsage = supportUsage
        self.supportName = supportName
        self.allowOneMissingOperator = allowOneMissingOperator
        self.userAdditional = userAdditional
        self.formationMode = formationMode
        self.nativeDelegation = nativeDelegation
    }
}

// MARK: - Copilot URI Parsing & Normalization (Parity with Web CombatTasks.tsx)

public struct CopilotParsedURI: Sendable, Equatable {
    public let id: String
    public let isSet: Bool

    public var formatted: String { isSet ? "prts://s\(id)" : "prts://\(id)" }

    public init(id: String, isSet: Bool) {
        self.id = id
        self.isSet = isSet
    }
}

public enum CopilotInputHelper {
    public static func parseURI(_ raw: String) -> CopilotParsedURI? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = s.lowercased()
        let prefix: String
        if lower.hasPrefix("prts://") {
            prefix = String(s.dropFirst(7))
        } else if lower.hasPrefix("maa://") {
            prefix = String(s.dropFirst(6))
        } else {
            return nil
        }
        guard !prefix.isEmpty else { return nil }
        if (prefix.first == "s" || prefix.first == "S") {
            let digits = String(prefix.dropFirst())
            if !digits.isEmpty && digits.allSatisfy(\.isNumber) {
                return CopilotParsedURI(id: digits, isSet: true)
            }
        }
        if (prefix.last == "s" || prefix.last == "S") {
            let digits = String(prefix.dropLast())
            if !digits.isEmpty && digits.allSatisfy(\.isNumber) {
                return CopilotParsedURI(id: digits, isSet: true)
            }
        }
        if prefix.allSatisfy(\.isNumber) {
            return CopilotParsedURI(id: prefix, isSet: false)
        }
        return nil
    }

    public static func normalizeSingleToken(_ token: String) -> String {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        if let parsed = parseURI(trimmed) {
            return parsed.formatted
        }
        if trimmed.lowercased().hasPrefix("http://") || trimmed.lowercased().hasPrefix("https://"),
           let url = URL(string: trimmed)
        {
            let combined = "\(url.path) \(url.query ?? "")"
            let regex = try? NSRegularExpression(pattern: #"(\d+)(s?)(?!.*\d)"#, options: [.caseInsensitive])
            let range = NSRange(combined.startIndex..<combined.endIndex, in: combined)
            if let match = regex?.firstMatch(in: combined, range: range),
               let idRange = Range(match.range(at: 1), in: combined)
            {
                let id = String(combined[idRange])
                let suffixIsSet = Range(match.range(at: 2), in: combined).map { combined[$0].lowercased() == "s" } ?? false
                let pathIsSet = combined.localizedCaseInsensitiveContains("set")
                    || combined.localizedCaseInsensitiveContains("collection")
                    || combined.contains("合集")
                    || combined.contains("作业集")
                return CopilotParsedURI(id: id, isSet: suffixIsSet || pathIsSet).formatted
            }
        }
        return trimmed
    }

    public static func splitInputToArgs(_ input: String) -> [String] {
        let lines = input.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        var args: [String] = []
        for line in lines {
            let norm = normalizeSingleToken(line)
            if norm != line || line.hasPrefix("/") || line.hasPrefix("~/") {
                args.append(norm)
            } else {
                let parts = line.split(whereSeparator: \.isWhitespace).map {
                    normalizeSingleToken(String($0).trimmingCharacters(in: CharacterSet(charactersIn: "\"'")))
                }
                args.append(contentsOf: parts.filter { !$0.isEmpty })
            }
        }
        return args
    }

    public static func isLinkOrPathInput(_ input: String) -> Bool {
        guard let first = splitInputToArgs(input).first else { return false }
        if parseURI(first) != nil { return true }
        let lower = first.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") { return true }
        if first.hasPrefix("/") || first.hasPrefix("~/") { return true }
        return false
    }

    public static func isAutoNavigableStage(_ stage: String?) -> Bool {
        guard let s = stage?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return false }
        return s.range(of: #"^[A-Z0-9]+-\d+$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// Infers default raid mode from copilot / set name and stage names:
    /// EX stages/sets default to `.both` (普通+突袭), non-EX default to `.normal` (普通).
    public static func defaultRaidMode(name: String?, stages: [String?] = []) -> CombatRaidMode {
        let candidates = ([name] + stages).compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
        let exPattern = #"(?i)(^|[^a-z])ex([^a-z]|$)"#
        let hasEX = candidates.contains { text in
            text.range(of: exPattern, options: .regularExpression) != nil
        }
        return hasEX ? .both : .normal
    }
}

// MARK: - Copilot Preview, Set Plan, Activity Preflight & Manual Set Results

public struct SingleCopilotDetail: Sendable, Equatable {
    public let id: String
    public let uri: String
    public let title: String
    public let stage: String?
    public let operators: [String]
    public let difficulty: Int?
    public let difficultyMode: String?
    public let details: String?

    public var difficultyLabel: String {
        switch difficultyMode {
        case "raid": return "突袭"
        case "both": return "普通/突袭"
        case "normal": return "普通"
        default:
            if difficulty == 2 { return "突袭" }
            if difficulty == 3 { return "普通/突袭" }
            return "普通"
        }
    }

    public init(
        id: String,
        uri: String,
        title: String,
        stage: String? = nil,
        operators: [String] = [],
        difficulty: Int? = nil,
        difficultyMode: String? = nil,
        details: String? = nil
    ) {
        self.id = id
        self.uri = uri
        self.title = title
        self.stage = stage
        self.operators = operators
        self.difficulty = difficulty
        self.difficultyMode = difficultyMode
        self.details = details
    }
}

public struct CopilotSetPlanItem: Sendable, Equatable, Identifiable {
    public let index: Int
    public let copilotId: Int
    public let uri: String
    public let name: String
    public let stage: String?
    public let stageId: String?
    public let presetFormation: Bool
    public let supportsRaid: Bool
    public let difficulty: Int?
    public let difficultyMode: String?
    public let operators: [String]
    public var completedModes: [String]

    public var id: String { "\(copilotId)-\(index)" }

    public var difficultyShortLabel: String? {
        guard !presetFormation else { return nil }
        switch difficultyMode {
        case "raid": return "突袭"
        case "both": return "普/突"
        case "normal": return "普通"
        default:
            if difficulty == 2 { return "突袭" }
            if difficulty == 3 { return "普/突" }
            return nil
        }
    }

    public var completedSummary: String? {
        let hasNormal = completedModes.contains("normal")
        let hasRaid = completedModes.contains("raid")
        if hasNormal && hasRaid { return "普/突完成" }
        if hasRaid { return "突袭完成" }
        if hasNormal { return "普通完成" }
        return nil
    }

    public func isCompleted(for raid: CombatRaidMode) -> Bool {
        if presetFormation { return completedModes.contains("normal") }
        switch raid {
        case .normal: return completedModes.contains("normal")
        case .raid: return completedModes.contains("raid")
        case .both: return completedModes.contains("normal") && completedModes.contains("raid")
        }
    }

    public init(
        index: Int,
        copilotId: Int,
        uri: String,
        name: String,
        stage: String? = nil,
        stageId: String? = nil,
        presetFormation: Bool = false,
        supportsRaid: Bool = true,
        difficulty: Int? = nil,
        difficultyMode: String? = nil,
        operators: [String] = [],
        completedModes: [String] = []
    ) {
        self.index = index
        self.copilotId = copilotId
        self.uri = uri
        self.name = name
        self.stage = stage
        self.stageId = stageId
        self.presetFormation = presetFormation
        self.supportsRaid = supportsRaid
        self.difficulty = difficulty
        self.difficultyMode = difficultyMode
        self.operators = operators
        self.completedModes = completedModes
    }
}

public struct CopilotSetPlan: Sendable, Equatable {
    public let setId: String
    public let name: String
    public var items: [CopilotSetPlanItem]

    public init(setId: String, name: String, items: [CopilotSetPlanItem]) {
        self.setId = setId
        self.name = name
        self.items = items
    }
}

public struct ActivityPreflightInfo: Sendable, Equatable {
    public let state: String
    public let reason: String?
    public let code: String?
    public let name: String?
    public let stages: [String]
    public let specialStages: Bool

    public var isReady: Bool { state == "ready" }

    public init(
        state: String = "blocked",
        reason: String? = nil,
        code: String? = nil,
        name: String? = nil,
        stages: [String] = [],
        specialStages: Bool = false
    ) {
        self.state = state
        self.reason = reason
        self.code = code
        self.name = name
        self.stages = stages
        self.specialStages = specialStages
    }

    public func canAutoNavigate(items: [CopilotSetPlanItem], selectedIndexes: [Int]) -> (matched: Bool, autoNavigable: Bool) {
        guard !selectedIndexes.isEmpty, !stages.isEmpty else { return (false, false) }
        let stageSet = Set(stages.map { $0.uppercased() })
        let prefix = code.map { "\($0.uppercased())-" } ?? ""
        var matched = true
        var autoNav = true
        for idx in selectedIndexes {
            guard idx >= 0, idx < items.count,
                  let st = items[idx].stage?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !st.isEmpty
            else {
                matched = false
                autoNav = false
                continue
            }
            let up = st.uppercased()
            if !stageSet.contains(up) && !( !prefix.isEmpty && up.hasPrefix(prefix) ) {
                matched = false
            }
            if !CopilotInputHelper.isAutoNavigableStage(st) && !specialStages {
                autoNav = false
            }
        }
        return (matched, matched && isReady && autoNav)
    }
}

public struct ManualCopilotSetResult: Codable, Sendable, Equatable {
    public let runId: String
    public let state: String?
    public let setId: String?
    public let name: String?
    public let waitingForNext: Bool
    public let finished: Bool
    public let stopped: Bool
    public let nextItemIndex: Int?
    public let selectedItemIndexes: [Int]
    public let taskResults: [AgentRunTaskResult]
    public let message: String?

    private enum CodingKeys: String, CodingKey {
        case runId, state, setId, name, waitingForNext, finished, stopped
        case nextItemIndex, selectedItemIndexes, taskResults, message
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.runId = (try? c.decode(String.self, forKey: .runId)) ?? ""
        self.state = try? c.decode(String.self, forKey: .state)
        if let s = try? c.decode(String.self, forKey: .setId) {
            self.setId = s
        } else if let n = try? c.decode(Int.self, forKey: .setId) {
            self.setId = String(n)
        } else {
            self.setId = nil
        }
        self.name = try? c.decode(String.self, forKey: .name)
        self.waitingForNext = (try? c.decode(Bool.self, forKey: .waitingForNext)) ?? false
        self.finished = (try? c.decode(Bool.self, forKey: .finished)) ?? false
        self.stopped = (try? c.decode(Bool.self, forKey: .stopped)) ?? false
        self.nextItemIndex = try? c.decode(Int.self, forKey: .nextItemIndex)
        self.selectedItemIndexes = (try? c.decode([Int].self, forKey: .selectedItemIndexes)) ?? []
        self.taskResults = (try? c.decode([AgentRunTaskResult].self, forKey: .taskResults)) ?? []
        self.message = try? c.decode(String.self, forKey: .message)
    }
}

public struct CopilotSetExecutionResult: Decodable, Sendable, Equatable {
    public let pendingIndexes: [Int]
    public let skippedCount: Int
    public let substitutionsCount: Int

    public init(pendingIndexes: [Int] = [], skippedCount: Int = 0, substitutionsCount: Int = 0) {
        self.pendingIndexes = pendingIndexes
        self.skippedCount = skippedCount
        self.substitutionsCount = substitutionsCount
    }

    private struct PendingRef: Decodable { let itemIndex: Int? }
    private enum CodingKeys: String, CodingKey { case pending, skipped, substitutions }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let pending = (try? c.decode([PendingRef].self, forKey: .pending)) ?? []
        self.pendingIndexes = pending.compactMap(\.itemIndex)
        let skipped = (try? c.decode([JSONValue].self, forKey: .skipped)) ?? []
        self.skippedCount = skipped.count
        let subs = (try? c.decode([JSONValue].self, forKey: .substitutions)) ?? []
        self.substitutionsCount = subs.count
    }
}
