import LaPlumaCore
import SwiftUI

struct DeviceTelemetryGrid: View {
    @Environment(\.colorScheme) private var colorScheme
    let stats: DeviceStats

    private let columns = [
        GridItem(.flexible(), spacing: 10),
        GridItem(.flexible(), spacing: 10),
    ]

    var body: some View {
        LazyVGrid(columns: columns, spacing: 10) {
            metricTile(
                icon: "cpu",
                title: "CPU",
                value: stats.cpuPct.map { "\(Int($0.rounded()))%" } ?? "--",
                detail: stats.load1m.map { String(format: "负载 %.1f", $0) },
                fraction: (stats.cpuPct ?? 0) / 100,
                tone: percentTone(stats.cpuPct),
                badge: percentBadge(stats.cpuPct)
            )
            metricTile(
                icon: "memorychip",
                title: "内存",
                value: stats.memPct.map { "\(Int($0.rounded()))%" } ?? "--",
                detail: [stats.memUsed, stats.memTotal].compactMap { $0 }.joined(separator: " / "),
                fraction: (stats.memPct ?? 0) / 100,
                tone: percentTone(stats.memPct),
                badge: percentBadge(stats.memPct)
            )
            metricTile(
                icon: "internaldrive",
                title: "磁盘",
                value: stats.diskPct.map { "\(Int($0.rounded()))%" } ?? "--",
                detail: [stats.diskUsed, stats.diskTotal].compactMap { $0 }.joined(separator: " / "),
                fraction: (stats.diskPct ?? 0) / 100,
                tone: percentTone(stats.diskPct),
                badge: percentBadge(stats.diskPct)
            )
            metricTile(
                icon: "thermometer.medium",
                title: "温度",
                value: stats.temp.map { "\(Int($0.rounded()))°C" } ?? "--",
                detail: nil,
                fraction: min(1, max(0, ((stats.temp ?? 20) - 20) / 40)),
                tone: tempTone(stats.temp),
                badge: tempBadge(stats.temp)
            )
        }
    }

    private func metricTile(
        icon: String,
        title: String,
        value: String,
        detail: String?,
        fraction: Double,
        tone: Color,
        badge: String?
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 22, height: 22)
                    .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                Text(title)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
                Spacer(minLength: 0)
                if let badge {
                    Text(badge)
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(tone)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(tone.opacity(0.14), in: Capsule())
                }
            }

            HStack(alignment: .firstTextBaseline) {
                Text(value)
                    .font(.system(size: 20, weight: .bold, design: .rounded))
                    .monospacedDigit()
                Spacer(minLength: 4)
                if let detail, !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color(.quaternarySystemFill))
                    Capsule()
                        .fill(tone)
                        .frame(width: max(4, geo.size.width * min(1, max(0, fraction))))
                }
            }
            .frame(height: 4)
        }
        .padding(12)
        .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        )
    }

    private func percentTone(_ pct: Double?) -> Color {
        guard let pct else { return .accentColor }
        if pct >= 90 { return .red }
        if pct >= 75 { return .orange }
        return .accentColor
    }

    private func percentBadge(_ pct: Double?) -> String? {
        guard let pct else { return nil }
        if pct >= 90 { return "紧张" }
        if pct >= 75 { return "偏高" }
        return nil
    }

    private func tempTone(_ temp: Double?) -> Color {
        guard let temp else { return .accentColor }
        if temp >= 50 { return .red }
        if temp >= 45 { return .orange }
        return .accentColor
    }

    private func tempBadge(_ temp: Double?) -> String? {
        guard let temp else { return nil }
        if temp >= 50 { return "高温" }
        if temp >= 45 { return "偏热" }
        return nil
    }
}
