import Foundation

// MARK: - Auth

public struct AuthUser: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let username: String
    public let displayName: String
    public let role: String
    public let disabled: Bool?
    public let createdAt: String?
    public let lastLoginAt: String?

    public var isAdmin: Bool { role == "admin" }

    public init(
        id: String,
        username: String,
        displayName: String,
        role: String = "admin",
        disabled: Bool? = nil,
        createdAt: String? = nil,
        lastLoginAt: String? = nil
    ) {
        self.id = id
        self.username = username
        self.displayName = displayName
        self.role = role
        self.disabled = disabled
        self.createdAt = createdAt
        self.lastLoginAt = lastLoginAt
    }
}

public struct AuthStatus: Codable, Sendable, Equatable {
    public let initialized: Bool
    public let authenticated: Bool
    public let user: AuthUser?
    public let username: String?
    public let currentSessionId: String?
    public let csrfToken: String?

    public init(
        initialized: Bool,
        authenticated: Bool,
        user: AuthUser? = nil,
        username: String? = nil,
        currentSessionId: String? = nil,
        csrfToken: String? = nil
    ) {
        self.initialized = initialized
        self.authenticated = authenticated
        self.user = user
        self.username = username
        self.currentSessionId = currentSessionId
        self.csrfToken = csrfToken
    }
}

// MARK: - Skland

public struct SklandSanity: Codable, Sendable, Equatable {
    public let current: Double
    public let max: Double
    public let reportAt: String?
    public let completeRecoveryTime: Double?

    public init(current: Double, max: Double, reportAt: String? = nil, completeRecoveryTime: Double? = nil) {
        self.current = current
        self.max = max
        self.reportAt = reportAt
        self.completeRecoveryTime = completeRecoveryTime
    }
}

public struct SklandProfile: Codable, Sendable, Equatable {
    public let level: Int?
    public let avatarType: String?
    public let avatarId: String?
    public let secretaryCharId: String?
    public let mainStageProgress: String?

    public init(
        level: Int? = nil,
        avatarType: String? = nil,
        avatarId: String? = nil,
        secretaryCharId: String? = nil,
        mainStageProgress: String? = nil
    ) {
        self.level = level
        self.avatarType = avatarType
        self.avatarId = avatarId
        self.secretaryCharId = secretaryCharId
        self.mainStageProgress = mainStageProgress
    }

    public var resolvedAvatarCharID: String? {
        let raw: String?
        if let sec = secretaryCharId, sec.hasPrefix("char_") {
            raw = sec
        } else if let av = avatarId, av.hasPrefix("char_") {
            raw = av
        } else if avatarType == "ASSISTANT", let av = avatarId, !av.isEmpty {
            raw = av
        } else {
            raw = nil
        }
        guard let raw else { return nil }
        let clean = LaPlumaClient.normalizedAvatarID(raw)
        return clean.isEmpty ? nil : clean
    }

    public var cleanMainStageProgress: String? {
        guard let raw = mainStageProgress, !raw.isEmpty else { return nil }
        if raw.lowercased().hasPrefix("main_") {
            return String(raw.dropFirst(5))
        }
        return raw
    }
}

public struct SklandRoutine: Codable, Sendable, Equatable {
    public let dailyCurrent: Int
    public let dailyTotal: Int
    public let weeklyCurrent: Int
    public let weeklyTotal: Int
}

public struct SklandCampaign: Codable, Sendable, Equatable {
    public let current: Int
    public let total: Int
}

public struct SklandBuildingSummary: Codable, Sendable, Equatable {
    public let laborCurrent: Int
    public let laborMax: Int
    public let tiredCount: Int?
    public let recruitReady: Int?
}

public struct SklandBindingAccount: Codable, Sendable, Equatable, Identifiable {
    public var id: String { uid }
    public let uid: String
    public let channelName: String?
    public let nickname: String?
    public let isOfficial: Bool?
    public let isDefault: Bool?

    public init(
        uid: String,
        channelName: String? = nil,
        nickname: String? = nil,
        isOfficial: Bool? = nil,
        isDefault: Bool? = nil
    ) {
        self.uid = uid
        self.channelName = channelName
        self.nickname = nickname
        self.isOfficial = isOfficial
        self.isDefault = isDefault
    }
}

