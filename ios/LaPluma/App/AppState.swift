import Foundation
import LaPlumaCore
import Observation
import SwiftUI
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

@MainActor
@Observable
final class AppState {
    private static let serverURLKey = "la_pluma_server_url"
    private static let themeKey = "la_pluma_theme_pref"
    private static let patAccount = "la_pluma_pat"
    private static let fallbackBaseURL: URL = {
        guard let url = URL(string: "http://127.0.0.1:32123") else {
            fatalError("Invalid hardcoded fallback server URL")
        }
        return url
    }()

    var serverURLString: String
    var themePreference: AppThemePreference {
        didSet {
            UserDefaults.standard.set(themePreference.rawValue, forKey: Self.themeKey)
            applyPlatformAppearance()
        }
    }
    var selectedTab: AppTab = .dashboard
    var activeMoreDestination: MoreDestination = .roguelike
    var pendingMoreDestination: MoreDestination?
    var pendingCombatActivityPrefill = false
    var pendingConfigSection: String?
    var pendingTrainingMode: String?
    var showSklandBindSheet = false

    var isBootstrapping = true
    var isAuthenticated = false
    var currentUser: AuthUser?
    var serviceOnline = true

    var snapshot = DashboardSnapshot()
    var lastMasteryOutcome: MasteryOutcome?
    var lastSnapshotUpdatedAt: Date = .now
    var isRefreshingDashboard = false
    var isSyncingSkland = false
    var isStartingFlow = false
    var toastMessage: String?
    var toastIsError = false
    var sanityClock: Date = .now
    var appUpdateStatus: AppUpdateStatus?
    var dailyOperatorQuote: OperatorQuote = .defaultDaily
    var showUpdateSheet = false
    var isDesktopSidebarVisible = true
    #if os(macOS)
    struct MasteryPickerPresentation: Identifiable {
        let candidate: MasteryCandidate
        let queuedItems: [MasteryQueueItem]
        let onAdded: @MainActor () -> Void
        var id: String { candidate.id }
    }
    var macMasteryPicker: MasteryPickerPresentation?
    #endif

    let client: LaPlumaClient
    let previewSession = WebRTCPreviewSession()
    private var pollTask: Task<Void, Never>?
    private var clockTask: Task<Void, Never>?
    private var lastAutoSklandSyncAt: Date?
    private var sawMasteryRunning = false

    init() {
        #if os(macOS)
        let defaultURL = "http://127.0.0.1:32123"
        #else
        let defaultURL = "http://mps.sgponte:32123"
        #endif
        let savedURL = UserDefaults.standard.string(forKey: Self.serverURLKey) ?? defaultURL
        let savedTheme = AppThemePreference(rawValue: UserDefaults.standard.string(forKey: Self.themeKey) ?? "") ?? .system
        self.serverURLString = savedURL
        self.themePreference = savedTheme

        let initialURL = ServerURLNormalizer.normalize(savedURL) ?? Self.fallbackBaseURL
        let savedPAT = KeychainHelper.read(account: Self.patAccount)
        self.client = LaPlumaClient(baseURL: initialURL, bearerToken: savedPAT)
    }

    var activeDesktopNav: DesktopNavItem {
        get {
            switch selectedTab {
            case .dashboard: return .dashboard
            case .automation: return .automation
            case .combat: return .combat
            case .config: return .config
            case .more:
                switch activeMoreDestination {
                case .roguelike: return .roguelike
                case .training: return .training
                case .tools: return .tools
                case .logs: return .logs
                case .statistics: return .statistics
                case .security: return .security
                }
            }
        }
        set {
            switch newValue {
            case .dashboard:
                selectedTab = .dashboard
            case .automation:
                selectedTab = .automation
            case .combat:
                selectedTab = .combat
            case .config:
                selectedTab = .config
            case .roguelike:
                activeMoreDestination = .roguelike
                selectedTab = .more
            case .training:
                activeMoreDestination = .training
                selectedTab = .more
            case .tools:
                activeMoreDestination = .tools
                selectedTab = .more
            case .logs:
                activeMoreDestination = .logs
                selectedTab = .more
            case .statistics:
                activeMoreDestination = .statistics
                selectedTab = .more
            case .security:
                #if os(macOS)
                pendingConfigSection = "system"
                selectedTab = .config
                #else
                activeMoreDestination = .security
                selectedTab = .more
                #endif
            }
        }
    }

    var preferredColorScheme: ColorScheme? {
        switch themePreference {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    func applyPlatformAppearance() {
        #if os(macOS)
        guard let app = NSApp else { return }
        let target: NSAppearance? = switch themePreference {
        case .system: nil
        case .light: NSAppearance(named: .aqua)
        case .dark: NSAppearance(named: .darkAqua)
        }
        app.appearance = target
        for window in app.windows {
            // Let every window inherit NSApp.appearance so switching back to
            // `.system` (nil) never stays pinned to a prior light/dark override.
            window.appearance = nil
        }
        #elseif os(iOS)
        let style: UIUserInterfaceStyle = switch themePreference {
        case .system: .unspecified
        case .light: .light
        case .dark: .dark
        }
        for scene in UIApplication.shared.connectedScenes {
            guard let windowScene = scene as? UIWindowScene else { continue }
            for window in windowScene.windows {
                window.overrideUserInterfaceStyle = style
            }
        }
        #endif
    }

    var baseURL: URL {
        ServerURLNormalizer.normalize(serverURLString) ?? Self.fallbackBaseURL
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
                Task { await refreshAppUpdate(force: false) }
                Task { await refreshDailyOperatorQuote() }
            }
        } catch {
            serviceOnline = false
            isAuthenticated = false
        }
    }

