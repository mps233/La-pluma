import Charts
import LaPlumaCore
import SwiftUI

struct StatisticsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum Period: Int, CaseIterable, Identifiable {
        case today = 1, week = 7, month = 30
        var id: Int { rawValue }
        var label: String {
            switch self {
            case .today: return "今日"
            case .week: return "近 7 天"
            case .month: return "近 30 天"
            }
        }
    }

    @State private var period: Period = .week
    @State private var stats: DropStatisticsResponse?
    @State private var isLoading = false
    @State private var loadError: String?

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                LaPlumaSegmentedBar(options: Period.allCases, selection: $period, label: { $0.label })

                if isLoading && stats == nil {
                    LaPlumaCard {
                        ProgressView("统计掉落数据…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 28)
                    }
                } else if let loadError, stats == nil {
                    LaPlumaCard {
                        VStack(spacing: 10) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .font(.system(size: 26))
                                .foregroundStyle(.orange)
                            Text("加载掉落统计失败")
                                .font(.headline)
                            Text(loadError)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                            Button("重试") {
                                Task { await loadStats() }
                            }
                            .buttonStyle(.glassProminent)
                            .controlSize(.small)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                    }
                } else if let stats {
                    kpiGrid(stats.total)

                    if let trend = stats.dailyTrend, !trend.isEmpty {
                        trendChartCard(trend)
                    }

                    topItemsCard(stats.items)

                    stageBreakdownCard(stats.stages)
                } else {
                    LaPlumaCard {
                        VStack(spacing: 8) {
                            LaPlumaGlyphView(.statistics, size: 30).foregroundStyle(.secondary)
                            Text("暂无掉落统计").font(.headline)
                            Text("完成作战后将自动记录理智消耗与材料掉落")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 28)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .refreshable { await loadStats() }
        .navigationTitle("数据统计")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: period) { await loadStats() }
    }

    private func kpiGrid(_ total: DropStatTotal) -> some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            kpiTile(title: "总作战次数", value: "\(total.battles)", icon: PrtsGlyph.combat.assetName, tint: .accentColor)
            kpiTile(title: "消耗理智", value: "\(total.sanity)", icon: PrtsGlyph.sanity.assetName, tint: .blue)
            kpiTile(title: "使用理智药", value: "\(total.medicine)", icon: PrtsGlyph.packageBox.assetName, tint: .green)
            kpiTile(title: "消耗源石", value: "\(total.stone)", icon: PrtsGlyph.credit.assetName, tint: .orange)
        }
    }

    private func kpiTile(title: String, value: String, icon: String, tint: Color) -> some View {
        LaPlumaCard(cornerRadius: 18, padding: 14) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 14.5 : 12, weight: .semibold)
                        .foregroundStyle(tint)
                        .frame(width: 24, height: 24)
                        .background(tint.opacity(0.16), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    Text(title)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.secondary)
                }
                Text(value)
                    .font(.system(size: 26, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(tint)
            }
        }
    }

    private func trendChartCard(_ trend: [DropDailyTrendPoint]) -> some View {
        LaPlumaSectionCard(icon: PrtsGlyph.statistics.assetName, title: "每日理智消耗趋势", tint: .accentColor) {
            Chart(trend) { point in
                BarMark(
                    x: .value("日期", String(point.date.suffix(5))),
                    y: .value("理智", point.sanity)
                )
                .foregroundStyle(Color.accentColor.gradient)
                .cornerRadius(6)
            }
            .frame(height: 165)
        }
    }

    private func topItemsCard(_ items: [String: DropStatItemEntry]) -> some View {
        let sorted = items.sorted { $0.value.count > $1.value.count }
        return LaPlumaSectionCard(icon: PrtsGlyph.packageBox.assetName, title: "主要材料掉落", tint: .blue) {
            LaPlumaBadge(text: "\(sorted.count) 种", tint: .blue)
        } bodyContent: {
            if sorted.isEmpty {
                Text("当前时间段暂无掉落记录").font(.caption).foregroundStyle(.secondary)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 68), spacing: 10)], spacing: 10) {
                    ForEach(Array(sorted.prefix(16)), id: \.key) { name, entry in
                        VStack(spacing: 5) {
                            ZStack(alignment: .bottomTrailing) {
                                if let iconId = entry.iconId,
                                   let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconId) {
                                    AsyncImage(url: url) { phase in
                                        if let img = phase.image { img.resizable().scaledToFit() }
                                        else { RoundedRectangle(cornerRadius: 10).fill(LaPlumaPalette.cardMutedFill(colorScheme)) }
                                    }
                                    .frame(width: 44, height: 44)
                                } else {
                                    RoundedRectangle(cornerRadius: 10)
                                        .fill(LaPlumaPalette.cardMutedFill(colorScheme))
                                        .frame(width: 44, height: 44)
                                }
                                Text("×\(entry.count)")
                                    .font(.system(size: 10, weight: .bold, design: .rounded))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1)
                                    .background(.black.opacity(0.78), in: Capsule())
                                    .offset(x: 3, y: 2)
                            }
                            Text(name)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }
            }
        }
    }

    private func stageBreakdownCard(_ stages: [String: DropStatStageEntry]) -> some View {
        let sorted = stages.sorted { $0.value.battles > $1.value.battles }
        return LaPlumaSectionCard(icon: PrtsGlyph.target.assetName, title: "关卡明细", tint: .orange) {
            if sorted.isEmpty {
                Text("暂无记录").font(.caption).foregroundStyle(.secondary)
            } else {
                VStack(spacing: 8) {
                    ForEach(sorted, id: \.key) { stage, info in
                        HStack {
                            Text(stage)
                                .font(.system(size: 14, weight: .bold, design: .rounded))
                                .foregroundStyle(Color.accentColor)
                            Spacer()
                            Text("\(info.battles) 次 · \(info.sanity) 理智")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }
                }
            }
        }
    }

    private func loadStats() async {
        isLoading = true
        loadError = nil
        defer { isLoading = false }
        do {
            stats = try await appState.client.fetchDropStatistics(days: period.rawValue)
        } catch {
            loadError = error.localizedDescription
            if stats != nil {
                appState.showToast("刷新掉落统计失败：\(error.localizedDescription)", isError: true)
            }
        }
    }
}