public struct SklandAccountSummary: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let uid: String?
    public let channel: String?
    public let nickname: String?
    public let avatarType: String?
    public let avatarId: String?
    public let secretaryCharId: String?
    public let level: Int?
    public let lastSyncedAt: String?
    public let bindings: [SklandBindingAccount]?
    public let active: Bool?

    public var resolvedDisplayName: String {
        if let nickname, !nickname.isEmpty { return nickname }
        if let uid, !uid.isEmpty { return "UID \(uid)" }
        return id
    }

    public init(
        id: String,
        uid: String? = nil,
        channel: String? = nil,
        nickname: String? = nil,
        avatarType: String? = nil,
        avatarId: String? = nil,
        secretaryCharId: String? = nil,
        level: Int? = nil,
        lastSyncedAt: String? = nil,
        bindings: [SklandBindingAccount]? = nil,
        active: Bool? = nil
    ) {
        self.id = id
        self.uid = uid
        self.channel = channel
        self.nickname = nickname
        self.avatarType = avatarType
        self.avatarId = avatarId
        self.secretaryCharId = secretaryCharId
        self.level = level
        self.lastSyncedAt = lastSyncedAt
        self.bindings = bindings
        self.active = active
    }
}

public struct SklandStatus: Codable, Sendable, Equatable {
    public let configured: Bool
    public let activeAccountId: String?
    public let accounts: [SklandAccountSummary]?
    public let uid: String?
    public let channel: String?
    public let nickname: String?
    public let bindings: [SklandBindingAccount]?
    public let lastSyncedAt: String?
    public let profile: SklandProfile?
    public let routine: SklandRoutine?
    public let campaign: SklandCampaign?
    public let building: SklandBuildingSummary?
    public let sanity: SklandSanity?

    public init(
        configured: Bool = false,
        activeAccountId: String? = nil,
        accounts: [SklandAccountSummary]? = nil,
        uid: String? = nil,
        channel: String? = nil,
        nickname: String? = nil,
        bindings: [SklandBindingAccount]? = nil,
        lastSyncedAt: String? = nil,
        profile: SklandProfile? = nil,
        routine: SklandRoutine? = nil,
        campaign: SklandCampaign? = nil,
        building: SklandBuildingSummary? = nil,
        sanity: SklandSanity? = nil
    ) {
        self.configured = configured
        self.activeAccountId = activeAccountId
        self.accounts = accounts
        self.uid = uid
        self.channel = channel
        self.nickname = nickname
        self.bindings = bindings
        self.lastSyncedAt = lastSyncedAt
        self.profile = profile
        self.routine = routine
        self.campaign = campaign
        self.building = building
        self.sanity = sanity
    }
}

// MARK: - Activity

public struct ActivityCompletion: Codable, Sendable, Equatable {
    public let known: Bool?
    public let complete: Bool?
    public let completedStages: [String]?
    public let totalStages: Int?
}

public struct ActivityData: Codable, Sendable, Equatable {
    public let code: String?
    public let name: String?
    public let available: Bool?
    public let isActive: Bool?
    public let status: String?
    public let startTime: Double?
    public let endTime: Double?
    public let completion: ActivityCompletion?

    public var isAvailable: Bool {
        isActive == true || available == true || !(code ?? "").isEmpty || !(name ?? "").isEmpty
    }

    public init(
        code: String? = nil,
        name: String? = nil,
        available: Bool? = false,
        isActive: Bool? = nil,
        status: String? = "none",
        startTime: Double? = nil,
        endTime: Double? = nil,
        completion: ActivityCompletion? = nil
    ) {
        self.code = code
        self.name = name
        self.available = available
        self.isActive = isActive
        self.status = status
        self.startTime = startTime
        self.endTime = endTime
        self.completion = completion
    }
}

// MARK: - Runs & Execution

public struct ScheduleExecutionStatus: Codable, Sendable, Equatable {
    public let isRunning: Bool
    public let scheduleId: String?
    public let currentStep: Int?
    public let totalSteps: Int?
    public let currentTask: String?
    public let message: String?
    public let lastTask: String?
    public let lastTaskName: String?
    public let lastMessage: String?
    public let lastResult: JSONValue?
    public let liveResult: JSONValue?
    public let result: JSONValue?
    public let completedAt: String?

    public var resolvedLastTaskName: String? {
        if let n = lastTaskName, !n.isEmpty { return n }
        if let n = lastTask, !n.isEmpty { return n }
        return nil
    }

