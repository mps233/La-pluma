#if os(macOS)
import Foundation
import Observation
import os

@MainActor
@Observable
final class LocalBackendManager {
    private static let logger = Logger(subsystem: "com.miaopasi.la-pluma", category: "LocalBackend")
    private static let modeKey = "la_pluma_mac_connection_mode"
    private static let lanAccessKey = "la_pluma_mac_lan_access"
    private static let localPortKey = "la_pluma_mac_local_port"

    var connectionMode: MacConnectionMode {
        didSet { UserDefaults.standard.set(connectionMode.rawValue, forKey: Self.modeKey) }
    }

    var lanAccessEnabled: Bool {
        didSet { UserDefaults.standard.set(lanAccessEnabled, forKey: Self.lanAccessKey) }
    }

    var localPort: Int {
        didSet { UserDefaults.standard.set(localPort, forKey: Self.localPortKey) }
    }

    var state: LocalBackendState = .stopped
    var helperPID: Int32?
    var lastError: String?

    private var process: Process?
    private var isStopping = false
    private var rapidRestartCount = 0
    private var lastLaunchAt: Date?

    init() {
        let savedMode = MacConnectionMode(rawValue: UserDefaults.standard.string(forKey: Self.modeKey) ?? "") ?? .local
        let savedLAN = UserDefaults.standard.bool(forKey: Self.lanAccessKey)
        let savedPort = UserDefaults.standard.integer(forKey: Self.localPortKey)
        self.connectionMode = savedMode
        self.lanAccessEnabled = savedLAN
        self.localPort = (1024...65535).contains(savedPort) ? savedPort : 32123
    }

    var localBaseURLString: String {
        "http://127.0.0.1:\(localPort)"
    }

    var bindHost: String {
        lanAccessEnabled ? "0.0.0.0" : "127.0.0.1"
    }

    var helperExecutableURL: URL? {
        if let envPath = ProcessInfo.processInfo.environment["LA_PLUMA_HELPER_PATH"],
           !envPath.isEmpty,
           FileManager.default.isExecutableFile(atPath: envPath)
        {
            return URL(filePath: envPath)
        }
        let bundled = Bundle.main.bundleURL.appending(path: "Contents/Helpers/la-pluma-server")
        if FileManager.default.isExecutableFile(atPath: bundled.path) {
            return bundled
        }
        return nil
    }

    func startIfNeeded() async -> Bool {
        guard connectionMode == .local else {
            await stopAsync()
            return true
        }

        if let proc = process, proc.isRunning, await checkHealth() {
            state = .running
            lastError = nil
            return true
        }

        // If an external local backend is already listening (e.g. Xcode dev run), reuse it if no helper is bundled.
        if helperExecutableURL == nil {
            if await checkHealth() {
                state = .running
                lastError = nil
                return true
            }
            let msg = "未找到内嵌服务程序 (Contents/Helpers/la-pluma-server)"
            state = .failed(msg)
            lastError = msg
            return false
        }

        // If port is already serving a healthy La Pluma server, adopt it without spawning a conflicting process.
        if process == nil, await checkHealth() {
            Self.logger.info("Detected healthy local server already listening on port \(self.localPort)")
            state = .running
            lastError = nil
            return true
        }

        return await launchAndWait()
    }

    func restart() async -> Bool {
        await stopAsync()
        do { try await Task.sleep(for: .milliseconds(250)) } catch { return false }
        return await startIfNeeded()
    }

