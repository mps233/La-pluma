import Foundation
import LaPlumaCore
import Observation
import SwiftUI

public enum AppThemePreference: String, CaseIterable, Identifiable, Sendable {
    case system
    case light
    case dark

    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .system: return "跟随系统"
        case .light: return "浅色"
        case .dark: return "深色"
        }
    }
    public var iconName: String {
        switch self {
        case .system: return "iphone"
        case .light: return "sun.max"
        case .dark: return "moon.stars"
        }
    }
}

public enum AppTab: String, Hashable, Sendable {
    case dashboard
    case automation
    case combat
    case config
    case more
}

public enum MoreDestination: String, Hashable, Sendable, Identifiable {
    public var id: String { rawValue }
    case training
    case logs
    case statistics
    case roguelike
    case tools
    case security

    public init?(routePath: String) {
        switch routePath {
        case "/app/training", "training": self = .training
        case "/app/logs", "logs": self = .logs
        case "/app/statistics", "statistics": self = .statistics
        case "/app/roguelike", "roguelike": self = .roguelike
        case "/app/tools", "tools": self = .tools
        case "/app/security", "security": self = .security
        default: return nil
        }
    }
}

@MainActor
@Observable
final class AppState {
    private static let serverURLKey = "la_pluma_server_url"
    private static let themeKey = "la_pluma_theme_pref"
    private static let patAccount = "la_pluma_pat"

    var serverURLString: String
    var themePreference: AppThemePreference {
        didSet { UserDefaults.standard.set(themePreference.rawValue, forKey: Self.themeKey) }
    }
    var selectedTab: AppTab = .dashboard
    var activeMoreDestination: MoreDestination = .roguelike
    var pendingMoreDestination: MoreDestination?
    var pendingCombatActivityPrefill = false

    var isBootstrapping = true
    var isAuthenticated = false
    var currentUser: AuthUser?
    var serviceOnline = true

    var snapshot = DashboardSnapshot()
    var isRefreshingDashboard = false
    var isSyncingSkland = false
    var isStartingFlow = false
    var toastMessage: String?
    var toastIsError = false
    var sanityClock = Date()

    let client: LaPlumaClient
    let previewSession = WebRTCPreviewSession()
    private var pollTask: Task<Void, Never>?
    private var clockTask: Task<Void, Never>?
    private var lastAutoSklandSyncAt: Date?

    init() {
        let savedURL = UserDefaults.standard.string(forKey: Self.serverURLKey) ?? "http://mps.sgponte:32123"
        let savedTheme = AppThemePreference(rawValue: UserDefaults.standard.string(forKey: Self.themeKey) ?? "") ?? .system
        self.serverURLString = savedURL
        self.themePreference = savedTheme

        let initialURL = ServerURLNormalizer.normalize(savedURL) ?? URL(string: "http://127.0.0.1:32123")!
        let savedPAT = KeychainHelper.read(account: Self.patAccount)
        self.client = LaPlumaClient(baseURL: initialURL, bearerToken: savedPAT)
    }

