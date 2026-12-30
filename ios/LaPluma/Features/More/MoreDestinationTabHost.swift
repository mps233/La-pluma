import LaPlumaCore
import SwiftUI

struct MoreDestinationTabHost: View {
    @Environment(AppState.self) private var appState
    let destination: MoreDestination

    var body: some View {
        NavigationStack {
            destinationContent
                #if os(iOS)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Menu("切换模块", systemImage: "square.grid.2x2") {
                            ForEach(MoreMenuItem.allItems) { item in
                                Button {
                                    appState.openMore(item.dest)
                                } label: {
                                    Label {
                                        Text(item.title)
                                    } icon: {
                                        if destination == item.dest {
                                            Image(systemName: "checkmark")
                                        } else {
                                            Image(item.icon)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                #endif
        }
        .id(destination)
    }

    @ContentBuilder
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
