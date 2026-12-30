#if os(iOS)
import SwiftUI

struct RootTabView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        @Bindable var appState = appState
        ZStack(alignment: .top) {
            TabView(selection: $appState.selectedTab) {
                Tab(value: AppTab.dashboard) {
                    DashboardView()
                } label: {
                    Label("控制台", image: .prtsDashboard)
                }

                Tab(value: AppTab.automation) {
                    AutomationView()
                } label: {
                    Label("自动化", image: .prtsAutomation)
                }

                Tab(value: AppTab.combat) {
                    CombatView()
                } label: {
                    Label("作业", image: .prtsCombat)
                }

                Tab(value: AppTab.config) {
                    ConfigView()
                } label: {
                    Label("配置", image: .prtsConfig)
                }

                Tab("更多", systemImage: "ellipsis", value: AppTab.more) {
                    MoreDestinationTabHost(destination: appState.activeMoreDestination)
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
                .glassEffect(.regular, in: .capsule)
                .padding(.top, 8)
                .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.spring(duration: 0.35, bounce: 0.2), value: appState.toastMessage)
        .onAppear { consumePendingMoreDestination() }
        .onChange(of: appState.pendingMoreDestination) { _, _ in
            consumePendingMoreDestination()
        }
    }

    private func consumePendingMoreDestination() {
        if let pending = appState.pendingMoreDestination {
            appState.pendingMoreDestination = nil
            appState.openMore(pending)
        }
    }
}
#endif
