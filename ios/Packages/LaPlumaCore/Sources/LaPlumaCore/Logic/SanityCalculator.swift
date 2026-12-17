import Foundation

public struct LiveSanityReading: Sendable, Equatable {
    public let current: Int
    public let max: Int
    public let percent: Double
    public let remainSeconds: Int
    public let isFull: Bool
    public let isHigh: Bool
    public let fullAtLabel: String?

    public init(
        current: Int,
        max: Int,
        percent: Double,
        remainSeconds: Int,
        isFull: Bool,
        isHigh: Bool,
        fullAtLabel: String?
    ) {
        self.current = current
        self.max = max
        self.percent = percent
        self.remainSeconds = remainSeconds
        self.isFull = isFull
        self.isHigh = isHigh
        self.fullAtLabel = fullAtLabel
    }
}

public enum SanityCalculator {
    public static let recoveryIntervalSeconds: Double = 360

    public static func compute(
        from sanity: SklandSanity?,
        now: Date = Date(),
        calendar: Calendar = .current
    ) -> LiveSanityReading? {
        guard let sanity, sanity.max.isFinite, sanity.max > 0 else { return nil }
        let maxVal = Swift.max(1, Int(sanity.max.rounded()))
        let reportedCurrent = Swift.max(0, Int(sanity.current.rounded()))

        var current = reportedCurrent
        var remainSecs = 0

        if reportedCurrent >= maxVal {
            current = reportedCurrent
            remainSecs = 0
        } else if let completeAt = sanity.completeRecoveryTime, completeAt > 0 {
            let delta = completeAt - now.timeIntervalSince1970
            remainSecs = Swift.max(0, Int(delta.rounded()))
            let missing = remainSecs <= 0 ? 0 : Int(ceil(Double(remainSecs) / recoveryIntervalSeconds))
            current = Swift.min(maxVal, Swift.max(reportedCurrent, maxVal - missing))
        } else if let reportAt = sanity.reportAt, let reportedDate = parseISO8601(reportAt) {
            let elapsed = Swift.max(0, Int(floor(now.timeIntervalSince(reportedDate))))
            let recovered = elapsed / Int(recoveryIntervalSeconds)
            current = Swift.min(maxVal, reportedCurrent + recovered)
            if current >= maxVal {
                remainSecs = 0
            } else {
                let remainder = elapsed % Int(recoveryIntervalSeconds)
                remainSecs = Swift.max(0, (maxVal - current) * Int(recoveryIntervalSeconds) - remainder)
            }
        } else {
            remainSecs = Swift.max(0, (maxVal - reportedCurrent) * Int(recoveryIntervalSeconds))
        }

        let percent = Swift.max(0, Swift.min(100, (Double(current) / Double(maxVal)) * 100))
        let isFull = current >= maxVal
        let isHigh = !isFull && percent >= 85
        let fullAtLabel: String? = if !isFull && remainSecs > 0 {
            formatClockTarget(target: now.addingTimeInterval(TimeInterval(remainSecs)), now: now, calendar: calendar)
        } else {
            nil
        }

        return LiveSanityReading(
            current: current,
            max: maxVal,
            percent: percent,
            remainSeconds: remainSecs,
            isFull: isFull,
            isHigh: isHigh,
            fullAtLabel: fullAtLabel
        )
    }

    public static func formatClockTarget(target: Date, now: Date, calendar: Calendar = .current) -> String {
        let comps = calendar.dateComponents([.hour, .minute], from: target)
        let hhmm = String(format: "%02d:%02d", comps.hour ?? 0, comps.minute ?? 0)
        return calendar.isDate(target, inSameDayAs: now) ? hhmm : "明日 \(hhmm)"
    }

    private static func parseISO8601(_ raw: String) -> Date? {
        let withFrac = ISO8601DateFormatter()
        withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = withFrac.date(from: raw) { return d }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: raw)
    }
}

public enum ActivityCardTone: String, Sendable, Equatable {
    case active
    case urgent
    case completed
    case stale
    case idle
}

public enum DashboardFormatter {
    private static let dayMs: Double = 24 * 60 * 60 * 1000

    public static func activityTone(_ activity: ActivityData, now: Date = Date()) -> ActivityCardTone {
        guard activity.isAvailable else { return .idle }
        if activity.completion?.complete == true { return .completed }
        if activity.status == "stale" { return .stale }
        if let endMs = activity.endTime, endMs.isFinite {
            let rem = endMs - now.timeIntervalSince1970 * 1000
            if rem <= 0 { return .stale }
            if rem < dayMs { return .urgent }
        }
        return .active
    }