    /// Structured result payload matching Web's `(isRunning && liveResult) || lastResult || result || lastMessage`.
    public var effectiveResult: JSONValue? {
        if isRunning, let liveResult, liveResult != .null {
            return liveResult
        }
        if let lastResult, lastResult != .null {
            return lastResult
        }
        if let result, result != .null {
            return result
        }
        if let lastMessage, !lastMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return .string(lastMessage)
        }
        return nil
    }

    public var resolvedLastSummaryText: String? {
        if let m = lastMessage, !m.isEmpty { return m }
        if let lr = lastResult ?? result {
            switch lr {
            case .string(let s) where !s.isEmpty:
                return s
            case .object(let dict):
                let ok = dict["successCount"]?.intValue
                let fail = dict["failedCount"]?.intValue
                let skip = dict["skippedCount"]?.intValue
                if ok != nil || fail != nil {
                    var parts: [String] = []
                    if let ok { parts.append("成功 \(ok)") }
                    if let fail, fail > 0 { parts.append("失败 \(fail)") }
                    if let skip, skip > 0 { parts.append("跳过 \(skip)") }
                    if !parts.isEmpty { return parts.joined(separator: " · ") }
                }
                if let msg = dict["message"]?.stringValue, !msg.isEmpty { return msg }
            default:
                break
            }
        }
        return nil
    }

    public init(
        isRunning: Bool = false,
        scheduleId: String? = nil,
        currentStep: Int? = nil,
        totalSteps: Int? = nil,
        currentTask: String? = nil,
        message: String? = nil,
        lastTask: String? = nil,
        lastTaskName: String? = nil,
        lastMessage: String? = nil,
        lastResult: JSONValue? = nil,
        liveResult: JSONValue? = nil,
        result: JSONValue? = nil,
        completedAt: String? = nil
    ) {
        self.isRunning = isRunning
        self.scheduleId = scheduleId
        self.currentStep = currentStep
        self.totalSteps = totalSteps
        self.currentTask = currentTask
        self.message = message
        self.lastTask = lastTask
        self.lastTaskName = lastTaskName
        self.lastMessage = lastMessage
        self.lastResult = lastResult
        self.liveResult = liveResult
        self.result = result
        self.completedAt = completedAt
    }

    private enum CodingKeys: String, CodingKey {
        case isRunning, running, executing, scheduleId, currentStep, totalSteps, currentTask, taskName, message, status
        case lastTask, lastTaskName, completedTask, lastMessage, lastResult, liveResult, result, completedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let r1 = try? c.decode(Bool.self, forKey: .isRunning)
        let r2 = try? c.decode(Bool.self, forKey: .running)
        let r3 = try? c.decode(Bool.self, forKey: .executing)
        self.isRunning = r1 ?? r2 ?? r3 ?? false
        self.scheduleId = try? c.decode(String.self, forKey: .scheduleId)
        self.currentStep = try? c.decode(Int.self, forKey: .currentStep)
        self.totalSteps = try? c.decode(Int.self, forKey: .totalSteps)
        let taskName = try? c.decode(String.self, forKey: .taskName)
        let curTask = try? c.decode(String.self, forKey: .currentTask)
        self.currentTask = [taskName, curTask].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first(where: { !$0.isEmpty })
        let msg = try? c.decode(String.self, forKey: .message)
        let st = try? c.decode(String.self, forKey: .status)
        self.message = [msg, st].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first(where: { !$0.isEmpty })
        let lt = try? c.decode(String.self, forKey: .lastTask)
        let ct = try? c.decode(String.self, forKey: .completedTask)
        self.lastTask = [lt, ct].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first(where: { !$0.isEmpty })
        self.lastTaskName = try? c.decode(String.self, forKey: .lastTaskName)
        self.lastMessage = try? c.decode(String.self, forKey: .lastMessage)
        self.lastResult = try? c.decode(JSONValue.self, forKey: .lastResult)
        self.liveResult = try? c.decode(JSONValue.self, forKey: .liveResult)
        self.result = try? c.decode(JSONValue.self, forKey: .result)
        self.completedAt = try? c.decode(String.self, forKey: .completedAt)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(isRunning, forKey: .isRunning)
        try c.encodeIfPresent(scheduleId, forKey: .scheduleId)
        try c.encodeIfPresent(currentStep, forKey: .currentStep)
        try c.encodeIfPresent(totalSteps, forKey: .totalSteps)
        try c.encodeIfPresent(currentTask, forKey: .currentTask)
        try c.encodeIfPresent(message, forKey: .message)
        try c.encodeIfPresent(lastTask, forKey: .lastTask)
        try c.encodeIfPresent(lastTaskName, forKey: .lastTaskName)
        try c.encodeIfPresent(lastMessage, forKey: .lastMessage)
        try c.encodeIfPresent(lastResult, forKey: .lastResult)
        try c.encodeIfPresent(liveResult, forKey: .liveResult)
        try c.encodeIfPresent(result, forKey: .result)
        try c.encodeIfPresent(completedAt, forKey: .completedAt)
    }
}

public struct AgentRunTaskResult: Codable, Sendable, Equatable {
    public let index: Int?
    public let itemIndex: Int?
    public let name: String?
    public let status: String?
    public let state: String?
    public let mode: String?
    public let error: String?

    public init(
        index: Int? = nil,
        itemIndex: Int? = nil,
        name: String? = nil,
        status: String? = nil,
        state: String? = nil,
        mode: String? = nil,
        error: String? = nil
    ) {
        self.index = index
        self.itemIndex = itemIndex
        self.name = name
        self.status = status
        self.state = state
        self.mode = mode
        self.error = error
    }