    /// Non-blocking stop for interactive UI flows so `@MainActor` never stalls.
    func stopAsync() async {
        isStopping = true
        defer { isStopping = false }
        guard let proc = process else {
            state = .stopped
            helperPID = nil
            return
        }
        process = nil
        helperPID = nil
        if proc.isRunning {
            Self.logger.info("Stopping local backend helper asynchronously (pid=\(proc.processIdentifier))")
            proc.terminate()
            let deadline = ContinuousClock.now + .seconds(2.5)
            while proc.isRunning && ContinuousClock.now < deadline {
                try? await Task.sleep(for: .milliseconds(50))
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
        state = .stopped
    }

    /// Synchronous teardown reserved strictly for `applicationWillTerminate` / app quit.
    func stop() {
        isStopping = true
        defer { isStopping = false }
        guard let proc = process else {
            state = .stopped
            helperPID = nil
            return
        }
        process = nil
        helperPID = nil
        if proc.isRunning {
            Self.logger.info("Stopping local backend helper (pid=\(proc.processIdentifier))")
            proc.terminate()
            let deadline = Date.now.addingTimeInterval(2.5)
            while proc.isRunning && Date.now < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
        state = .stopped
    }

    private func launchAndWait() async -> Bool {
        guard let executable = helperExecutableURL else {
            let msg = "未找到内嵌服务程序"
            state = .failed(msg)
            lastError = msg
            return false
        }

        await stopAsync()
        isStopping = false
        state = .starting
        lastError = nil

        let proc = Process()
        proc.executableURL = executable

        let version = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "1.2.1"
        var args: [String] = [
            "--desktop",
            "--parent-pid", String(ProcessInfo.processInfo.processIdentifier),
            "--app-bundle", Bundle.main.bundlePath,
            "--host", bindHost,
            "--port", String(localPort),
            "--version", version,
        ]
        if let resourcePath = Bundle.main.resourcePath {
            args.append(contentsOf: ["--resources-dir", resourcePath])
        }
        proc.arguments = args

        var env = ProcessInfo.processInfo.environment
        let defaultPath = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        if let existing = env["PATH"], !existing.isEmpty {
            env["PATH"] = "\(existing):\(defaultPath)"
        } else {
            env["PATH"] = defaultPath
        }
        proc.environment = env

        proc.terminationHandler = { [weak self] terminated in
            let code = terminated.terminationStatus
            let reason = terminated.terminationReason
            Task { @MainActor [weak self] in
                guard let self else { return }
                guard self.process === terminated else { return }
                self.process = nil
                self.helperPID = nil
                if self.isStopping || self.connectionMode != .local {
                    self.state = .stopped
                    return
                }
                Self.logger.error("Local backend exited unexpectedly (code=\(code), reason=\(reason.rawValue))")
                let now: Date = .now
                if let last = self.lastLaunchAt, now.timeIntervalSince(last) < 15 {
                    self.rapidRestartCount += 1
                } else {
                    self.rapidRestartCount = 1
                }
                if self.rapidRestartCount <= 3 {
                    self.state = .starting
                    let delayMs = self.rapidRestartCount * 600
                    do { try await Task.sleep(for: .milliseconds(delayMs)) } catch { return }
                    guard !self.isStopping, self.connectionMode == .local else { return }
                    _ = await self.launchAndWait()
                } else {
                    let msg = "本机服务异常退出（退出码 \(code)），请查看日志目录"
                    self.state = .failed(msg)
                    self.lastError = msg
                }
            }
        }

        do {
            lastLaunchAt = .now
            try proc.run()
            process = proc
            helperPID = proc.processIdentifier
            Self.logger.info("Launched local backend helper (pid=\(proc.processIdentifier), host=\(self.bindHost, privacy: .public), port=\(self.localPort))")
        } catch {
            let msg = "无法启动本机服务：\(error.localizedDescription)"
            state = .failed(msg)
            lastError = msg
            return false
        }

        // Poll /health up to 15 seconds.
        for _ in 0..<100 {
            if !proc.isRunning {
                let msg = "本机服务启动后立即退出（退出码 \(proc.terminationStatus)）"
                state = .failed(msg)
                lastError = msg
                return false
            }
            if await checkHealth() {
                state = .running
                lastError = nil
                rapidRestartCount = 0
                return true
            }
            do { try await Task.sleep(for: .milliseconds(150)) } catch { return false }
        }

        let msg = "本机服务启动超时，请检查端口 \(localPort) 是否被占用"
        state = .failed(msg)
        lastError = msg
        return false
    }

    func checkHealth() async -> Bool {
        guard let url = URL(string: "\(localBaseURLString)/health") else { return false }
        var req = URLRequest(url: url)
        req.timeoutInterval = 1.5
        req.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse {
                return (200..<300).contains(http.statusCode)
            }
            return false
        } catch {
            return false
        }
    }
}
#endif
