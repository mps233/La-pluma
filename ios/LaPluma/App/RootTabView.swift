import SwiftUI

struct RootTabView: View {
    @Environment(AppState.self) private var appState

    private var moreTabRole: TabRole {
        if #available(iOS 27.0, *) {
            return .prominent
        } else {
            return .search
        }
    }

    var body: some View {
        @Bindable var state = appState

        ZStack(alignment: .top) {
            TabView(selection: $state.selectedTab) {
                Tab("控制台", image: PrtsGlyph.dashboard.assetName, value: AppTab.dashboard) {
                    DashboardView()
                }

                Tab("自动化", image: PrtsGlyph.automation.assetName, value: AppTab.automation) {
                    AutomationView()
                }

                Tab("作业", image: PrtsGlyph.combat.assetName, value: AppTab.combat) {
                    CombatView()
                }

                Tab("配置", image: PrtsGlyph.config.assetName, value: AppTab.config) {
                    ConfigView()
                }

                Tab("更多", systemImage: "ellipsis", value: AppTab.more, role: moreTabRole) {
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