    private enum CodingKeys: String, CodingKey {
        case index, itemIndex, name, status, state, mode, error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.index = try? c.decode(Int.self, forKey: .index)
        self.itemIndex = try? c.decode(Int.self, forKey: .itemIndex)
        self.name = try? c.decode(String.self, forKey: .name)
        self.status = try? c.decode(String.self, forKey: .status)
        self.state = try? c.decode(String.self, forKey: .state)
        self.mode = try? c.decode(String.self, forKey: .mode)
        self.error = try? c.decode(String.self, forKey: .error)
    }
}

public struct AgentRunProgress: Codable, Sendable, Equatable {
    public let currentTask: String?
    public let currentStage: String?
    public let currentMode: String?
    public let currentStep: Int?
    public let totalSteps: Int?
    public let message: String?
    public let setId: String?
    public let phase: String?
    public let nextItemIndex: Int?
    public let selectedIndexes: [Int]?
    public let taskResults: [AgentRunTaskResult]?

    public init(
        currentTask: String? = nil,
        currentStage: String? = nil,
        currentMode: String? = nil,
        currentStep: Int? = nil,
        totalSteps: Int? = nil,
        message: String? = nil,
        setId: String? = nil,
        phase: String? = nil,
        nextItemIndex: Int? = nil,
        selectedIndexes: [Int]? = nil,
        taskResults: [AgentRunTaskResult]? = nil
    ) {
        self.currentTask = currentTask
        self.currentStage = currentStage
        self.currentMode = currentMode
        self.currentStep = currentStep
        self.totalSteps = totalSteps
        self.message = message
        self.setId = setId
        self.phase = phase
        self.nextItemIndex = nextItemIndex
        self.selectedIndexes = selectedIndexes
        self.taskResults = taskResults
    }

    private enum CodingKeys: String, CodingKey {
        case currentTask, currentStage, currentMode, currentStep, totalSteps, message, setId, phase, nextItemIndex, selectedIndexes, taskResults
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.currentTask = try? c.decode(String.self, forKey: .currentTask)
        self.currentStage = try? c.decode(String.self, forKey: .currentStage)
        self.currentMode = try? c.decode(String.self, forKey: .currentMode)
        self.currentStep = try? c.decode(Int.self, forKey: .currentStep)
        self.totalSteps = try? c.decode(Int.self, forKey: .totalSteps)
        self.message = try? c.decode(String.self, forKey: .message)
        if let s = try? c.decode(String.self, forKey: .setId) {
            self.setId = s
        } else if let n = try? c.decode(Int.self, forKey: .setId) {
            self.setId = String(n)
        } else {
            self.setId = nil
        }
        self.phase = try? c.decode(String.self, forKey: .phase)
        self.nextItemIndex = try? c.decode(Int.self, forKey: .nextItemIndex)
        self.selectedIndexes = try? c.decode([Int].self, forKey: .selectedIndexes)
        self.taskResults = try? c.decode([AgentRunTaskResult].self, forKey: .taskResults)
    }
}

public struct AgentRunMetadata: Codable, Sendable, Equatable {
    public let taskName: String?
    public let taskType: String?
    public let setId: String?

    public init(taskName: String? = nil, taskType: String? = nil, setId: String? = nil) {
        self.taskName = taskName
        self.taskType = taskType
        self.setId = setId
    }

    private enum CodingKeys: String, CodingKey {
        case taskName, taskType, setId
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.taskName = try? c.decode(String.self, forKey: .taskName)
        self.taskType = try? c.decode(String.self, forKey: .taskType)
        if let s = try? c.decode(String.self, forKey: .setId) {
            self.setId = s
        } else if let n = try? c.decode(Int.self, forKey: .setId) {
            self.setId = String(n)
        } else {
            self.setId = nil
        }
    }
}

public struct AgentRun: Codable, Sendable, Equatable {
    public let runId: String
    public let operationId: String?
    public let kind: String?
    public let state: String
    public let startedAt: String?
    public let finishedAt: String?
    public let metadata: AgentRunMetadata?
    public let progress: AgentRunProgress?
    public let taskResults: [AgentRunTaskResult]?
    public let error: APIErrorInfo?
    public let result: JSONValue?

    public var isActive: Bool {
        ["accepted", "waiting", "running", "stopping"].contains(state)
    }

    public var effectiveSetId: String? {
        if let s = progress?.setId?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty {
            return s
        }
        if let s = metadata?.setId?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty {
            return s
        }
        return nil
    }

    public var allTaskResults: [AgentRunTaskResult] {
        if let taskResults, !taskResults.isEmpty { return taskResults }
        return progress?.taskResults ?? []
    }

