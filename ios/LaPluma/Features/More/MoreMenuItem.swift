import Foundation

struct MoreMenuItem: Identifiable, Sendable {
    let dest: MoreDestination
    let title: String
    let icon: String

    var id: MoreDestination { dest }

    static let allItems: [MoreMenuItem] = [
        .init(dest: .roguelike, title: "集成战略", icon: PrtsGlyph.roguelike.assetName),
        .init(dest: .training, title: "干员养成", icon: PrtsGlyph.training.assetName),
        .init(dest: .statistics, title: "数据统计", icon: PrtsGlyph.statistics.assetName),
        .init(dest: .logs, title: "运行日志", icon: PrtsGlyph.logs.assetName),
        .init(dest: .tools, title: "小工具", icon: PrtsGlyph.tools.assetName),
        .init(dest: .security, title: "账号安全", icon: PrtsGlyph.shieldCheck.assetName),
    ]
}
