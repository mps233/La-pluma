#if os(macOS)
import AppKit
import Darwin
import Foundation
import ServiceManagement

@MainActor
enum MacDesktopServices {
    static var dataDirectoryURL: URL {
        URL.applicationSupportDirectory.appending(path: "La Pluma/data", directoryHint: .isDirectory)
    }

    static var logsDirectoryURL: URL {
        URL.libraryDirectory.appending(path: "Logs/La Pluma", directoryHint: .isDirectory)
    }

    static var isOpenAtLoginEnabled: Bool {
        SMAppService.mainApp.status == .enabled
    }

    static func setOpenAtLogin(_ enabled: Bool) throws {
        if enabled {
            try SMAppService.mainApp.register()
        } else {
            try SMAppService.mainApp.unregister()
        }
    }

    static func openDataDirectory() {
        let url = dataDirectoryURL
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        NSWorkspace.shared.open(url)
    }

    static func openLogsDirectory() {
        let url = logsDirectoryURL
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        NSWorkspace.shared.open(url)
    }

    static func openExternalURL(_ raw: String) {
        guard let url = URL(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https"
        else { return }
        NSWorkspace.shared.open(url)
    }

    static func pickADBExecutable(initialPath: String? = nil) -> String? {
        let panel = NSOpenPanel()
        panel.title = "选择 ADB 可执行文件"
        panel.message = "请选择本机安装的 adb 可执行文件（例如 /opt/homebrew/bin/adb）"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.showsHiddenFiles = true
        if let initialPath, !initialPath.isEmpty {
            let dir = URL(filePath: initialPath).deletingLastPathComponent()
            if FileManager.default.fileExists(atPath: dir.path) {
                panel.directoryURL = dir
            }
        } else if FileManager.default.fileExists(atPath: "/opt/homebrew/bin") {
            panel.directoryURL = URL(filePath: "/opt/homebrew/bin", directoryHint: .isDirectory)
        }
        return panel.runModal() == .OK ? panel.url?.path : nil
    }

    static func localLANIPv4Addresses() -> [String] {
        var result: [String] = []
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr else { return result }
        defer { freeifaddrs(ifaddr) }

        var ptr: UnsafeMutablePointer<ifaddrs>? = firstAddr
        while let current = ptr {
            let flags = Int32(current.pointee.ifa_flags)
            let isUp = (flags & IFF_UP) != 0
            let isLoopback = (flags & IFF_LOOPBACK) != 0
            if isUp, !isLoopback, let addr = current.pointee.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) {
                var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                let res = getnameinfo(
                    addr,
                    socklen_t(addr.pointee.sa_len),
                    &host,
                    socklen_t(host.count),
                    nil,
                    0,
                    NI_NUMERICHOST
                )
                if res == 0 {
                    let ip = host.withUnsafeBufferPointer { buf in
                        String(decoding: buf.prefix(while: { $0 != 0 }).map { UInt8(bitPattern: $0) }, as: UTF8.self)
                    }
                    if !ip.hasPrefix("169.254.") && !result.contains(ip) {
                        result.append(ip)
                    }
                }
            }
            ptr = current.pointee.ifa_next
        }
        return result
    }
}
#endif