    public init(
        runId: String,
        operationId: String? = nil,
        kind: String? = nil,
        state: String,
        startedAt: String? = nil,
        finishedAt: String? = nil,
        metadata: AgentRunMetadata? = nil,
        progress: AgentRunProgress? = nil,
        taskResults: [AgentRunTaskResult]? = nil,
        error: APIErrorInfo? = nil,
        result: JSONValue? = nil
    ) {
        self.runId = runId
        self.operationId = operationId
        self.kind = kind
        self.state = state
        self.startedAt = startedAt
        self.finishedAt = finishedAt
        self.metadata = metadata
        self.progress = progress
        self.taskResults = taskResults
        self.error = error
        self.result = result
    }

    private enum CodingKeys: String, CodingKey {
        case runId, operationId, kind, state, startedAt, finishedAt, metadata, progress, taskResults, error, result
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.runId = (try? c.decode(String.self, forKey: .runId)) ?? ""
        self.operationId = try? c.decode(String.self, forKey: .operationId)
        self.kind = try? c.decode(String.self, forKey: .kind)
        self.state = (try? c.decode(String.self, forKey: .state)) ?? ""
        self.startedAt = try? c.decode(String.self, forKey: .startedAt)
        self.finishedAt = try? c.decode(String.self, forKey: .finishedAt)
        self.metadata = try? c.decode(AgentRunMetadata.self, forKey: .metadata)
        self.progress = try? c.decode(AgentRunProgress.self, forKey: .progress)
        self.taskResults = try? c.decode([AgentRunTaskResult].self, forKey: .taskResults)
        self.error = try? c.decode(APIErrorInfo.self, forKey: .error)
        self.result = try? c.decode(JSONValue.self, forKey: .result)
    }
}

public struct CurrentRunSnapshot: Codable, Sendable, Equatable {
    public let run: AgentRun?
    public let lastRun: AgentRun?
    public let isRunning: Bool?
    public let taskName: String?
    public let currentTask: String?
    public let schedule: ScheduleExecutionStatus?

    public init(
        run: AgentRun? = nil,
        lastRun: AgentRun? = nil,
        isRunning: Bool? = false,
        taskName: String? = nil,
        currentTask: String? = nil,
        schedule: ScheduleExecutionStatus? = nil
    ) {
        self.run = run
        self.lastRun = lastRun
        self.isRunning = isRunning
        self.taskName = taskName
        self.currentTask = currentTask
        self.schedule = schedule
    }
}

// MARK: - Mastery

public struct MasterySettings: Codable, Sendable, Equatable {
    public static let allowedProbeIntervals: [Int] = [60, 120, 360]

    public var probeIntervalMinutes: Int
    public var onItemBlocked: String
    public var autoStartGame: Bool
    public var autoCloseGame: Bool
    public var notifyOnComplete: Bool
    public var notifyOnBlocked: Bool

    public static func normalizedProbeInterval(_ raw: Int) -> Int {
        allowedProbeIntervals.contains(raw) ? raw : 60
    }

    public init(
        probeIntervalMinutes: Int = 60,
        onItemBlocked: String = "skip",
        autoStartGame: Bool = true,
        autoCloseGame: Bool = true,
        notifyOnComplete: Bool = true,
        notifyOnBlocked: Bool = true
    ) {
        self.probeIntervalMinutes = Self.normalizedProbeInterval(probeIntervalMinutes)
        self.onItemBlocked = onItemBlocked
        self.autoStartGame = autoStartGame
        self.autoCloseGame = autoCloseGame
        self.notifyOnComplete = notifyOnComplete
        self.notifyOnBlocked = notifyOnBlocked
    }

    private enum CodingKeys: String, CodingKey {
        case probeIntervalMinutes, onItemBlocked, autoStartGame, autoCloseGame, notifyOnComplete, notifyOnBlocked
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let rawInterval = (try? c.decode(Int.self, forKey: .probeIntervalMinutes)) ?? 60
        self.probeIntervalMinutes = Self.normalizedProbeInterval(rawInterval)
        self.onItemBlocked = (try? c.decode(String.self, forKey: .onItemBlocked)) ?? "skip"
        self.autoStartGame = (try? c.decode(Bool.self, forKey: .autoStartGame)) ?? true
        self.autoCloseGame = (try? c.decode(Bool.self, forKey: .autoCloseGame)) ?? true
        self.notifyOnComplete = (try? c.decode(Bool.self, forKey: .notifyOnComplete)) ?? true
        self.notifyOnBlocked = (try? c.decode(Bool.self, forKey: .notifyOnBlocked)) ?? true
    }
}

public struct MasteryBlockedInfo: Codable, Sendable, Equatable {
    public let code: String
    public let message: String
    public let retryable: Bool?
    public let at: String?

    public init(code: String, message: String, retryable: Bool? = nil, at: String? = nil) {
        self.code = code
        self.message = message
        self.retryable = retryable
        self.at = at
    }
}

