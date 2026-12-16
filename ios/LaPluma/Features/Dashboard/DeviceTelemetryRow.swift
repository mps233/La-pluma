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
                fraction: (stats.cpuPct ?? 0) / 100
            )
            metricTile(
                icon: "memorychip",
                title: "内存",
                value: stats.memPct.map { "\(Int($0.rounded()))%" } ?? "--",
                detail: [stats.memUsed, stats.memTotal].compactMap { $0 }.joined(separator: " / "),
                fraction: (stats.memPct ?? 0) / 100
            )
            metricTile(
                icon: "internaldrive",
                title: "磁盘",
                value: stats.diskPct.map { "\(Int($0.rounded()))%" } ?? "--",
                detail: [stats.diskUsed, stats.diskTotal].compactMap { $0 }.joined(separator: " / "),
                fraction: (stats.diskPct ?? 0) / 100
            )
            metricTile(
                icon: "thermometer.medium",
                title: "温度",
                value: stats.temp.map { "\(Int($0.rounded()))°C" } ?? "--",
                detail: nil,
                fraction: min(1, max(0, ((stats.temp ?? 0) - 20) / 70))
            )
        }
    }

    private func metricTile(icon: String, title: String, value: String, detail: String?, fraction: Double) -> some View {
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
                        .fill(barColor(fraction))
                        .frame(width: max(4, geo.size.width * min(1, max(0, fraction))))
                }
            }
            .frame(height: 4)
        }
        .padding(12)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(colorScheme == .dark ? Color.white.opacity(0.07) : Color.black.opacity(0.03), lineWidth: 1)
        )
    }

    private func barColor(_ f: Double) -> Color {
        if f >= 0.85 { return .red }
        if f >= 0.7 { return .orange }
        return .accentColor
    }
}
