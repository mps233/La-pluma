import Foundation

public enum WebRTCConnectionPath: String, CaseIterable, Identifiable, Sendable {
    case auto = "自动"
    case relay = "中继优先"
    case direct = "直连"

    public var id: String { rawValue }
}

public enum WebRTCIPPreference: String, Sendable {
    case auto
    case ipv4
    case ipv6
}

public struct NormalizedICEServer: Equatable, Sendable {
    public let urls: [String]
    public let username: String?
    public let credential: String?

    public init(urls: [String], username: String? = nil, credential: String? = nil) {
        self.urls = urls
        self.username = username
        self.credential = credential
    }
}

public enum WebRTCSignalingHelper {
    /// Normalizes server-provided `ice_servers` entries, matching the Web client's
    /// `normalizeIceServers` logic (trimming whitespace and fixing `turn:@` URLs).
    public static func normalizeICEServers(_ items: [[String: Any]]) -> [NormalizedICEServer] {
        var result: [NormalizedICEServer] = []
        for item in items {
            let rawURLs: [String]
            if let list = item["urls"] as? [String] {
                rawURLs = list
            } else if let single = item["urls"] as? String {
                rawURLs = [single]
            } else {
                continue
            }

            let cleaned = rawURLs.compactMap { raw -> String? in
                let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { return nil }
                return sanitizeTurnAtSign(trimmed)
            }
            guard !cleaned.isEmpty else { continue }

            let user = (item["username"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            let cred = (item["credential"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            result.append(NormalizedICEServer(urls: cleaned, username: user, credential: cred))
        }
        return result
    }

    public static func sanitizeTurnAtSign(_ url: String) -> String {
        let lower = url.lowercased()
        if lower.hasPrefix("turns:@") {
            return "turns:" + url.dropFirst("turns:@".count)
        }
        if lower.hasPrefix("turn:@") {
            return "turn:" + url.dropFirst("turn:@".count)
        }
        return url
    }

    /// Extracts the IP/host field (index 4) from an SDP ICE candidate line.
    public static func candidateAddress(_ candidate: String) -> String {
        var trimmed = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("a=") {
            trimmed.removeFirst(2)
        }
        let parts = trimmed.split(whereSeparator: { $0.isWhitespace })
        guard parts.count > 4 else { return "" }
        return String(parts[4])
    }

    public static func isLoopbackCandidate(_ candidate: String) -> Bool {
        let addr = candidateAddress(candidate)
        return addr.hasPrefix("127.") || addr == "::1"
    }

    public static func isIPv4Address(_ address: String) -> Bool {
        let parts = address.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return false }
        return parts.allSatisfy { part in
            guard !part.isEmpty, part.count <= 3, let n = Int(part) else { return false }
            return (0...255).contains(n)
        }
    }

    public static func shouldKeepCandidate(
        _ candidate: String,
        path: WebRTCConnectionPath = .auto,
        ipPreference: WebRTCIPPreference = .ipv4
    ) -> Bool {
        let trimmed = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        let isRelay = trimmed.contains(" typ relay")
        if path == .relay && !isRelay { return false }
        if path == .direct && isRelay { return false }

        let addr = candidateAddress(trimmed)
        let isV4 = isIPv4Address(addr)
        if ipPreference == .ipv4 && addr.contains(":") && !isV4 {
            return false
        }
        if ipPreference == .ipv6 && isV4 {
            return false
        }
        return true
    }

    /// Filters `a=candidate:` lines in an SDP offer/answer according to connection path & IP preference.
    public static func filterSDPCandidates(
        _ sdp: String,
        path: WebRTCConnectionPath = .auto,
        ipPreference: WebRTCIPPreference = .ipv4,
        forceDropLoopback: Bool = false
    ) -> String {
        let lineEnding = sdp.contains("\r\n") ? "\r\n" : "\n"
        let lines = sdp.components(separatedBy: lineEnding)
        let hasNonLoopback = lines.contains { $0.hasPrefix("a=candidate:") && !isLoopbackCandidate($0) }
        let dropLoopback = forceDropLoopback || hasNonLoopback

        let filtered = lines.filter { line in
            guard line.hasPrefix("a=candidate:") else { return true }
            if dropLoopback && isLoopbackCandidate(line) {
                return false
            }
            return shouldKeepCandidate(line, path: path, ipPreference: ipPreference)
        }
        return filtered.joined(separator: lineEnding)
    }

    public static func isVideoRejected(sdp: String) -> Bool {
        sdp.range(of: "m=video 0", options: [.caseInsensitive]) != nil
    }

    /// Applies a `b=AS:` video bitrate hint on the active `m=video` section.
    public static func applyVideoBitrateHint(to sdp: String, bitrateBps: Int) -> String {
        let clampedBps = max(1_000_000, bitrateBps)
        let kbps = Int((Double(clampedBps) / 1000.0).rounded())
        let lineEnding = sdp.contains("\r\n") ? "\r\n" : "\n"
        let lines = sdp.components(separatedBy: lineEnding)
        var out: [String] = []
        out.reserveCapacity(lines.count + 2)

        var inVideoSection = false
        var insertedBandwidth = false

        for line in lines {
            if line.hasPrefix("m=") {
                inVideoSection = line.hasPrefix("m=video ") && !line.hasPrefix("m=video 0")
                insertedBandwidth = false
                out.append(line)
                continue
            }
            if inVideoSection && line.hasPrefix("b=AS:") {
                out.append("b=AS:\(kbps)")
                insertedBandwidth = true
                continue
            }
            if inVideoSection && !insertedBandwidth && line.hasPrefix("c=") {
                out.append(line)
                out.append("b=AS:\(kbps)")
                insertedBandwidth = true
                continue
            }
            out.append(line)
        }
        return out.joined(separator: lineEnding)
    }

    /// Checks whether a host string looks like a non-LAN remote/tunnel host (e.g. `mps.sgponte`).
    public static func isLikelyRemoteTunnelHost(_ host: String?) -> Bool {
        guard let host = host?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
              !host.isEmpty
        else { return false }
        if host == "localhost" || host == "127.0.0.1" || host == "::1" {
            return false
        }
        if host.hasSuffix(".local") || host.hasPrefix("192.168.") || host.hasPrefix("10.") {
            return false
        }
        if host.hasPrefix("172.") {
            let parts = host.split(separator: ".")
            if parts.count >= 2, let second = Int(parts[1]), (16...31).contains(second) {
                return false
            }
        }
        return true
    }
}