public struct MasteryCampaign: Codable, Sendable, Equatable {
    public let status: String
    public let activeItemId: String?
    public let settings: MasterySettings?
    public let pausedReason: String?
    public let startedAt: String?
    public let updatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case status, activeItemId, settings, pausedReason, startedAt, updatedAt
    }

    public init(
        status: String,
        activeItemId: String? = nil,
        settings: MasterySettings? = nil,
        pausedReason: String? = nil,
        startedAt: String? = nil,
        updatedAt: String? = nil
    ) {
        self.status = status
        self.activeItemId = activeItemId
        self.settings = settings
        self.pausedReason = pausedReason
        self.startedAt = startedAt
        self.updatedAt = updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.status = (try? c.decode(String.self, forKey: .status)) ?? "idle"
        self.activeItemId = try? c.decode(String.self, forKey: .activeItemId)
        self.settings = try? c.decode(MasterySettings.self, forKey: .settings)
        self.pausedReason = try? c.decode(String.self, forKey: .pausedReason)
        self.startedAt = try? c.decode(String.self, forKey: .startedAt)
        self.updatedAt = try? c.decode(String.self, forKey: .updatedAt)
    }
}

public struct MasteryQueueItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let operatorId: String
    public let operatorName: String
    public let skillIndex: Int
    public let skillName: String
    public let targetLevel: Int
    public let declaredLevel: Int
    public let confirmedLevel: Int
    public let startedLevel: Int?
    public let phase: String
    public let enabled: Bool
    public let order: Int
    public let attempts: Int
    public let nextProbeAt: String?
    public let blocked: MasteryBlockedInfo?

    private enum CodingKeys: String, CodingKey {
        case id, operatorId, operatorName, skillIndex, skillName
        case targetLevel, declaredLevel, confirmedLevel, startedLevel
        case phase, enabled, order, attempts, nextProbeAt, blocked
    }

    public init(
        id: String = UUID().uuidString,
        operatorId: String = "",
        operatorName: String,
        skillIndex: Int = 1,
        skillName: String = "",
        targetLevel: Int = 3,
        declaredLevel: Int = 0,
        confirmedLevel: Int = 0,
        startedLevel: Int? = nil,
        phase: String = "queued",
        enabled: Bool = true,
        order: Int = 0,
        attempts: Int = 0,
        nextProbeAt: String? = nil,
        blocked: MasteryBlockedInfo? = nil
    ) {
        self.id = id
        self.operatorId = operatorId
        self.operatorName = operatorName
        self.skillIndex = skillIndex
        self.skillName = skillName
        self.targetLevel = targetLevel
        self.declaredLevel = declaredLevel
        self.confirmedLevel = confirmedLevel
        self.startedLevel = startedLevel
        self.phase = phase
        self.enabled = enabled
        self.order = order
        self.attempts = attempts
        self.nextProbeAt = nextProbeAt
        self.blocked = blocked
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.operatorId = (try? c.decode(String.self, forKey: .operatorId)) ?? ""
        self.operatorName = (try? c.decode(String.self, forKey: .operatorName)) ?? ""
        self.skillIndex = (try? c.decode(Int.self, forKey: .skillIndex)) ?? 1
        self.skillName = (try? c.decode(String.self, forKey: .skillName)) ?? ""
        self.targetLevel = (try? c.decode(Int.self, forKey: .targetLevel)) ?? 3
        self.declaredLevel = (try? c.decode(Int.self, forKey: .declaredLevel)) ?? 0
        self.confirmedLevel = (try? c.decode(Int.self, forKey: .confirmedLevel)) ?? 0
        self.startedLevel = try? c.decode(Int.self, forKey: .startedLevel)
        self.phase = (try? c.decode(String.self, forKey: .phase)) ?? "queued"
        self.enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? true
        self.order = (try? c.decode(Int.self, forKey: .order)) ?? 0
        self.attempts = (try? c.decode(Int.self, forKey: .attempts)) ?? 0
        self.nextProbeAt = try? c.decode(String.self, forKey: .nextProbeAt)
        self.blocked = try? c.decode(MasteryBlockedInfo.self, forKey: .blocked)
    }
}

public struct MasteryQueueStatus: Codable, Sendable, Equatable {
    public let campaign: MasteryCampaign
    public let activeItem: MasteryQueueItem?
    public let items: [MasteryQueueItem]?

    public init(
        campaign: MasteryCampaign,
        activeItem: MasteryQueueItem? = nil,
        items: [MasteryQueueItem]? = nil
    ) {
        self.campaign = campaign
        self.activeItem = activeItem
        self.items = items
    }

    public var isRunning: Bool { campaign.status == "running" }
}

// MARK: - Device Stats & Open Stages

public struct DeviceStats: Codable, Sendable, Equatable {
    public let cpuPct: Double?
    public let load1m: Double?
    public let memPct: Double?
    public let memUsed: String?
    public let memTotal: String?
    public let diskPct: Double?
    public let diskUsed: String?
    public let diskTotal: String?
    public let temp: Double?
}

