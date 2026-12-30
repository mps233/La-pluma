import LaPlumaCore
import SwiftUI

private struct DeviceMetricItem: Identifiable {
    let id: String
    let icon: String
    let title: String
    let value: String
    let detail: String?
    let fraction: Double
    let tone: Color
    let badge: String?
}

struct DeviceTelemetryGrid: View {
    let stats: DeviceStats
    var fillHeight: Bool = false
    @State private var tempSamples: [Double] = []

    #if !os(macOS)
    private let columns = [
        GridItem(.flexible(), spacing: 10),
        GridItem(.flexible(), spacing: 10),
    ]
    #endif

    private var metrics: [DeviceMetricItem] {
        [
            DeviceMetricItem(
                id: "cpu",
                icon: "cpu",
                title: "CPU",
                value: stats.cpuPct.map { "\(Int($0.rounded()))%" } ?? "--",
                detail: stats.load1m.map { "负载 \($0.formatted(.number.precision(.fractionLength(1))))" },
                fraction: (stats.cpuPct ?? 0) / 100,
                tone: percentTone(stats.cpuPct),
                badge: percentBadge(stats.cpuPct)
            ),
            DeviceMetricItem(
                id: "mem",
                icon: "memorychip",
                title: "内存",
                value: stats.memPct.map { "\(Int($0.rounded()))%" } ?? "--",
                detail: [stats.memUsed, stats.memTotal].compactMap { $0 }.joined(separator: " / "),
                fraction: (stats.memPct ?? 0) / 100,
                tone: percentTone(stats.memPct),
                badge: percentBadge(stats.memPct)
            ),
            DeviceMetricItem(
                id: "disk",
                icon: "internaldrive",
                title: "磁盘",
                value: stats.diskPct.map { "\(Int($0.rounded()))%" } ?? "--",
                detail: [stats.diskUsed, stats.diskTotal].compactMap { $0 }.joined(separator: " / "),
                fraction: (stats.diskPct ?? 0) / 100,
                tone: percentTone(stats.diskPct),
                badge: percentBadge(stats.diskPct)
            ),
            DeviceMetricItem(
                id: "temp",
                icon: "thermometer.medium",
                title: "温度",
                value: stats.temp.map { "\(Int($0.rounded()))°C" } ?? "--",
                detail: temperatureTrendDetail,
                fraction: min(1, max(0, ((stats.temp ?? 20) - 20) / 40)),
                tone: tempTone(stats.temp),
                badge: tempBadge(stats.temp)
            ),
        ]
    }

    var body: some View {
        Group {
            #if os(macOS)
            HStack(spacing: LaPlumaMetrics.sectionGap) {
                ForEach(metrics) { item in
                    DeviceMetricTile(item: item, fillHeight: fillHeight)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: fillHeight ? .infinity : nil)
            #else
            LazyVGrid(columns: columns, spacing: LaPlumaMetrics.sectionGap) {
                ForEach(metrics) { item in
                    DeviceMetricTile(item: item, fillHeight: fillHeight)
                }
            }
            #endif
        }
        .onAppear { recordTempSample(stats.temp) }
        .onChange(of: stats.temp) { _, newVal in recordTempSample(newVal) }
    }

    private var temperatureTrendDetail: String? {
        guard stats.temp != nil else { return nil }
        guard tempSamples.count >= 2, let lo = tempSamples.min(), let hi = tempSamples.max() else {
            return "采样中"
        }
        let loI = Int(lo.rounded())
        let hiI = Int(hi.rounded())
        return loI == hiI ? "恒温稳定" : "波动 \(loI)°–\(hiI)°"
    }

    private func recordTempSample(_ value: Double?) {
        guard let value else { return }
        tempSamples.append(value)
        if tempSamples.count > 12 {
            tempSamples.removeFirst(tempSamples.count - 12)
        }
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

private struct DeviceMetricTile: View {
    @Environment(\.colorScheme) private var colorScheme
    let item: DeviceMetricItem
    let fillHeight: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: fillHeight ? 0 : 8) {
            HStack(spacing: 6) {
                Image(systemName: item.icon)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 22, height: 22)
                    .background(Color.laPlumaTertiaryFill, in: .rect(cornerRadius: 6))
                    .accessibilityHidden(true)
                Text(item.title)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
                Spacer(minLength: 0)
                if let badge = item.badge {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(item.tone)
                            .frame(width: 5, height: 5)
                        Text(badge)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(item.tone)
                    }
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(item.tone.opacity(0.14), in: .capsule)
                }
            }

            if fillHeight {
                Spacer(minLength: 4)
            }

            HStack(alignment: .firstTextBaseline) {
                Text(item.value)
                    .font(.title3.bold())
                    .monospacedDigit()
                Spacer(minLength: 4)
                if let detail = item.detail, !detail.isEmpty {
                    Text(detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }

            if fillHeight {
                Spacer(minLength: 4)
            }

            GeometryReader { geo in
                let clamped = min(1.0, max(0.0, item.fraction))
                let segments = 4
                let gap: CGFloat = 3
                let segW = max(2, (geo.size.width - gap * CGFloat(segments - 1)) / CGFloat(segments))
                HStack(spacing: gap) {
                    ForEach(0..<segments, id: \.self) { idx in
                        let start = Double(idx) / Double(segments)
                        let end = Double(idx + 1) / Double(segments)
                        let localFill = min(1.0, max(0.0, (clamped - start) / (end - start)))
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(Color.laPlumaTertiaryFill)
                            if localFill > 0 {
                                Capsule()
                                    .fill(item.tone)
                                    .frame(width: max(3, segW * localFill))
                            }
                        }
                        .frame(width: segW, height: 4.5)
                    }
                }
            }
            .frame(height: 5)
        }
        .padding(.horizontal, LaPlumaMetrics.cardPadding)
        .padding(.vertical, fillHeight ? 12 : LaPlumaMetrics.cardPadding)
        .frame(maxWidth: .infinity, maxHeight: fillHeight ? .infinity : nil, alignment: .topLeading)
        .background(LaPlumaPalette.cardFill(colorScheme), in: .rect(cornerRadius: LaPlumaMetrics.cardCornerRadius))
        .overlay {
            RoundedRectangle(cornerRadius: LaPlumaMetrics.cardCornerRadius)
                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
        }
    }
}
