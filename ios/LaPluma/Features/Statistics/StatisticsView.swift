import Charts
import LaPlumaCore
import SwiftUI

struct StatisticsView: View {
    @Environment(AppState.self) private var appState
    @State private var days = 7
    @State private var stats: DropStatisticsResponse?
    @State private var isLoading = false

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                Picker("时间范围", selection: $days) {
                    Text("今日").tag(1)
                    Text("近 7 天").tag(7)
                    Text("近 30 天").tag(30)
                }
                .pickerStyle(.segmented)

                if isLoading && stats == nil {
                    ProgressView("统计掉落数据…")
                        .padding(.top, 40)
                } else if let stats {
                    kpiGrid(stats.total)

                    if let trend = stats.dailyTrend, !trend.isEmpty {
                        trendChartCard(trend)
                    }

                    topItemsCard(stats.items)

                    stageBreakdownCard(stats.stages)
                } else {
                    ContentUnavailableView(
                        "暂无掉落统计",
                        systemImage: "chart.bar.xaxis",
                        description: Text("完成作战后将自动记录理智消耗与材料掉落")
                    )
                    .padding(.top, 36)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 28)
        }
        .background(Color(.systemGroupedBackground))
        .refreshable { await loadStats() }
        .navigationTitle("数据统计")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: days) { await loadStats() }
    }

    private func kpiGrid(_ total: DropStatTotal) -> some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            kpiTile(title: "总作战次数", value: "\(total.battles)", icon: "swords", tint: .accentColor)
            kpiTile(title: "消耗理智", value: "\(total.sanity)", icon: "brain.head.profile", tint: .blue)
            kpiTile(title: "使用理智药", value: "\(total.medicine)", icon: "cross.vial.fill", tint: .green)
            kpiTile(title: "消耗源石", value: "\(total.stone)", icon: "diamond.fill", tint: .orange)
        }
    }

    private func kpiTile(title: String, value: String, icon: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(title, systemImage: icon)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
            Text(value)
                .font(.system(size: 24, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(tint)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func trendChartCard(_ trend: [DropDailyTrendPoint]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("每日理智消耗趋势")
                .font(.subheadline.weight(.semibold))

            Chart(trend) { point in
                BarMark(
                    x: .value("日期", String(point.date.suffix(5))),
                    y: .value("理智", point.sanity)
                )
                .foregroundStyle(Color.accentColor.gradient)
                .cornerRadius(6)
            }
            .frame(height: 160)
        }
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func topItemsCard(_ items: [String: DropStatItemEntry]) -> some View {
        let sorted = items.sorted { $0.value.count > $1.value.count }
        return VStack(alignment: .leading, spacing: 10) {
            Text("主要材料掉落 (\(sorted.count) 种)")
                .font(.subheadline.weight(.semibold))

            if sorted.isEmpty {
                Text("当前时间段暂无掉落记录")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 68), spacing: 10)], spacing: 10) {
                    ForEach(Array(sorted.prefix(16)), id: \.key) { name, entry in
                        VStack(spacing: 4) {
                            ZStack(alignment: .bottomTrailing) {
                                if let iconId = entry.iconId,
                                   let url = LaPlumaClient.itemIconURL(baseURL: appState.baseURL, iconID: iconId) {
                                    AsyncImage(url: url) { phase in
                                        if let img = phase.image {
                                            img.resizable().scaledToFit()
                                        } else {
                                            RoundedRectangle(cornerRadius: 10).fill(Color(.tertiarySystemFill))
                                        }
                                    }
                                    .frame(width: 44, height: 44)
                                } else {
                                    RoundedRectangle(cornerRadius: 10)
                                        .fill(Color(.tertiarySystemFill))
                                        .frame(width: 44, height: 44)
                                }
                                Text("×\(entry.count)")
                                    .font(.system(size: 10, weight: .bold, design: .rounded))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1)
                                    .background(.black.opacity(0.75), in: Capsule())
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
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func stageBreakdownCard(_ stages: [String: DropStatStageEntry]) -> some View {
        let sorted = stages.sorted { $0.value.battles > $1.value.battles }
        return VStack(alignment: .leading, spacing: 10) {
            Text("关卡明细")
                .font(.subheadline.weight(.semibold))

            if sorted.isEmpty {
                Text("暂无记录")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                ForEach(sorted, id: \.key) { stage, info in
                    HStack {
                        Text(stage)
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(Color.accentColor)
                        Spacer()
                        Text("\(info.battles) 次 · \(info.sanity) 理智")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 4)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func loadStats() async {
        isLoading = true
        defer { isLoading = false }
        stats = try? await appState.client.fetchDropStatistics(days: days)
    }
}