public struct OpenStageItem: Codable, Sendable, Equatable, Identifiable {
    public let stage: String
    public let name: String

    public var id: String { stage }
}

public struct OpenTodayStages: Codable, Sendable, Equatable {
    public let open: [OpenStageItem]
    public let closed: [OpenStageItem]?
}

// MARK: - Training & Drops Summaries

public struct TrainingOperatorRef: Codable, Sendable, Equatable {
    public let id: String?
    public let name: String
}

public struct TrainingQueueItemSummary: Codable, Sendable, Equatable, Identifiable {
    public let operatorId: String?
    public let operatorName: String?
    public let name: String?
    public let `operator`: TrainingOperatorRef?
    public let currentElite: Int?
    public let targetElite: Int?
    public let progress: Double?
    public let isComplete: Bool?

    public var id: String { operatorId ?? `operator`?.id ?? resolvedName }
    public var resolvedName: String { operatorName ?? `operator`?.name ?? name ?? "未知干员" }
    public var resolvedOperatorID: String? { operatorId ?? `operator`?.id }
}

public struct TrainingQueueResponse: Codable, Sendable, Equatable {
    public let queue: [TrainingQueueItemSummary]
}

public struct DropItemSummary: Codable, Sendable, Equatable, Identifiable {
    public let name: String
    public let count: Int
    public let iconId: String?

    public var id: String { iconId ?? name }

    private enum CodingKeys: String, CodingKey {
        case name, itemName, count, iconId, itemId
    }

    public init(name: String, count: Int, iconId: String? = nil) {
        self.name = name
        self.count = count
        self.iconId = iconId
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.name = (try? c.decode(String.self, forKey: .name))
            ?? (try? c.decode(String.self, forKey: .itemName))
            ?? "材料"
        if let intCount = try? c.decode(Int.self, forKey: .count) {
            self.count = max(1, intCount)
        } else if let dblCount = try? c.decode(Double.self, forKey: .count) {
            self.count = max(1, Int(dblCount.rounded()))
        } else {
            self.count = 1
        }
        if let s = try? c.decode(String.self, forKey: .iconId), !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            self.iconId = s.trimmingCharacters(in: .whitespacesAndNewlines)
        } else if let n = try? c.decode(Int.self, forKey: .iconId) {
            self.iconId = String(n)
        } else if let s = try? c.decode(String.self, forKey: .itemId), !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            self.iconId = s.trimmingCharacters(in: .whitespacesAndNewlines)
        } else if let n = try? c.decode(Int.self, forKey: .itemId) {
            self.iconId = String(n)
        } else {
            self.iconId = nil
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
        try c.encode(count, forKey: .count)
        try c.encodeIfPresent(iconId, forKey: .iconId)
    }
}

public struct DropRecordSummary: Codable, Sendable, Equatable, Identifiable {
    public let id: UUID
    public let timestamp: String?
    public let stageCode: String?
    public let stageName: String?
    public let stage: String?
    public let source: String?
    public let mode: String?
    public let times: Int?
    public let sanity: Double?
    public let itemName: String?
    public let drops: [DropItemSummary]?
    public let items: [DropItemSummary]?

    private enum CodingKeys: String, CodingKey {
        case timestamp, stageCode, stageName, stage, source, mode, times, sanity, itemName, drops, items
    }

    public init(
        id: UUID = UUID(),
        timestamp: String? = nil,
        stageCode: String? = nil,
        stageName: String? = nil,
        stage: String? = nil,
        source: String? = nil,
        mode: String? = nil,
        times: Int? = nil,
        sanity: Double? = nil,
        itemName: String? = nil,
        drops: [DropItemSummary]? = nil,
        items: [DropItemSummary]? = nil
    ) {
        self.id = id
        self.timestamp = timestamp
        self.stageCode = stageCode
        self.stageName = stageName
        self.stage = stage
        self.source = source
        self.mode = mode
        self.times = times
        self.sanity = sanity
        self.itemName = itemName
        self.drops = drops
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = UUID()
        self.timestamp = try? c.decode(String.self, forKey: .timestamp)
        self.stageCode = try? c.decode(String.self, forKey: .stageCode)
        self.stageName = try? c.decode(String.self, forKey: .stageName)
        self.stage = try? c.decode(String.self, forKey: .stage)
        self.source = try? c.decode(String.self, forKey: .source)
        self.mode = try? c.decode(String.self, forKey: .mode)
        if let t = try? c.decode(Int.self, forKey: .times), t > 0 {
            self.times = t
        } else if let td = try? c.decode(Double.self, forKey: .times), td.isFinite, td > 0 {
            self.times = Int(td)
        } else {
            self.times = nil
        }
        if let s = try? c.decode(Double.self, forKey: .sanity), s.isFinite, s > 0 {
            self.sanity = s
        } else if let si = try? c.decode(Int.self, forKey: .sanity), si > 0 {
            self.sanity = Double(si)
        } else {
            self.sanity = nil
        }
        self.itemName = try? c.decode(String.self, forKey: .itemName)
        self.drops = try? c.decode([DropItemSummary].self, forKey: .drops)
        self.items = try? c.decode([DropItemSummary].self, forKey: .items)
    }

