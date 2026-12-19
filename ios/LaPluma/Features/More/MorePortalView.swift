import LaPlumaCore
import SwiftUI

struct MoreMenuItem: Identifiable {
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

struct MoreDestinationSheetView: View {
    @Environment(\.dismiss) private var dismiss
    let destination: MoreDestination

    var body: some View {
        NavigationStack {
            destinationContent
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button {
                            dismiss()
                        } label: {
                            Image(systemName: "xmark")
                        }
                        .accessibilityLabel("关闭")
                    }
                }
        }
    }

    @ViewBuilder
    private var destinationContent: some View {
        switch destination {
        case .roguelike: RoguelikeView()
        case .training: TrainingView()
        case .statistics: StatisticsView()
        case .logs: LogsView()
        case .tools: CustomToolsView()
        case .security: AccountSecurityView()
        }
    }
}
