import SwiftUI
import UIKit

struct RootTabView: View {
    @Environment(AppState.self) private var appState

    private var moreTabRole: TabRole {
        if #available(iOS 27.0, *) {
            return .prominent
        } else {
            return .search
        }
    }

    private var tabSelection: Binding<AppTab> {
        Binding(
            get: { appState.selectedTab },
            set: { newValue in
                if newValue != .more {
                    appState.selectedTab = newValue
                }
            }
        )
    }

    var body: some View {
        ZStack(alignment: .top) {
            TabView(selection: tabSelection) {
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
                    MoreDestinationTabHost(destination: appState.activeMoreDestination)
                }
            }
            .tabBarMinimizeBehavior(.onScrollDown)
            .overlay(alignment: .bottomTrailing) {
                MoreTabMenuOverlay(
                    selectedDestination: appState.selectedTab == .more ? appState.activeMoreDestination : nil
                ) { dest in
                    appState.openMore(dest)
                }
                .frame(width: 62, height: 80)
                .padding(.trailing, 21)
                .padding(.bottom, 21)
                .ignoresSafeArea(.container, edges: .bottom)
            }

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

/// Transparent native UIButton container aligned over the detached `···` Tab circle.
/// Hit-tests only the 62x62 circle at the bottom of the 62x80 frame, while placing the
/// actual `UIButton` anchor strip 10pt ABOVE the dock so iOS's official `UIMenu` opens
/// cleanly above the TabBar without overlapping the dock.
private struct MoreTabMenuOverlay: UIViewRepresentable {
    let selectedDestination: MoreDestination?
    let onSelect: (MoreDestination) -> Void

    final class AnchoredButton: UIButton {
        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
            let circleRect = CGRect(x: 0, y: 18, width: bounds.width, height: 62)
            return circleRect.contains(point)
        }
    }

    final class ContainerView: UIView {
        let menuButton = AnchoredButton(type: .custom)

        override init(frame: CGRect) {
            super.init(frame: frame)
            backgroundColor = .clear
            menuButton.backgroundColor = .clear
            menuButton.showsMenuAsPrimaryAction = true
            menuButton.preferredMenuElementOrder = .fixed
            menuButton.accessibilityLabel = "更多功能"
            addSubview(menuButton)
        }

        required init?(coder: NSCoder) {
            fatalError("init(coder:) has not been implemented")
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            // 8pt anchor strip at the top of the 80pt container -> 10pt above the 62pt circle.
            menuButton.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 8)
        }

        override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
            let circleRect = CGRect(x: 0, y: bounds.height - 62, width: bounds.width, height: 62)
            return circleRect.contains(point) ? menuButton : nil
        }
    }

    func makeUIView(context: Context) -> ContainerView {
        let container = ContainerView()
        container.menuButton.menu = buildMenu()
        return container
    }

    func updateUIView(_ uiView: ContainerView, context: Context) {
        uiView.menuButton.menu = buildMenu()
    }

    private func buildMenu() -> UIMenu {
        let actions = MoreMenuItem.allItems.map { item in
            let image = UIImage(named: item.icon)?.withRenderingMode(.alwaysTemplate)
            let state: UIMenuElement.State = (selectedDestination == item.dest) ? .on : .off
            return UIAction(title: item.title, image: image, state: state) { _ in
                onSelect(item.dest)
            }
        }
        return UIMenu(title: "", children: actions)
    }
}