    public static func formatActivityCompactBadge(_ activity: ActivityData, now: Date = Date()) -> String {
        if activity.status == "unavailable" { return "暂不可用" }
        if !activity.isAvailable { return activity.status == "none" ? "休整期" : "等待数据" }
        let nowMs = now.timeIntervalSince1970 * 1000
        if let endMs = activity.endTime, endMs.isFinite {
            let rem = endMs - nowMs
            if rem <= 0 { return "已结束" }
            if rem < dayMs { return "不足 1 天" }
            return "剩余 \(Int(ceil(rem / dayMs))) 天"
        }
        if let comp = activity.completion, comp.known == true, let total = comp.totalStages, total > 0 {
            let done = Swift.min(Swift.max(comp.complete == true ? total : (comp.completedStages?.count ?? 0), 0), total)
            return "已通关 \(done)/\(total) 关"
        }
        return "活动进行中"
    }

    public static func formatActivityEndDate(_ activity: ActivityData, now: Date = Date()) -> String? {
        guard activity.isAvailable, let endMs = activity.endTime, endMs.isFinite else { return nil }
        let nowMs = now.timeIntervalSince1970 * 1000
        guard endMs > nowMs else { return nil }
        let date = Date(timeIntervalSince1970: endMs / 1000)
        let cal = Calendar.current
        let comps = cal.dateComponents([.month, .day], from: date)
        guard let m = comps.month, let d = comps.day else { return nil }
        return "至 \(m)/\(d)"
    }

    public static func formatActivitySubtitle(_ activity: ActivityData, now: Date = Date()) -> String {
        if activity.status == "unavailable" { return "活动暂不可用" }
        if !activity.isAvailable { return activity.status == "none" ? "休整期" : "等待活动数据" }
        let stale = activity.status == "stale" ? " · 可能过期" : ""
        let nowMs = now.timeIntervalSince1970 * 1000
        if let endMs = activity.endTime, endMs.isFinite {
            let rem = endMs - nowMs
            if rem <= 0 { return "活动已结束\(stale)" }
            if rem < dayMs { return "不足 1 天\(stale)" }
            return "剩余 \(Int(ceil(rem / dayMs))) 天\(stale)"
        }
        if let comp = activity.completion, comp.known == true, let total = comp.totalStages, total > 0 {
            let done = Swift.min(Swift.max(comp.complete == true ? total : (comp.completedStages?.count ?? 0), 0), total)
            return "已通关 \(done)/\(total) 关\(stale)"
        }
        return "活动进行中\(stale)"
    }

    public static func activityProgressFraction(_ activity: ActivityData, now: Date = Date()) -> Double? {
        guard activity.isAvailable else { return nil }
        if let start = activity.startTime, let end = activity.endTime, start.isFinite, end.isFinite, end > start {
            let nowMs = now.timeIntervalSince1970 * 1000
            let frac = Swift.max(0, end - nowMs) / (end - start)
            return Swift.max(0, Swift.min(1, frac))
        }
        if let comp = activity.completion, comp.known == true, let total = comp.totalStages, total > 0 {
            let done = Swift.min(Swift.max(comp.complete == true ? total : (comp.completedStages?.count ?? 0), 0), total)
            return Double(done) / Double(total)
        }
        return nil
    }

    public static func formatRunningProgress(step: Int?, total: Int?, message: String?) -> String {
        if let step, let total, step > 0, total > 0 {
            return "第 \(step) / \(total) 步"
        }
        if let message, !message.isEmpty {
            let pattern = #"[（(]\s*(\d+)\s*/\s*(\d+)\s*[）)]"#
            if let regex = try? NSRegularExpression(pattern: pattern),
               let match = regex.firstMatch(in: message, range: NSRange(message.startIndex..., in: message)),
               let r1 = Range(match.range(at: 1), in: message),
               let r2 = Range(match.range(at: 2), in: message) {
                return "第 \(message[r1]) / \(message[r2]) 步"
            }
        }
        return ""
    }

    public static func normalizeFlowTaskTitle(_ raw: String, compact: Bool = true) -> String {
        var title = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        for prefix in ["正在执行:", "正在执行："] {
            if title.hasPrefix(prefix) {
                title = String(title.dropFirst(prefix.count)).trimmingCharacters(in: .whitespaces)
            }
        }
        if title.hasPrefix("今日流程 ") || title.hasPrefix("定时任务 ") {
            title = "今日流程"
        }
        if compact && title == "自动战斗作业" {
            return "自动战斗"
        }
        return title
    }
}