    var preferredColorScheme: ColorScheme? {
        switch themePreference {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    var baseURL: URL {
        ServerURLNormalizer.normalize(serverURLString) ?? URL(string: "http://127.0.0.1:32123")!
    }

    var liveSanity: LiveSanityReading? {
        guard snapshot.skland.configured else { return nil }
        return SanityCalculator.compute(from: snapshot.skland.sanity, now: sanityClock)
    }

    var isFlowRunning: Bool {
        snapshot.execution.isRunning || (snapshot.currentRun.isRunning == true) || (snapshot.currentRun.run?.isActive == true)
    }

    var isMasteryRunning: Bool {
        serviceOnline && (snapshot.mastery?.isRunning == true)
    }

    var runningTaskTitle: String {
        let raw = snapshot.currentRun.run?.progress?.currentTask
            ?? snapshot.execution.currentTask
            ?? snapshot.currentRun.currentTask
            ?? snapshot.currentRun.taskName
            ?? ""
        let normalized = DashboardFormatter.normalizeFlowTaskTitle(raw, compact: true)
        return normalized.isEmpty ? "流程执行中" : normalized
    }

    var runningStepProgress: String {
        let runProg = snapshot.currentRun.run?.progress
        let step: Int? = if let s = runProg?.currentStep, s > 0 {
            s
        } else if let es = snapshot.execution.currentStep, es >= 0 {
            es + 1
        } else {
            nil
        }
        let total = runProg?.totalSteps ?? snapshot.execution.totalSteps
        return DashboardFormatter.formatRunningProgress(
            step: step,
            total: total,
            message: runProg?.message ?? snapshot.execution.message
        )
    }

    // MARK: - Lifecycle

    func bootstrap() async {
        isBootstrapping = true
        defer { isBootstrapping = false }

        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        if let demoURL = env["LAPLUMA_DEMO_URL"], !demoURL.isEmpty {
            serverURLString = demoURL
            if let tabRaw = env["LAPLUMA_DEMO_TAB"], let tab = AppTab(rawValue: tabRaw) {
                selectedTab = tab
            }
            if let route = env["LAPLUMA_DEMO_ROUTE"], let dest = MoreDestination(routePath: route) {
                pendingMoreDestination = dest
            }
            if let normalized = ServerURLNormalizer.normalize(demoURL) {
                await client.configure(baseURL: normalized, bearerToken: env["LAPLUMA_DEMO_TOKEN"])
            }
        }
        #endif

        guard let normalized = ServerURLNormalizer.normalize(serverURLString) else {
            isAuthenticated = false
            return
        }
        #if DEBUG
        let token = ProcessInfo.processInfo.environment["LAPLUMA_DEMO_TOKEN"] ?? KeychainHelper.read(account: Self.patAccount)
        #else
        let token = KeychainHelper.read(account: Self.patAccount)
        #endif
        await client.configure(baseURL: normalized, bearerToken: token)
        do {
            let status = try await client.authStatus()
            serviceOnline = true
            isAuthenticated = status.authenticated
            currentUser = status.user
            if isAuthenticated {
                startBackgroundLoops()
                await refreshDashboard()
            }
        } catch {
            serviceOnline = false
            isAuthenticated = false
        }
    }

    func connectWithPassword(serverRaw: String, username: String, password: String) async throws {
        guard let url = ServerURLNormalizer.normalize(serverRaw) else {
            throw LaPlumaError.invalidServerURL(serverRaw)
        }
        serverURLString = url.absoluteString
        UserDefaults.standard.set(serverURLString, forKey: Self.serverURLKey)
        KeychainHelper.delete(account: Self.patAccount)
        await client.configure(baseURL: url, bearerToken: nil)

        let status = try await client.login(username: username, password: password)
        serviceOnline = true
        isAuthenticated = status.authenticated
        currentUser = status.user
        startBackgroundLoops()
        await refreshDashboard()
    }

    func connectWithToken(serverRaw: String, token: String) async throws {
        guard let url = ServerURLNormalizer.normalize(serverRaw) else {
            throw LaPlumaError.invalidServerURL(serverRaw)
        }
        let cleanToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanToken.isEmpty else {
            throw LaPlumaError.unauthorized("请输入访问令牌")
        }
        serverURLString = url.absoluteString
        UserDefaults.standard.set(serverURLString, forKey: Self.serverURLKey)
        await client.configure(baseURL: url, bearerToken: cleanToken)

        let status = try await client.authStatus()
        guard status.authenticated else {
            throw LaPlumaError.unauthorized("令牌无效或已过期")
        }
        KeychainHelper.save(cleanToken, account: Self.patAccount)
        serviceOnline = true
        isAuthenticated = true
        currentUser = status.user
        startBackgroundLoops()
        await refreshDashboard()
    }

    func logout() async {
        stopBackgroundLoops()
        previewSession.stop(alsoStopServer: false)
        await client.logout()
        KeychainHelper.delete(account: Self.patAccount)
        isAuthenticated = false
        currentUser = nil
        snapshot = DashboardSnapshot()
    }

    // MARK: - Dashboard Operations

    func refreshDashboard(forceSklandSync: Bool = false) async {
        guard !isRefreshingDashboard else { return }
        isRefreshingDashboard = true
        defer { isRefreshingDashboard = false }
        do {
            snapshot = try await client.fetchDashboardSnapshot()
            sanityClock = Date()
            serviceOnline = true
            if snapshot.skland.configured {
                if forceSklandSync {
                    await syncSkland(silent: true)
                } else if shouldAutoSyncSkland(now: sanityClock) {
                    lastAutoSklandSyncAt = sanityClock
                    Task { [weak self] in
                        await self?.syncSkland(silent: true)
                    }
                }
            }
        } catch let err as LaPlumaError {
            if case .unauthorized = err {
                isAuthenticated = false
                stopBackgroundLoops()
            } else {
                serviceOnline = false
            }
        } catch {
            serviceOnline = false
        }
    }

    private func shouldAutoSyncSkland(now: Date) -> Bool {
        if let lastAttempt = lastAutoSklandSyncAt, now.timeIntervalSince(lastAttempt) < 90 {
            return false
        }
        let stamp = snapshot.skland.lastSyncedAt ?? snapshot.skland.sanity?.reportAt
        guard let stamp, let syncedDate = Self.parseISO8601(stamp) else {
            return true
        }
        let age = now.timeIntervalSince(syncedDate)
        if age >= 180 {
            return true
        }
        if liveSanity?.isFull == true && age >= 60 {
            return true
        }
        return false
    }

    private static func parseISO8601(_ raw: String) -> Date? {
        let withFrac = ISO8601DateFormatter()
        withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = withFrac.date(from: raw) { return d }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: raw)
    }

    func syncSkland(silent: Bool = false) async {
        guard !isSyncingSkland else { return }
        isSyncingSkland = true
        defer { isSyncingSkland = false }
        do {
            let updated = try await client.syncSkland()
            snapshot.skland = updated
            sanityClock = Date()
            lastAutoSklandSyncAt = sanityClock
            if !silent {
                showToast("森空岛理智已同步")
            }
        } catch {
            if !silent {
                showToast(error.localizedDescription, isError: true)
            }
        }
    }

    func switchSklandAccount(accountId: String) async {
        guard !isSyncingSkland else { return }
        isSyncingSkland = true
        defer { isSyncingSkland = false }
        do {
            let updated = try await client.selectSklandAccount(accountId: accountId)
            snapshot.skland = updated
            sanityClock = Date()
            lastAutoSklandSyncAt = sanityClock
            showToast("已切换森空岛账号：\(updated.nickname ?? updated.uid ?? accountId)")
        } catch {
            showToast(error.localizedDescription, isError: true)
        }
    }

    func switchSklandUID(uid: String) async {
        guard !isSyncingSkland else { return }
        isSyncingSkland = true
        defer { isSyncingSkland = false }
        do {
            let updated = try await client.selectSklandUID(uid: uid)
            snapshot.skland = updated
            sanityClock = Date()
            lastAutoSklandSyncAt = sanityClock
            showToast("已切换森空岛角色：\(updated.nickname ?? uid)")
        } catch {
            showToast(error.localizedDescription, isError: true)
        }
    }

    func updateCurrentUser(_ user: AuthUser) {
        currentUser = user
    }

    func startTodayFlow() async {
        guard !isStartingFlow else { return }
        isStartingFlow = true
        defer { isStartingFlow = false }
        do {
            try await client.startTodayFlow()
            await refreshDashboard()
        } catch {
            showToast(error.localizedDescription, isError: true)
        }
    }

    func stopCurrentTask() async {
        do {
            try await client.stopTask(runId: snapshot.currentRun.run?.runId)
            showToast("已发送停止指令")
            await refreshDashboard()
        } catch {
            showToast(error.localizedDescription, isError: true)
        }
    }

    func openMore(_ destination: MoreDestination) {
        activeMoreDestination = destination
        selectedTab = .more
    }

    func showToast(_ message: String, isError: Bool = false) {
        toastMessage = message
        toastIsError = isError
        Task {
            try? await Task.sleep(for: .seconds(2.6))
            if toastMessage == message {
                toastMessage = nil
            }
        }
    }

    func cycleTheme() {
        switch themePreference {
        case .system: themePreference = .dark
        case .dark: themePreference = .light
        case .light: themePreference = .system
        }
    }

    // MARK: - Background Polling Loops

    private func startBackgroundLoops() {
        stopBackgroundLoops()
        clockTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                self?.sanityClock = Date()
            }
        }
        pollTask = Task { [weak self] in
            var lastStatsFetch = Date.distantPast
            while !Task.isCancelled {
                let interval: Duration = (self?.isFlowRunning == true) ? .seconds(2) : .seconds(15)
                try? await Task.sleep(for: interval)
                guard let self, self.isAuthenticated else { continue }
                if let (run, exec) = try? await self.client.pollLiveRun() {
                    let wasRunning = self.isFlowRunning
                    self.snapshot.currentRun = run
                    self.snapshot.execution = exec
                    self.serviceOnline = true
                    if wasRunning && !self.isFlowRunning {
                        await self.refreshDashboard(forceSklandSync: true)
                    }
                }
                let now = Date()
                if now.timeIntervalSince(lastStatsFetch) >= 15 {
                    lastStatsFetch = now
                    if let stats = try? await self.client.fetchDeviceStats() {
                        self.snapshot.deviceStats = stats
                    }
                }
            }
        }
    }

    private func stopBackgroundLoops() {
        pollTask?.cancel()
        pollTask = nil
        clockTask?.cancel()
        clockTask = nil
    }
}
