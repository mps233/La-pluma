import SwiftUI

struct RootTabView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        @Bindable var state = appState

        ZStack(alignment: .top) {
            TabView(selection: $state.selectedTab) {
                Tab("控制台", systemImage: "square.grid.2x2.fill", value: AppTab.dashboard) {
                    DashboardView()
                }

                Tab("自动化", systemImage: "infinity", value: AppTab.automation) {
                    EmbeddedWebTabView(title: "自动化", path: "/app/automation")
                }

                Tab("作业", systemImage: "shield.lefthalf.filled", value: AppTab.combat) {
                    EmbeddedWebTabView(title: "作业", path: "/app/combat")
                }

                Tab("配置", systemImage: "gearshape.fill", value: AppTab.config) {
                    EmbeddedWebTabView(title: "配置", path: "/app/config")
                }

                Tab("更多", systemImage: "ellipsis.circle.fill", value: AppTab.more) {
                    MorePortalView()
                }
            }
            .tabBarMinimizeBehavior(.onScrollDown)

            if let toast = appState.toastMessage {
                HStack(spacing: 8) {
                    Image(systemName: appState.toastIsError ? "exclamationmark.circle.fill" : "checkmark.circle.fill")
                        .foregroundStyle(appState.toastIsError ? .red : .green)
                    Text(toast)
                        .font(.subheadline.weight(.medium))
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .glassEffect(.regular, in: Capsule())
                .padding(.top, 8)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.spring(duration: 0.35, bounce: 0.2), value: appState.toastMessage)
    }
}