    func switchServerURL(_ rawURL: String) async {
        guard let normalized = ServerURLNormalizer.normalize(rawURL) else { return }
        stopBackgroundLoops()
        previewSession.stop(alsoStopServer: false)
        serverURLString = normalized.absoluteString
        UserDefaults.standard.set(serverURLString, forKey: Self.serverURLKey)
        await bootstrap()
    }

    func refreshDailyOperatorQuote() async {
        if let fetched = try? await client.fetchDailyOperatorQuote(),
           !fetched.operator.isEmpty,
           !fetched.quote.isEmpty {
            dailyOperatorQuote = fetched
        }
    }

    func refreshAppUpdate(force: Bool = false) async {
        do {
            let status = try await client.fetchAppUpdate(force: force)
            appUpdateStatus = status
        } catch {
            if force {
                showToast("检查更新失败：\(error.localizedDescription)", isError: true)
            }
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
        lastMasteryOutcome = nil
        sawMasteryRunning = false
    }

    func refreshDashboardIfStale(minAge: TimeInterval = 5) async {
        guard isAuthenticated else { return }
        if Date.now.timeIntervalSince(lastSnapshotUpdatedAt) >= minAge {
            await refreshDashboard(forceSklandSync: false)
        }
    }

    // MARK: - Dashboard Operations

    func refreshDashboard(forceSklandSync: Bool = false) async {
        guard !isRefreshingDashboard else { return }
        isRefreshingDashboard = true
        defer { isRefreshingDashboard = false }
        do {
            let previousMasteryStatus = snapshot.mastery?.campaign.status
            let fetched = try await client.fetchDashboardSnapshot()
            if snapshot != fetched {
                snapshot = fetched
            }
            updateMasteryOutcome(previousStatus: previousMasteryStatus, next: fetched.mastery)
            let now: Date = .now
            lastSnapshotUpdatedAt = now
            sanityClock = now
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
        (try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(raw, strategy: .iso8601))
    }

    func syncSkland(silent: Bool = false) async {
        guard !isSyncingSkland else { return }
        isSyncingSkland = true
        defer { isSyncingSkland = false }
        do {
            let updated = try await client.syncSkland()
            snapshot.skland = updated
            sanityClock = .now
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
            sanityClock = .now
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
            sanityClock = .now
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

    func openTraining(mode: String? = nil) {
        if let mode {
            pendingTrainingMode = mode
        }
        openMore(.training)
    }

    func openFeedTarget(_ target: DashboardFeedTarget) {
        switch target {
        case .drops:
            openMore(.statistics)
        case .combat:
            selectedTab = .combat
        case .automation:
            selectedTab = .automation
        case .training:
            openTraining(mode: "mastery")
        case .roguelike:
            openMore(.roguelike)
        }
    }

    private func updateMasteryOutcome(previousStatus: String?, next: MasteryQueueStatus?) {
        guard let next else { return }
        let status = next.campaign.status
        if status == "running" {
            sawMasteryRunning = true
            return
        }
        guard sawMasteryRunning, previousStatus == "running" else { return }
        let settledMessage: String? = switch status {
        case "completed": "所有专精目标已处理完成"
        case "blocked": next.campaign.pausedReason ?? "专精队列需要人工处理"
        case "interrupted": "服务重启，专精状态需要复核"
        default: nil
        }
        if ["idle", "paused", "blocked", "completed", "interrupted"].contains(status) {
            sawMasteryRunning = false
        }
        if let settledMessage {
            lastMasteryOutcome = MasteryOutcome(status: status, at: .now, message: settledMessage)
        }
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

    // MARK: - Background Polling Loops

    private func startBackgroundLoops() {
        stopBackgroundLoops()
        clockTask = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(30)) } catch { break }
                self?.sanityClock = .now
            }
        }
        pollTask = Task { [weak self] in
            var lastStatsFetch = Date.distantPast
            while !Task.isCancelled {
                let interval: Duration = (self?.isFlowRunning == true) ? .seconds(2) : .seconds(15)
                do { try await Task.sleep(for: interval) } catch { break }
                guard let self, self.isAuthenticated else { continue }
                if let (run, exec) = try? await self.client.pollLiveRun() {
                    let wasRunning = self.isFlowRunning
                    if self.snapshot.currentRun != run {
                        self.snapshot.currentRun = run
                    }
                    if self.snapshot.execution != exec {
                        self.snapshot.execution = exec
                    }
                    self.serviceOnline = true
                    if wasRunning && !self.isFlowRunning {
                        await self.refreshDashboard(forceSklandSync: true)
                    }
                }
                let now: Date = .now
                if now.timeIntervalSince(lastStatsFetch) >= 15 {
                    lastStatsFetch = now
                    if let stats = try? await self.client.fetchDeviceStats(), self.snapshot.deviceStats != stats {
                        self.snapshot.deviceStats = stats
                    }
                }
                // Keep training/mastery/module summary and dashboard cards in sync with
                // external edits (WebUI, iOS, Agent API) even when no flow is running.
                if now.timeIntervalSince(self.lastSnapshotUpdatedAt) >= 30 {
                    await self.refreshDashboard(forceSklandSync: false)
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