    public static func == (lhs: DropRecordSummary, rhs: DropRecordSummary) -> Bool {
        lhs.timestamp == rhs.timestamp
            && lhs.stageCode == rhs.stageCode
            && lhs.stageName == rhs.stageName
            && lhs.stage == rhs.stage
            && lhs.source == rhs.source
            && lhs.mode == rhs.mode
            && lhs.times == rhs.times
            && lhs.sanity == rhs.sanity
            && lhs.itemName == rhs.itemName
            && lhs.drops == rhs.drops
            && lhs.items == rhs.items
    }

    public var resolvedStage: String {
        [stageName, stageCode, stage]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first(where: { !$0.isEmpty }) ?? "未知关卡"
    }
    public var resolvedItems: [DropItemSummary] { drops ?? items ?? [] }
}

public struct TodayDropsResponse: Codable, Sendable, Equatable {
    public let records: [DropRecordSummary]?
}

// MARK: - WebRTC & Preview

public struct WebRTCStatus: Codable, Sendable, Equatable {
    public let installed: Bool?
    public let serverRunning: Bool?
    public let signalingUrl: String?
    public let deviceId: String?
    public let width: Int?
    public let height: Int?
    public let captureBackend: String?
}

public struct WebRTCSnapshot: Codable, Sendable, Equatable {
    public let deviceId: String?
    public let image: String
    public let mediaType: String?
    public let capturedAt: String?
}

public struct SignalingTicket: Codable, Sendable, Equatable {
    public let token: String
    public let expiresInMs: Int?
}

// MARK: - Dashboard Aggregate Snapshot

public struct OperatorQuote: Codable, Sendable, Equatable {
    public var operatorId: String
    public var `operator`: String
    public var quote: String

    public init(operatorId: String, operator: String, quote: String) {
        self.operatorId = operatorId
        self.operator = `operator`
        self.quote = quote
    }

    public static let defaultDaily = OperatorQuote(
        operatorId: "char_002_amiya",
        operator: "阿米娅",
        quote: "今天也请多指教"
    )
}

public struct DashboardSnapshot: Sendable, Equatable {
    public var skland: SklandStatus
    public var activity: ActivityData
    public var execution: ScheduleExecutionStatus
    public var currentRun: CurrentRunSnapshot
    public var mastery: MasteryQueueStatus?
    public var deviceStats: DeviceStats?
    public var openStages: [OpenStageItem]
    public var trainingQueue: [TrainingQueueItemSummary]
    public var moduleQueue: [ModuleQueueItem]
    public var todayDrops: [DropRecordSummary]
    public var updatedAt: Date

    public init(
        skland: SklandStatus = SklandStatus(),
        activity: ActivityData = ActivityData(),
        execution: ScheduleExecutionStatus = ScheduleExecutionStatus(),
        currentRun: CurrentRunSnapshot = CurrentRunSnapshot(),
        mastery: MasteryQueueStatus? = nil,
        deviceStats: DeviceStats? = nil,
        openStages: [OpenStageItem] = [],
        trainingQueue: [TrainingQueueItemSummary] = [],
        moduleQueue: [ModuleQueueItem] = [],
        todayDrops: [DropRecordSummary] = [],
        updatedAt: Date = .now
    ) {
        self.skland = skland
        self.activity = activity
        self.execution = execution
        self.currentRun = currentRun
        self.mastery = mastery
        self.deviceStats = deviceStats
        self.openStages = openStages
        self.trainingQueue = trainingQueue
        self.moduleQueue = moduleQueue
        self.todayDrops = todayDrops
        self.updatedAt = updatedAt
    }

    /// Semantic equality ignores `updatedAt` so `@Observable` skips downstream view notifications
    /// when a poll returns identical backend state.
    public static func == (lhs: DashboardSnapshot, rhs: DashboardSnapshot) -> Bool {
        lhs.skland == rhs.skland
            && lhs.activity == rhs.activity
            && lhs.execution == rhs.execution
            && lhs.currentRun == rhs.currentRun
            && lhs.mastery == rhs.mastery
            && lhs.deviceStats == rhs.deviceStats
            && lhs.openStages == rhs.openStages
            && lhs.trainingQueue == rhs.trainingQueue
            && lhs.moduleQueue == rhs.moduleQueue
            && lhs.todayDrops == rhs.todayDrops
    }
}
