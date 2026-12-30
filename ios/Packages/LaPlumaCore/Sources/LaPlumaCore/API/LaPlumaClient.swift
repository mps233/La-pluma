import Foundation

public struct AuthCredentials: Sendable, Equatable {
    public var baseURL: URL
    public var bearerToken: String?
    public var csrfToken: String?

    public init(baseURL: URL, bearerToken: String? = nil, csrfToken: String? = nil) {
        self.baseURL = baseURL
        self.bearerToken = bearerToken
        self.csrfToken = csrfToken
    }
}

public actor LaPlumaClient {
    private let session: URLSession
    private let longRunningSession: URLSession
    private let cookieStorage: HTTPCookieStorage
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder

    private var baseURL: URL
    private var bearerToken: String?
    private var csrfToken: String?

    private static let defaultUserAgent: String = {
        let ver = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        #if os(macOS)
        return "LaPluma-macOS/\(ver) (Macintosh; macOS)"
        #else
        return "LaPluma-iOS/\(ver) (iPhone; iOS)"
        #endif
    }()

    public init(baseURL: URL, bearerToken: String? = nil, cookieStorage: HTTPCookieStorage = .shared) {
        self.baseURL = baseURL
        self.bearerToken = bearerToken
        self.cookieStorage = cookieStorage

        let config = URLSessionConfiguration.default
        config.httpCookieStorage = cookieStorage
        config.httpShouldSetCookies = true
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 30
        config.urlCache = URLCache(memoryCapacity: 32 * 1024 * 1024, diskCapacity: 128 * 1024 * 1024)
        self.session = URLSession(configuration: config)

        let longConfig = URLSessionConfiguration.default
        longConfig.httpCookieStorage = cookieStorage
        longConfig.httpShouldSetCookies = true
        longConfig.timeoutIntervalForRequest = 7200
        longConfig.timeoutIntervalForResource = 7200
        self.longRunningSession = URLSession(configuration: longConfig)

        self.decoder = JSONDecoder()
        self.encoder = JSONEncoder()
    }

    public func configure(baseURL: URL, bearerToken: String? = nil) {
        self.baseURL = baseURL
        self.bearerToken = bearerToken?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true
            ? nil
            : bearerToken?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public func currentBaseURL() -> URL { baseURL }
    public func currentBearerToken() -> String? { bearerToken }
    public func currentCSRFToken() -> String? { csrfToken }

    public func cookiesForWebView() -> [HTTPCookie] {
        cookieStorage.cookies(for: baseURL) ?? []
    }

    public func clearCookies() {
        for cookie in cookieStorage.cookies(for: baseURL) ?? [] {
            cookieStorage.deleteCookie(cookie)
        }
        csrfToken = nil
    }

    // MARK: - Asset URLs

    public nonisolated static func normalizedAvatarID(_ raw: String) -> String {
        var id = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let hashIdx = id.firstIndex(of: "#") {
            id = String(id[..<hashIdx])
        }
        if let atIdx = id.firstIndex(of: "@") {
            id = String(id[..<atIdx])
        }
        return id
    }

    public nonisolated static func operatorAvatarURL(baseURL: URL, charID: String) -> URL? {
        let clean = normalizedAvatarID(charID)
        guard !clean.isEmpty else { return nil }
        let encoded = clean.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? clean
        return URL(string: "\(baseURL.absoluteString)/api/maa-assets/avatar/\(encoded)")
    }

    public nonisolated static func itemIconURL(baseURL: URL, iconID: String) -> URL? {
        let clean = iconID.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return nil }
        let encoded = clean.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? clean
        return URL(string: "\(baseURL.absoluteString)/api/maa-assets/item/\(encoded)")
    }

    public nonisolated static func activityBannerURL(baseURL: URL, code: String?, name: String?) -> URL? {
        activityAssetURL(baseURL: baseURL, path: "/api/maa-assets/activity-banner", code: code, name: name)
    }

    public nonisolated static func activityLogoURL(baseURL: URL, code: String?, name: String?) -> URL? {
        activityAssetURL(baseURL: baseURL, path: "/api/maa-assets/activity-logo", code: code, name: name)
    }

    private nonisolated static func activityAssetURL(baseURL: URL, path: String, code: String?, name: String?) -> URL? {
        let cleanCode = code?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let cleanName = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !cleanCode.isEmpty || !cleanName.isEmpty else { return nil }
        guard var components = URLComponents(string: "\(baseURL.absoluteString)\(path)") else {
            return nil
        }
        var items: [URLQueryItem] = []
        if !cleanCode.isEmpty {
            items.append(URLQueryItem(name: "code", value: cleanCode))
        }
        if !cleanName.isEmpty {
            items.append(URLQueryItem(name: "name", value: cleanName))
        }
        components.queryItems = items
        return components.url
    }

    // MARK: - Health & Auth

    public func checkHealth() async throws -> Bool {
        let url = baseURL.appending(path: "health")
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.cachePolicy = .reloadIgnoringLocalCacheData
        let (data, resp) = try await perform(req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            return false
        }
        struct HealthBody: Decodable { let success: Bool? }
        return (try? decoder.decode(HealthBody.self, from: data).success) ?? true
    }

    public func authStatus() async throws -> AuthStatus {
        let status: AuthStatus = try await requestJSON(method: "GET", path: "/api/auth/status")
        if let csrf = status.csrfToken, !csrf.isEmpty {
            self.csrfToken = csrf
        }
        return status
    }

    public func login(username: String, password: String, rememberMe: Bool = true) async throws -> AuthStatus {
        struct LoginBody: Encodable {
            let username: String
            let password: String
            let rememberMe: Bool
        }
        let status: AuthStatus = try await requestJSON(
            method: "POST",
            path: "/api/auth/login",
            body: LoginBody(username: username, password: password, rememberMe: rememberMe)
        )
        if let csrf = status.csrfToken, !csrf.isEmpty {
            self.csrfToken = csrf
        }
        return status
    }

    public func logout() async {
        _ = try? await requestJSON(method: "POST", path: "/api/auth/logout", body: EmptyPayload()) as EmptyPayload
        bearerToken = nil
        clearCookies()
    }

    // MARK: - Dashboard

    public func fetchDashboardSnapshot() async throws -> DashboardSnapshot {
        async let sklandTask: SklandStatus? = try? requestJSON(method: "GET", path: "/api/agent/skland/status")
        async let activityTask: ActivityData? = try? requestJSON(method: "GET", path: "/api/agent/activity")
        async let execTask: ScheduleExecutionStatus? = try? requestJSON(method: "GET", path: "/api/agent/schedules/execution")
        async let runTask: CurrentRunSnapshot? = try? requestJSON(method: "GET", path: "/api/agent/runs/current")
        async let masteryTask: MasteryQueueStatus? = try? requestJSON(method: "GET", path: "/api/agent/operator-mastery/status")
        async let deviceTask: DeviceStats? = try? requestJSON(method: "GET", path: "/api/agent/device-stats")
        async let openStagesTask: OpenTodayStages? = try? requestJSON(method: "GET", path: "/api/agent/stages/open-today")
        async let trainingTask: TrainingQueueResponse? = try? requestJSON(method: "GET", path: "/api/agent/training/queue")
        async let moduleTask: ModuleQueueResponse? = try? requestJSON(method: "GET", path: "/api/agent/training/modules/queue")
        async let dropsTask: TodayDropsResponse? = try? requestJSON(method: "GET", path: "/api/agent/drops/today")

        // Ensure at least auth/connectivity is valid by checking runs/current directly if everything failed.
        let (skland, activity, exec, run, mastery, device, openStages, training, modules, drops) = await (
            sklandTask, activityTask, execTask, runTask, masteryTask, deviceTask, openStagesTask, trainingTask, moduleTask, dropsTask
        )

        if skland == nil && activity == nil && exec == nil && run == nil {
            let _: CurrentRunSnapshot = try await requestJSON(method: "GET", path: "/api/agent/runs/current")
        }

        return DashboardSnapshot(
            skland: skland ?? SklandStatus(),
            activity: activity ?? ActivityData(),
            execution: exec ?? ScheduleExecutionStatus(),
            currentRun: run ?? CurrentRunSnapshot(),
            mastery: mastery,
            deviceStats: device,
            openStages: openStages?.open ?? [],
            trainingQueue: training?.queue ?? [],
            moduleQueue: modules?.queue ?? [],
            todayDrops: drops?.records ?? [],
            updatedAt: .now
        )
    }

    public func pollLiveRun() async throws -> (CurrentRunSnapshot, ScheduleExecutionStatus) {
        async let runReq: CurrentRunSnapshot = requestJSON(method: "GET", path: "/api/agent/runs/current")
        async let execReq: ScheduleExecutionStatus = requestJSON(method: "GET", path: "/api/agent/schedules/execution")
        return try await (runReq, execReq)
    }

    public func syncSkland() async throws -> SklandStatus {
        try await requestJSON(method: "POST", path: "/api/agent/skland/sync", body: EmptyPayload())
    }

    public func startTodayFlow() async throws {
        struct AutomationConfigData: Decodable, Sendable {
            let taskFlow: [JSONValue]?
        }
        let cfg: AutomationConfigData = try await requestJSON(method: "GET", path: "/api/agent/config/user/automation-tasks")
        guard let flow = cfg.taskFlow, !flow.isEmpty else {
            throw LaPlumaError.missingTaskFlow
        }
        struct ExecuteBody: Encodable {
            let taskFlow: [JSONValue]
            let waitForCompletion: Bool
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/schedules/dashboard-quick-start/execute",
            body: ExecuteBody(taskFlow: flow, waitForCompletion: false)
        )
    }

    public func stopTask(runId: String? = nil) async throws {
        if let runId, !runId.isEmpty {
            let encoded = runId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? runId
            let _: EmptyPayload = try await requestJSON(method: "POST", path: "/api/agent/runs/\(encoded)/stop", body: EmptyPayload())
        } else {
            let _: EmptyPayload = try await requestJSON(method: "POST", path: "/api/agent/actions/stop", body: EmptyPayload())
        }
    }

    // MARK: - WebRTC & Preview

    public func webrtcStatus() async throws -> WebRTCStatus {
        try await requestJSON(method: "GET", path: "/api/agent/webrtc/status")
    }

    public func startWebRTC(maxSize: Int = 1280, maxFPS: Int = 60, bitrate: Int = 8_000_000) async throws -> WebRTCStatus {
        struct StartBody: Encodable {
            let profileId: String
            let deviceId: String
            let maxSize: Int
            let maxFps: Int
            let bitRate: Int
        }
        let data = try encoder.encode(
            StartBody(profileId: "default", deviceId: "mumu-la-pluma", maxSize: maxSize, maxFps: maxFPS, bitRate: bitrate)
        )
        var req = try buildRequest(method: "POST", path: "/api/agent/webrtc/start", bodyData: data)
        req.timeoutInterval = 60
        return try await executeAndDecode(req)
    }

    public func stopWebRTC() async throws {
        let _: EmptyPayload = try await requestJSON(method: "POST", path: "/api/agent/webrtc/stop", body: EmptyPayload())
    }

    public func webrtcSnapshot() async throws -> WebRTCSnapshot {
        try await requestJSON(method: "GET", path: "/api/agent/webrtc/snapshot")
    }

    public func sendPreviewKeyEvent(keycode: Int) async throws {
        struct KeyBody: Encodable { let keycode: Int }
        let _: EmptyPayload = try await requestJSON(method: "POST", path: "/api/agent/preview/keyevent", body: KeyBody(keycode: keycode))
    }

    public func requestSignalingTicket() async throws -> SignalingTicket {
        let req = try buildRequest(method: "POST", path: "/webrtc-signaling/api/login", bodyData: nil)
        let (data, response) = try await perform(req)
        guard let http = response as? HTTPURLResponse else {
            throw LaPlumaError.networkError("无效的信令响应")
        }
        if http.statusCode == 401 {
            throw LaPlumaError.unauthorized("登录态已过期，请重新登录")
        }
        guard (200..<300).contains(http.statusCode) else {
            let msg = (try? decoder.decode(APIEnvelope<EmptyPayload>.self, from: data).resolvedErrorMessage) ?? "信令服务不可用 (HTTP \(http.statusCode))"
            throw LaPlumaError.serverError(statusCode: http.statusCode, message: msg)
        }
        do {
            return try decoder.decode(SignalingTicket.self, from: data)
        } catch {
            throw LaPlumaError.decodingError(error.localizedDescription)
        }
    }

    // MARK: - Automation & Schedules

    public func loadAutomationConfig() async throws -> AutomationConfigPayload {
        try await requestJSON(method: "GET", path: "/api/agent/config/user/automation-tasks")
    }

    public func saveAutomationConfig(_ config: AutomationConfigPayload) async throws {
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/config/user/automation-tasks",
            body: config
        )
    }

    public func executeAutomationFlow(_ taskFlow: [AutomationTaskItem], scheduleId: String = "default") async throws {
        struct ExecuteBody: Encodable {
            let taskFlow: [AutomationTaskItem]
            let waitForCompletion: Bool
        }
        let encoded = scheduleId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "default"
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/schedules/\(encoded)/execute",
            body: ExecuteBody(taskFlow: taskFlow, waitForCompletion: false)
        )
    }

    public func setupSchedule(times: [String], taskFlow: [AutomationTaskItem], scheduleId: String = "default") async throws {
        struct ScheduleBody: Encodable {
            let scheduleId: String
            let times: [String]
            let taskFlow: [AutomationTaskItem]
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/schedules",
            body: ScheduleBody(scheduleId: scheduleId, times: times, taskFlow: taskFlow)
        )
    }

    public func stopSchedule(scheduleId: String = "default") async throws {
        let encoded = scheduleId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "default"
        let _: EmptyPayload = try await requestJSON(method: "DELETE", path: "/api/agent/schedules/\(encoded)")
    }

    // MARK: - Combat, Copilot & Paradox

    public func fetchCombatConfig() async throws -> CombatUserConfig {
        try await requestJSON(method: "GET", path: "/api/agent/config/user/combat-tasks")
    }

    public func saveCombatConfig(_ config: CombatUserConfig) async throws {
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/config/user/combat-tasks",
            body: config
        )
    }

    public func searchCopilot(stage: String) async throws -> CopilotSearchResponse {
        let encoded = stage.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? stage
        return try await requestJSON(method: "GET", path: "/api/agent/copilot/search?stage=\(encoded)")
    }

    public func searchParadox(operatorName: String) async throws -> ParadoxSearchResponse {
        let encoded = operatorName.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? operatorName
        return try await requestJSON(method: "GET", path: "/api/agent/paradox/search?name=\(encoded)")
    }

    public func fetchSingleCopilotDetail(id: String) async throws -> SingleCopilotDetail {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let raw: JSONValue = try await requestJSON(method: "GET", path: "/api/agent/copilots/\(encoded)")
        let contentStr: String? = {
            if case .object(let root) = raw,
               case .object(let inner) = root["data"],
               case .string(let s) = inner["content"]
            {
                return s
            }
            if case .object(let root) = raw,
               case .string(let s) = root["content"]
            {
                return s
            }
            return nil
        }()
        guard let contentStr,
              let contentData = contentStr.data(using: .utf8),
              let contentObj = try? JSONSerialization.jsonObject(with: contentData) as? [String: Any]
        else {
            throw LaPlumaError.serverError(statusCode: 404, message: "作业 #\(id) 不存在或内容无法解析")
        }
        let doc = contentObj["doc"] as? [String: Any]
        let title = (doc?["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let details = (doc?["details"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let stageRaw = (contentObj["stage_name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedStage: String? = {
            if let title,
               let range = title.range(of: #"(?:[A-Z]{1,4}-[A-Z]{1,3}-\d+|[A-Z]{1,4}-\d+|\d+-\d+)"#, options: [.regularExpression, .caseInsensitive])
            {
                return String(title[range]).uppercased()
            }
            return stageRaw?.isEmpty == false ? stageRaw : nil
        }()
        var ops: [String] = []
        if let rawOpers = contentObj["opers"] as? [[String: Any]] {
            for op in rawOpers {
                if let n = (op["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !n.isEmpty {
                    ops.append(n)
                }
            }
        }
        if let rawGroups = contentObj["groups"] as? [[String: Any]] {
            for gp in rawGroups {
                if let n = (gp["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !n.isEmpty {
                    ops.append("[\(n)]")
                }
            }
        }
        let diff = contentObj["difficulty"] as? Int
        let diffMode: String? = switch diff {
        case 1: "normal"
        case 2: "raid"
        case 3: "both"
        default: nil
        }
        return SingleCopilotDetail(
            id: id,
            uri: "prts://\(id)",
            title: title.flatMap { $0.isEmpty ? nil : $0 } ?? resolvedStage ?? "作业 #\(id)",
            stage: resolvedStage,
            operators: ops,
            difficulty: diff,
            difficultyMode: diffMode,
            details: details?.isEmpty == false ? details : nil
        )
    }

    public func fetchCopilotSetPlan(setId: String, raid: String = "normal") async throws -> CopilotSetPlan {
        struct RawPlanItem: Decodable {
            let id: Int?
            let stageId: String?
            let stage: String?
            let presetFormation: Bool?
            let supportsRaid: Bool?
            let difficulty: Int?
            let difficultyMode: String?
            let operators: [JSONValue]?
            let groups: [JSONValue]?
        }
        struct RawPlanEntry: Decodable {
            let itemIndex: Int?
            let mode: String?
            let completed: Bool?
        }
        struct RawPlan: Decodable {
            let setId: String?
            let name: String?
            let items: [RawPlanItem]?
            let entries: [RawPlanEntry]?
        }
        let encoded = setId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? setId
        let encodedRaid = raid.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? raid
        let raw: RawPlan = try await requestJSON(
            method: "GET",
            path: "/api/agent/copilot-sets/\(encoded)/plan?raid=\(encodedRaid)"
        )
        let entries = raw.entries ?? []
        let items: [CopilotSetPlanItem] = (raw.items ?? []).enumerated().map { idx, it in
            let cid = it.id ?? 0
            let completed = entries.compactMap { entry -> String? in
                guard entry.itemIndex == idx, entry.completed == true, let m = entry.mode else { return nil }
                return m
            }
            var ops: [String] = []
            for rawOp in it.operators ?? [] {
                switch rawOp {
                case .string(let s) where !s.isEmpty: ops.append(s)
                case .object(let o):
                    if case .string(let n) = o["name"], !n.isEmpty { ops.append(n) }
                default: break
                }
            }
            for rawGp in it.groups ?? [] {
                switch rawGp {
                case .string(let s) where !s.isEmpty: ops.append("[\(s)]")
                case .object(let o):
                    if case .string(let n) = o["name"], !n.isEmpty { ops.append("[\(n)]") }
                default: break
                }
            }
            let stageText = it.stage?.trimmingCharacters(in: .whitespacesAndNewlines)
            return CopilotSetPlanItem(
                index: idx,
                copilotId: cid,
                uri: "prts://\(cid)",
                name: stageText.flatMap { $0.isEmpty ? nil : $0 } ?? "作业 #\(cid)",
                stage: stageText.flatMap { $0.isEmpty ? nil : $0 },
                stageId: it.stageId,
                presetFormation: it.presetFormation ?? false,
                supportsRaid: it.supportsRaid ?? true,
                difficulty: it.difficulty,
                difficultyMode: it.difficultyMode,
                operators: ops,
                completedModes: Array(Set(completed))
            )
        }
        return CopilotSetPlan(
            setId: raw.setId ?? setId,
            name: raw.name.flatMap { $0.isEmpty ? nil : $0 } ?? "作业集 (\(items.count) 个作业)",
            items: items
        )
    }

    public func resetCopilotSetProgress(setId: String) async throws {
        let encoded = setId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? setId
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/copilot-sets/\(encoded)/reset-progress",
            body: EmptyPayload()
        )
    }

    public func fetchActivityPreflight() async throws -> ActivityPreflightInfo {
        struct RawAct: Decodable {
            let code: String?
            let name: String?
            let stages: [String]?
        }
        struct RawNav: Decodable {
            let specialStages: Bool?
        }
        struct RawPreflight: Decodable {
            let state: String?
            let reason: String?
            let activity: RawAct?
            let navigation: RawNav?
        }
        let raw: RawPreflight = try await requestJSON(method: "GET", path: "/api/agent/activity/preflight")
        return ActivityPreflightInfo(
            state: raw.state ?? "blocked",
            reason: raw.reason,
            code: raw.activity?.code,
            name: raw.activity?.name,
            stages: raw.activity?.stages ?? [],
            specialStages: raw.navigation?.specialStages ?? false
        )
    }

    public func fetchActivityCopilotCandidates() async throws -> [ActivityCopilotCandidate] {
        let resp: ActivityCopilotCandidatesResponse = try await requestJSON(
            method: "GET",
            path: "/api/agent/activity/copilot-candidates"
        )
        return resp.candidates
    }

    public func runPredefinedTask(
        command: String,
        args: [String],
        taskName: String? = nil,
        taskType: String? = nil
    ) async throws {
        struct RunBody: Encodable {
            let command: String
            let args: [String]
            let waitForCompletion: Bool
            let taskName: String?
            let taskType: String?
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/run-task",
            body: RunBody(
                command: command,
                args: args,
                waitForCompletion: false,
                taskName: taskName,
                taskType: taskType
            )
        )
    }

    public func executeCopilotSetPlan(
        setId: String,
        raid: String,
        selectedIndexes: [Int],
        options: CopilotExecutionOptions
    ) async throws -> CopilotSetExecutionResult {
        struct Body: Encodable {
            let raid: String
            let selectedIndexes: [Int]
            let options: CopilotExecutionOptions
        }
        let encoded = setId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? setId
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/copilot-sets/\(encoded)/execute",
            body: Body(raid: raid, selectedIndexes: selectedIndexes, options: options),
            longRunning: true
        )
    }

    public func startManualCopilotSet(
        setId: String,
        raid: String,
        selectedIndexes: [Int],
        options: CopilotExecutionOptions
    ) async throws -> ManualCopilotSetResult {
        struct Body: Encodable {
            let raid: String
            let selectedIndexes: [Int]
            let options: CopilotExecutionOptions
        }
        let encoded = setId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? setId
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/copilot-sets/\(encoded)/manual/start",
            body: Body(raid: raid, selectedIndexes: selectedIndexes, options: options),
            longRunning: true
        )
    }

    public func continueManualCopilotSet(
        runId: String,
        options: CopilotExecutionOptions? = nil
    ) async throws -> ManualCopilotSetResult {
        struct Body: Encodable {
            let runId: String
            let options: CopilotExecutionOptions?
        }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/continue-copilot-set",
            body: Body(runId: runId, options: options),
            longRunning: true
        )
    }

    public func runActivityBattle(
        setId: String? = nil,
        raid: String = "normal",
        selectedIndexes: [Int] = [],
        options: CopilotExecutionOptions? = nil
    ) async throws -> CopilotSetExecutionResult {
        struct ActivityRunBody: Encodable {
            let setId: String?
            let raid: String
            let selectedIndexes: [Int]
            let options: CopilotExecutionOptions?
            let waitForCompletion: Bool
        }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/activity/run",
            body: ActivityRunBody(
                setId: setId,
                raid: raid,
                selectedIndexes: selectedIndexes,
                options: options,
                waitForCompletion: true
            ),
            longRunning: true
        )
    }

    // MARK: - Logs

    public func fetchRecentLogs(lines: Int = 150, afterSequence: Int = 0) async throws -> [RealtimeLogEntry] {
        let suffix = afterSequence > 0 ? "&afterSequence=\(afterSequence)" : ""
        let resp: RealtimeLogsResponse = try await requestJSON(
            method: "GET",
            path: "/api/agent/logs/recent?lines=\(lines)\(suffix)"
        )
        return resp.logs.map { LogLineParser.parse($0) }
    }

    public func fetchLogFiles() async throws -> [LogFileInfo] {
        try await requestJSON(method: "GET", path: "/api/agent/logs/files")
    }

    public func fetchDeviceStats() async throws -> DeviceStats {
        try await requestJSON(method: "GET", path: "/api/agent/device-stats")
    }

    public func readLogFile(path filePath: String, lines: Int = 1000) async throws -> LogFileContent {
        let allowed = CharacterSet.urlPathAllowed.subtracting(CharacterSet(charactersIn: "/?"))
        let encoded = filePath.addingPercentEncoding(withAllowedCharacters: allowed) ?? filePath
        return try await requestJSON(method: "GET", path: "/api/agent/logs/files/\(encoded)?lines=\(lines)")
    }

    // MARK: - Training, Mastery & Statistics

    public func fetchTrainingQueueFull() async throws -> TrainingQueueFullResponse {
        try await requestJSON(method: "GET", path: "/api/agent/training/queue")
    }

    public func removeTrainingOperator(id: String) async throws {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: EmptyPayload = try await requestJSON(method: "DELETE", path: "/api/agent/training/queue/\(encoded)")
    }

    public func reorderTrainingQueue(operatorIds: [String]) async throws {
        struct Body: Encodable { let operatorIds: [String] }
        let _: EmptyPayload = try await requestJSON(
            method: "PUT",
            path: "/api/agent/training/queue/order",
            body: Body(operatorIds: operatorIds)
        )
    }

    public func updateTrainingSettings(_ settings: TrainingAutomationSettings) async throws -> TrainingAutomationSettings {
        try await requestJSON(
            method: "PUT",
            path: "/api/agent/training/settings",
            body: settings
        )
    }

    // MARK: - Operator Module Training

    public func fetchModuleOperators(
        status: String = "upgradable",
        moduleState: String = "all",
        rarity: Int? = nil,
        search: String = ""
    ) async throws -> ModuleCatalogResponse {
        var params: [String] = ["status=\(status)", "moduleState=\(moduleState)"]
        if let rarity {
            params.append("rarity=\(rarity)")
        }
        let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty, let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            params.append("search=\(encoded)")
        }
        return try await requestJSON(method: "GET", path: "/api/agent/training/modules/operators?\(params.joined(separator: "&"))")
    }

    public func fetchModuleQueue() async throws -> ModuleQueueResponse {
        try await requestJSON(method: "GET", path: "/api/agent/training/modules/queue")
    }

    public func addModuleQueueItem(operatorId: String, moduleId: String, targetLevel: Int) async throws -> ModuleQueueResponse {
        struct Body: Encodable {
            let operatorId: String
            let moduleId: String
            let targetLevel: Int
        }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/training/modules/queue",
            body: Body(operatorId: operatorId, moduleId: moduleId, targetLevel: targetLevel)
        )
    }

    public func updateModuleQueueTarget(id: String, targetLevel: Int) async throws -> ModuleQueueResponse {
        struct Body: Encodable { let targetLevel: Int }
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestJSON(
            method: "PATCH",
            path: "/api/agent/training/modules/queue/\(encoded)",
            body: Body(targetLevel: targetLevel)
        )
    }

    public func removeModuleQueueItem(id: String) async throws -> ModuleQueueResponse {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestJSON(method: "DELETE", path: "/api/agent/training/modules/queue/\(encoded)")
    }

    public func reorderModuleQueue(ids: [String]) async throws -> ModuleQueueResponse {
        struct Body: Encodable { let ids: [String] }
        return try await requestJSON(
            method: "PUT",
            path: "/api/agent/training/modules/queue/order",
            body: Body(ids: ids)
        )
    }

    public func updateModuleSettings(_ settings: TrainingAutomationSettings) async throws -> TrainingAutomationSettings {
        try await requestJSON(
            method: "PUT",
            path: "/api/agent/training/modules/settings",
            body: settings
        )
    }

    public func fetchTrainingMaterialsFromGameData() async throws {
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/fetch-training-materials",
            longRunning: true
        )
    }

    public func fetchModuleMissionCopilots(operatorId: String, moduleId: String) async throws -> ModuleMissionCopilotsResponse {
        let op = operatorId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? operatorId
        let mod = moduleId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? moduleId
        return try await requestJSON(
            method: "GET",
            path: "/api/agent/training/modules/mission-copilots?operatorId=\(op)&moduleId=\(mod)"
        )
    }

    public func fetchMasteryPreflight() async throws -> MasteryPreflightResponse {
        try await requestJSON(method: "GET", path: "/api/agent/operator-mastery/preflight")
    }

    public func reorderMasteryItems(order: [String]) async throws {
        struct Body: Encodable { let order: [String] }
        let _: EmptyPayload = try await requestJSON(
            method: "PUT",
            path: "/api/agent/operator-mastery/items/order",
            body: Body(order: order)
        )
    }

    public func fetchMasteryStatus() async throws -> MasteryQueueStatus {
        try await requestJSON(method: "GET", path: "/api/agent/operator-mastery/status")
    }

    public func fetchMasteryCatalog(
        search: String = "",
        rarity: Int? = nil,
        status: String = "eligible"
    ) async throws -> MasteryCandidateListResponse {
        var params: [String] = ["status=\(status)", "limit=500"]
        let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty, let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            params.append("search=\(encoded)")
        }
        if let rarity {
            params.append("rarity=\(rarity)")
        }
        return try await requestJSON(method: "GET", path: "/api/agent/operator-mastery/catalog?\(params.joined(separator: "&"))")
    }

    public func fetchMasteryOperatorDetail(operatorId: String, declaredLevel: Int? = nil) async throws -> MasteryOperatorDetail {
        let encoded = operatorId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? operatorId
        let qs = declaredLevel.map { "?declaredLevel=\($0)" } ?? ""
        return try await requestJSON(method: "GET", path: "/api/agent/operator-mastery/operators/\(encoded)\(qs)")
    }

    public func addMasteryItems(_ items: [MasteryAddItemInput]) async throws {
        struct Body: Encodable { let items: [MasteryAddItemInput] }
        let _: EmptyPayload = try await requestJSON(method: "POST", path: "/api/agent/operator-mastery/items", body: Body(items: items))
    }

    public func updateMasteryItem(id: String, targetLevel: Int? = nil, enabled: Bool? = nil) async throws {
        struct Body: Encodable {
            let targetLevel: Int?
            let enabled: Bool?
        }
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: EmptyPayload = try await requestJSON(
            method: "PATCH",
            path: "/api/agent/operator-mastery/items/\(encoded)",
            body: Body(targetLevel: targetLevel, enabled: enabled)
        )
    }

    public func removeMasteryItem(id: String) async throws {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: EmptyPayload = try await requestJSON(method: "DELETE", path: "/api/agent/operator-mastery/items/\(encoded)")
    }

    public func retryMasteryItem(id: String) async throws -> MasteryQueueItem {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestJSON(method: "POST", path: "/api/agent/operator-mastery/items/\(encoded)/retry", body: EmptyPayload())
    }

    public func updateMasterySettings(_ settings: MasterySettings) async throws {
        let _: EmptyPayload = try await requestJSON(method: "PUT", path: "/api/agent/operator-mastery/settings", body: settings)
    }

    public func startMastery() async throws -> MasteryQueueStatus {
        struct Body: Encodable { let dryRun: Bool }
        return try await requestJSON(method: "POST", path: "/api/agent/operator-mastery/start", body: Body(dryRun: false))
    }

    public func pauseMastery() async throws -> MasteryQueueStatus {
        try await requestJSON(method: "POST", path: "/api/agent/operator-mastery/pause", body: EmptyPayload())
    }

    public func resumeMastery() async throws -> MasteryQueueStatus {
        try await requestJSON(method: "POST", path: "/api/agent/operator-mastery/resume", body: EmptyPayload())
    }

    public func stopMastery() async throws -> MasteryQueueStatus {
        try await requestJSON(method: "POST", path: "/api/agent/operator-mastery/stop", body: EmptyPayload())
    }

    public func fetchDropStatistics(days: Int = 7) async throws -> DropStatisticsResponse {
        try await requestJSON(method: "GET", path: "/api/agent/drops/statistics?days=\(days)")
    }

    public func fetchOperBoxData() async throws -> OperBoxDataResponse {
        try await requestJSON(method: "GET", path: "/api/agent/data/operbox")
    }

    public func fetchDepotData() async throws -> DepotDataResponse {
        try await requestJSON(method: "GET", path: "/api/agent/data/depot")
    }

    public func clearRecentLogs() async throws {
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/logs/recent/clear",
            body: EmptyPayload()
        )
    }

    public func cleanupLogFiles(maxSizeMB: Int = 10) async throws -> LogCleanupResult {
        struct Body: Encodable { let maxSizeMB: Int }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/logs/cleanup",
            body: Body(maxSizeMB: maxSizeMB)
        )
    }

    // MARK: - Config, Version, Notifications & Skland

    public func fetchMaaVersion() async throws -> MaaVersionInfo {
        try await requestJSON(method: "GET", path: "/api/agent/version")
    }

    public func fetchAppUpdate(force: Bool = false) async throws -> AppUpdateStatus {
        let path = force ? "/api/agent/app-update?force=1" : "/api/agent/app-update"
        return try await requestJSON(method: "GET", path: path)
    }

    public func installAppUpdate() async throws -> AppUpdateInstallResponse {
        try await requestJSON(method: "POST", path: "/api/agent/app-update/install", body: EmptyPayload())
    }

    public func fetchAppUpdateProgress() async throws -> AppUpdateProgress {
        try await requestJSON(method: "GET", path: "/api/agent/app-update/progress")
    }

    public func fetchMaaConfig(profile: String = "default") async throws -> MaaConnectionSettings {
        try await requestJSON(method: "GET", path: "/api/agent/config/maa/\(profile)")
    }

    public func saveMaaConfig(_ config: MaaConnectionSettings, profile: String = "default") async throws {
        let _: EmptyPayload = try await requestJSON(method: "POST", path: "/api/agent/config/maa/\(profile)", body: config)
    }

    public func fetchResourceSource() async throws -> ResourceSourceConfig {
        try await requestJSON(method: "GET", path: "/api/agent/config/cli/resource-source")
    }

    public func saveResourceSource(_ update: ResourceSourceUpdate) async throws -> ResourceSourceConfig {
        try await requestJSON(method: "POST", path: "/api/agent/config/cli/resource-source", body: update)
    }

    public func testMaaConnection(adbPath: String?, address: String?) async throws -> ConnectionTestResult {
        struct Body: Encodable {
            let adbPath: String?
            let address: String?
        }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/test-connection",
            body: Body(adbPath: adbPath?.isEmpty == false ? adbPath : nil, address: address?.isEmpty == false ? address : nil)
        )
    }

    public func fetchNotificationConfig() async throws -> NotificationSettingsModel {
        try await requestJSON(method: "GET", path: "/api/agent/notifications/config")
    }

    public func saveNotificationConfig(_ config: NotificationSettingsModel) async throws {
        let _: EmptyPayload = try await requestJSON(method: "POST", path: "/api/agent/notifications/config", body: config)
    }

    public func testNotificationChannel(channel: String, config: [String: JSONValue]) async throws -> NotificationTestResult {
        struct Body: Encodable {
            let channel: String
            let config: [String: JSONValue]
        }
        let resp: NotificationTestResponse = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/test-notification-channel",
            body: Body(channel: channel, config: config)
        )
        return resp.result
    }

    public func loginSkland(account: String, password: String, uid: String = "") async throws -> SklandStatus {
        struct Body: Encodable {
            let account: String
            let password: String
            let uid: String
            let accountId: String
        }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/skland/login",
            body: Body(account: account, password: password, uid: uid, accountId: "")
        )
    }

    public func saveSklandCredentials(cred: String, token: String, uid: String = "") async throws -> SklandStatus {
        struct Body: Encodable {
            let cred: String
            let token: String
            let uid: String
            let accountId: String
        }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/skland/credentials",
            body: Body(cred: cred, token: token, uid: uid, accountId: "")
        )
    }

    public func selectSklandAccount(accountId: String) async throws -> SklandStatus {
        struct Body: Encodable { let accountId: String }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/skland/select-account",
            body: Body(accountId: accountId)
        )
    }

    public func selectSklandUID(uid: String) async throws -> SklandStatus {
        struct Body: Encodable { let uid: String }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/skland/select-uid",
            body: Body(uid: uid)
        )
    }

    public func removeSklandAccount(accountId: String) async throws -> SklandStatus {
        let encoded = accountId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? accountId
        return try await requestJSON(
            method: "DELETE",
            path: "/api/agent/skland/accounts/\(encoded)"
        )
    }

    public func clearSklandCredentials() async throws {
        let _: EmptyPayload = try await requestJSON(
            method: "DELETE",
            path: "/api/agent/skland/credentials"
        )
    }

    // MARK: - Device Discovery, Component Updates, Snapshot & Clipboard

    public func discoverDevices(adbPath: String? = nil) async throws -> DeviceDiscoveryResult {
        var path = "/api/agent/actions/discover-devices"
        if let adbPath, !adbPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let encoded = adbPath.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? adbPath
            path += "?adbPath=\(encoded)"
        }
        return try await requestJSON(method: "GET", path: path)
    }

    public func fetchAutoUpdateConfig() async throws -> AutoUpdateConfig {
        try await requestJSON(method: "GET", path: "/api/agent/config/user/auto-update")
    }

    public func saveAutoUpdateConfig(_ config: AutoUpdateConfig) async throws -> String {
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/config/user/auto-update",
            body: config
        )
        struct SetupResp: Decodable {
            let success: Bool?
            let message: String?
        }
        let res: SetupResp = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/configure-auto-update",
            body: config
        )
        if config.enabled && res.success == false {
            throw LaPlumaError.serverError(statusCode: 400, message: res.message ?? "自动更新计划应用失败")
        }
        return res.message ?? (config.enabled ? "自动更新已启用（每天 \(config.time)）" : "自动更新已关闭")
    }

    public func updateMaaCore(version: String = "current") async throws -> String {
        struct Body: Encodable { let version: String }
        let raw: JSONValue = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/update-core",
            body: Body(version: version),
            longRunning: true
        )
        if case .object(let dict) = raw, let msg = dict["message"]?.stringValue, !msg.isEmpty {
            return msg
        }
        return "MaaCore 更新已完成"
    }

    public func hotUpdateMaaResources() async throws -> String {
        let raw: JSONValue = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/hot-update-resources",
            body: EmptyPayload(),
            longRunning: true
        )
        if case .object(let dict) = raw, let msg = dict["message"]?.stringValue, !msg.isEmpty {
            return msg
        }
        return "MAA 资源同步已完成"
    }

    public func cancelMaaUpdate() async throws -> String {
        let raw: JSONValue = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/cancel-update",
            body: EmptyPayload()
        )
        if case .object(let dict) = raw, let msg = dict["message"]?.stringValue, !msg.isEmpty {
            return msg
        }
        return "已请求取消更新"
    }

    public func fetchDailyOperatorQuote() async throws -> OperatorQuote {
        let req = try buildRequest(method: "GET", path: "/api/operator-quotes/daily", bodyData: nil)
        let (data, response) = try await perform(req, longRunning: false)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            return .defaultDaily
        }
        if let envelope = try? decoder.decode(APIEnvelope<OperatorQuote>.self, from: data),
           envelope.success,
           let payload = envelope.data,
           !payload.operator.isEmpty,
           !payload.quote.isEmpty {
            return payload
        }
        if let direct = try? decoder.decode(OperatorQuote.self, from: data),
           !direct.operator.isEmpty,
           !direct.quote.isEmpty {
            return direct
        }
        return .defaultDaily
    }

    public func fetchMaaUpdateProgress() async throws -> MaaUpdateProgress {
        try await requestJSON(method: "GET", path: "/api/agent/updates/progress")
    }

    public func fetchScreenFrame() async throws -> Data {
        var req = try buildRequest(method: "GET", path: "/api/agent/screen/frame", bodyData: nil)
        req.setValue("image/png,*/*", forHTTPHeaderField: "Accept")
        let (data, response) = try await perform(req, longRunning: false)
        guard let http = response as? HTTPURLResponse else {
            throw LaPlumaError.networkError("无效的 HTTP 响应")
        }
        if http.statusCode == 401 {
            throw LaPlumaError.unauthorized("请先登录 La Pluma")
        }
        guard (200..<300).contains(http.statusCode), !data.isEmpty else {
            let msg = (try? decoder.decode(APIEnvelope<EmptyPayload>.self, from: data).resolvedErrorMessage) ?? "获取快照失败 (HTTP \(http.statusCode))"
            throw LaPlumaError.serverError(statusCode: http.statusCode, message: msg)
        }
        return data
    }

    public func fetchClipboard() async throws -> String {
        let resp: ClipboardPayload = try await requestJSON(method: "GET", path: "/api/agent/clipboard")
        return resp.text
    }

    public func setClipboard(text: String, paste: Bool = true) async throws {
        struct Body: Encodable {
            let text: String
            let paste: Bool
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/clipboard",
            body: Body(text: text, paste: paste)
        )
    }

    // MARK: - Roguelike, Custom Tools, Training Planner & Auth Security

    public func fetchTaskStatus() async throws -> TaskStatusSnapshot {
        try await requestJSON(method: "GET", path: "/api/agent/tasks/status")
    }

    public func loadRoguelikeConfig() async throws -> RoguelikeUserConfigPayload {
        try await requestJSON(method: "GET", path: "/api/agent/config/user/roguelike-tasks")
    }

    public func saveRoguelikeConfig(_ config: RoguelikeUserConfigPayload) async throws {
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/config/user/roguelike-tasks",
            body: config
        )
    }

    public func runRoguelikeTask(
        command: String,
        name: String,
        type: String,
        params: [String: JSONValue]
    ) async throws {
        struct TaskConfigBody: Encodable {
            let name: String
            let type: String
            let params: [String: JSONValue]
        }
        struct RunBody: Encodable {
            let command: String
            let args: [String]
            let taskConfig: TaskConfigBody
            let taskName: String
            let taskType: String
            let waitForCompletion: Bool
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/run-task",
            body: RunBody(
                command: command,
                args: [],
                taskConfig: TaskConfigBody(name: name, type: type, params: params),
                taskName: name,
                taskType: command,
                waitForCompletion: false
            )
        )
    }

    public func listCustomTools() async throws -> [CustomToolInfo] {
        let resp: CustomToolsListResponse = try await requestJSON(method: "GET", path: "/api/agent/custom-tools")
        return resp.tools
    }

    public func runCustomTool(toolId: String, params: [String: JSONValue] = [:], dryRun: Bool = false) async throws -> JSONValue {
        struct ToolBody: Encodable {
            let toolId: String
            let params: [String: JSONValue]
            let dryRun: Bool
            let waitForCompletion: Bool
        }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/run-custom-tool",
            body: ToolBody(toolId: toolId, params: params, dryRun: dryRun, waitForCompletion: false)
        )
    }

    public func runDepotRecognition() async throws {
        struct TaskConfigBody: Encodable {
            let name: String
            let type: String
            let params: [String: Bool]
        }
        struct RunBody: Encodable {
            let command: String
            let args: [String]
            let taskConfig: TaskConfigBody
            let taskName: String
            let taskType: String
            let waitForCompletion: Bool
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/run-task",
            body: RunBody(
                command: "depot",
                args: [],
                taskConfig: TaskConfigBody(name: "仓库识别", type: "Depot", params: ["enable": true]),
                taskName: "仓库识别",
                taskType: "statistics",
                waitForCompletion: true
            ),
            longRunning: true
        )
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/depot-recognition",
            body: EmptyPayload()
        )
    }

    public func runOperBoxRecognition() async throws {
        struct TaskConfigBody: Encodable {
            let name: String
            let type: String
            let params: [String: Bool]
        }
        struct RunBody: Encodable {
            let command: String
            let args: [String]
            let taskConfig: TaskConfigBody
            let taskName: String
            let taskType: String
            let waitForCompletion: Bool
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/run-task",
            body: RunBody(
                command: "operbox",
                args: [],
                taskConfig: TaskConfigBody(name: "干员识别", type: "OperBox", params: ["enable": true]),
                taskName: "干员识别",
                taskType: "statistics",
                waitForCompletion: true
            ),
            longRunning: true
        )
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/operbox-recognition",
            body: EmptyPayload()
        )
    }

    public func fetchTrainingOperators(status: String = "trainable", rarity: Int? = nil) async throws -> [TrainingOperatorCandidate] {
        var qs = "status=\(status)"
        if let rarity { qs += "&rarity=\(rarity)" }
        let resp: TrainingOperatorsListResponse = try await requestJSON(method: "GET", path: "/api/agent/training/operators?\(qs)")
        return resp.operators
    }

    public func addToTrainingQueue(operatorId: String, currentElite: Int = 0, targetElite: Int = 2) async throws {
        struct AddBody: Encodable {
            let operatorId: String
            let currentElite: Int
            let targetElite: Int
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/agent/training/queue",
            body: AddBody(operatorId: operatorId, currentElite: currentElite, targetElite: targetElite)
        )
    }

    public func generateTrainingPlan(mode: String = "current") async throws -> TrainingPlanResponse {
        struct PlanBody: Encodable { let mode: String }
        return try await requestJSON(method: "POST", path: "/api/agent/training/plan", body: PlanBody(mode: mode))
    }

    public func applyTrainingPlan(
        _ plan: TrainingPlanResponse,
        settings: TrainingAutomationSettings? = nil
    ) async throws -> ApplyTrainingPlanResponse {
        struct ApplyBody: Encodable {
            let plan: TrainingPlanResponse
            let settings: TrainingAutomationSettings?
        }
        return try await requestJSON(
            method: "POST",
            path: "/api/agent/actions/apply-training-plan",
            body: ApplyBody(plan: plan, settings: settings)
        )
    }

    public func fetchAuthSessions() async throws -> [AuthSessionInfo] {
        let resp: AuthSessionsResponse = try await requestJSON(method: "GET", path: "/api/auth/sessions")
        return resp.sessions
    }

    public func revokeAuthSession(id: String) async throws {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: EmptyPayload = try await requestJSON(method: "DELETE", path: "/api/auth/sessions/\(encoded)")
    }

    public func revokeOtherSessions() async throws {
        let _: EmptyPayload = try await requestJSON(method: "POST", path: "/api/auth/sessions/revoke-others", body: EmptyPayload())
    }

    public func fetchAuthTokens() async throws -> [AuthPATInfo] {
        let resp: AuthTokensResponse = try await requestJSON(method: "GET", path: "/api/auth/tokens")
        return resp.tokens
    }

    public func createAuthToken(name: String, expiresInDays: Int? = 90) async throws -> AuthPATIssued {
        struct Body: Encodable {
            let name: String
            let expiresInDays: Int?
        }
        return try await requestJSON(method: "POST", path: "/api/auth/tokens", body: Body(name: name, expiresInDays: expiresInDays))
    }

    public func revokeAuthToken(id: String) async throws {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: EmptyPayload = try await requestJSON(method: "DELETE", path: "/api/auth/tokens/\(encoded)")
    }

    public func changeAuthPassword(currentPassword: String, newPassword: String) async throws {
        struct Body: Encodable {
            let currentPassword: String
            let newPassword: String
        }
        let _: EmptyPayload = try await requestJSON(
            method: "POST",
            path: "/api/auth/password",
            body: Body(currentPassword: currentPassword, newPassword: newPassword)
        )
    }

    public func updateAuthProfile(displayName: String, username: String) async throws -> AuthUser {
        struct Body: Encodable {
            let displayName: String
            let username: String
        }
        let resp: AuthUserEnvelope = try await requestJSON(
            method: "PATCH",
            path: "/api/auth/profile",
            body: Body(displayName: displayName, username: username)
        )
        return resp.user
    }

    public func fetchAuthAuditLogs(limit: Int = 30) async throws -> [AuthAuditEvent] {
        let resp: AuthAuditResponse = try await requestJSON(
            method: "GET",
            path: "/api/auth/audit?limit=\(max(1, limit))"
        )
        return resp.events
    }

    public func fetchAuthUsers() async throws -> [AuthUser] {
        let resp: AuthUsersResponse = try await requestJSON(method: "GET", path: "/api/auth/users")
        return resp.users
    }

    public func createAuthUser(
        username: String,
        displayName: String,
        password: String,
        role: String = "member"
    ) async throws -> AuthUser {
        struct Body: Encodable {
            let username: String
            let displayName: String
            let password: String
            let role: String
        }
        let resp: AuthUserEnvelope = try await requestJSON(
            method: "POST",
            path: "/api/auth/users",
            body: Body(username: username, displayName: displayName, password: password, role: role)
        )
        return resp.user
    }

    public func updateAuthUser(
        id: String,
        displayName: String? = nil,
        role: String? = nil,
        disabled: Bool? = nil,
        password: String? = nil
    ) async throws -> AuthUser {
        struct Body: Encodable {
            let displayName: String?
            let role: String?
            let disabled: Bool?
            let password: String?
        }
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let resp: AuthUserEnvelope = try await requestJSON(
            method: "PATCH",
            path: "/api/auth/users/\(encoded)",
            body: Body(displayName: displayName, role: role, disabled: disabled, password: password)
        )
        return resp.user
    }

    public func deleteAuthUser(id: String) async throws {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: EmptyPayload = try await requestJSON(method: "DELETE", path: "/api/auth/users/\(encoded)")
    }

    // MARK: - Internal Transport

    private func requestJSON<Response: Decodable & Sendable>(
        method: String,
        path: String,
        longRunning: Bool = false
    ) async throws -> Response {
        let req = try buildRequest(method: method, path: path, bodyData: nil)
        return try await executeAndDecode(req, longRunning: longRunning)
    }

    private func requestJSON<Body: Encodable, Response: Decodable & Sendable>(
        method: String,
        path: String,
        body: Body,
        longRunning: Bool = false
    ) async throws -> Response {
        let data = try encoder.encode(body)
        let req = try buildRequest(method: method, path: path, bodyData: data)
        return try await executeAndDecode(req, longRunning: longRunning)
    }

    private func buildRequest(method: String, path: String, bodyData: Data?) throws -> URLRequest {
        let normalizedPath = path.hasPrefix("/") ? path : "/\(path)"
        guard let url = URL(string: baseURL.absoluteString + normalizedPath) else {
            throw LaPlumaError.invalidServerURL(baseURL.absoluteString + normalizedPath)
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(Self.defaultUserAgent, forHTTPHeaderField: "User-Agent")
        if let bodyData {
            req.httpBody = bodyData
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if let token = bearerToken, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            req.setValue(token, forHTTPHeaderField: "X-La-Pluma-Token")
        }
        if ["POST", "PUT", "PATCH", "DELETE"].contains(method.uppercased()) {
            let csrf = resolvedCSRFToken()
            if !csrf.isEmpty {
                req.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
            }
        }
        return req
    }

    private func resolvedCSRFToken() -> String {
        if let csrfToken, !csrfToken.isEmpty { return csrfToken }
        if let cookie = (cookieStorage.cookies(for: baseURL) ?? []).first(where: { $0.name == "la_pluma_csrf" }) {
            return cookie.value
        }
        return ""
    }

    private func perform(_ request: URLRequest, longRunning: Bool = false) async throws -> (Data, URLResponse) {
        do {
            let activeSession = longRunning ? longRunningSession : session
            return try await activeSession.data(for: request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw LaPlumaError.networkError(error.localizedDescription)
        }
    }

    private func executeAndDecode<Response: Decodable & Sendable>(
        _ request: URLRequest,
        longRunning: Bool = false
    ) async throws -> Response {
        let (data, response) = try await perform(request, longRunning: longRunning)
        guard let http = response as? HTTPURLResponse else {
            throw LaPlumaError.networkError("无效的 HTTP 响应")
        }
        if let fields = http.allHeaderFields as? [String: String], let url = http.url {
            let cookies = HTTPCookie.cookies(withResponseHeaderFields: fields, for: url)
            for c in cookies {
                cookieStorage.setCookie(c)
                if c.name == "la_pluma_csrf", !c.value.isEmpty {
                    csrfToken = c.value
                }
            }
        }

        if http.statusCode == 401 {
            let msg = (try? decoder.decode(APIEnvelope<EmptyPayload>.self, from: data).resolvedErrorMessage) ?? "请先登录 La Pluma"
            throw LaPlumaError.unauthorized(msg)
        }

        guard (200..<300).contains(http.statusCode) else {
            let msg = (try? decoder.decode(APIEnvelope<EmptyPayload>.self, from: data).resolvedErrorMessage) ?? "请求失败 (HTTP \(http.statusCode))"
            throw LaPlumaError.serverError(statusCode: http.statusCode, message: msg)
        }

        if Response.self == EmptyPayload.self, let empty = EmptyPayload() as? Response {
            return empty
        }

        do {
            let envelope = try decoder.decode(APIEnvelope<Response>.self, from: data)
            if !envelope.success {
                throw LaPlumaError.serverError(statusCode: http.statusCode, message: envelope.resolvedErrorMessage)
            }
            if let payload = envelope.data {
                return payload
            }
            throw LaPlumaError.decodingError("响应缺少 data 字段")
        } catch let err as LaPlumaError {
            throw err
        } catch {
            throw LaPlumaError.decodingError(error.localizedDescription)
        }
    }
}
