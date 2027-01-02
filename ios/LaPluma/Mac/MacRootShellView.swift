#if os(macOS)
import LaPlumaCore
import SwiftUI

struct MacRootShellView: View {
    @Environment(AppState.self) private var appState
    @Environment(LocalBackendManager.self) private var backend
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var showAccountSheet = false
    @State private var isIslandExpanded = false
    @State private var cachedLANIP: String?

    var body: some View {
        Group {
            if backend.connectionMode == .local && backend.state == .starting && !appState.isAuthenticated {
                MacBackendLaunchView()
            } else if case .failed(let msg) = backend.state, backend.connectionMode == .local, !appState.isAuthenticated {
                MacBackendFailureView(message: msg)
            } else if appState.isBootstrapping && !appState.isAuthenticated {
                MacBootstrappingView()
            } else if !appState.isAuthenticated {
                ServerConnectView()
                    .frame(minWidth: 720, minHeight: 540)
            } else {
                authenticatedSplitShell
            }
        }
        .background {
            MacWindowChromeAccessor(
                trafficLightLeading: LaPlumaMetrics.sectionGap,
                trafficLightCenterFromTop: LaPlumaMetrics.sectionGap + 18
            )
        }
        .task(id: backend.lanAccessEnabled) {
            cachedLANIP = backend.lanAccessEnabled ? MacDesktopServices.localLANIPv4Addresses().first : nil
        }
        .onChange(of: appState.activeDesktopNav) { _, nextNav in
            if nextNav == .dashboard && appState.isAuthenticated {
                Task { await appState.refreshDashboard(forceSklandSync: false) }
            }
        }
        .sheet(isPresented: Bindable(appState).showUpdateSheet) {
            MacAppUpdateSheet()
                .scrollIndicators(.never)
        }
        .sheet(isPresented: $showAccountSheet) {
            AccountConnectionSheet()
                .frame(minWidth: 440, minHeight: 380)
                .scrollIndicators(.never)
        }
        .sheet(isPresented: Bindable(appState).showSklandBindSheet) {
            SklandBindSheet {
                Task { await appState.refreshDashboard(forceSklandSync: true) }
            }
            .frame(minWidth: 480, idealWidth: 520, minHeight: 460, idealHeight: 520)
            .scrollIndicators(.never)
        }
    }

    private var authenticatedSplitShell: some View {
        let g = LaPlumaMetrics.sectionGap // 16pt uniform gap everywhere
        let topBarH: CGFloat = 36
        let topChromeH: CGFloat = g + topBarH // 52pt (16pt top edge + 36pt glass controls)
        let sidebarWidth: CGFloat = 216
        let sidebarLeadingInset: CGFloat = appState.isDesktopSidebarVisible ? (g + sidebarWidth) : 0

        return ZStack(alignment: .topLeading) {
            LaPlumaBackdrop()

            Color.clear
                .overlay {
                    detailContent(for: appState.activeDesktopNav)
                        .padding(.top, topChromeH)
                        .padding(.leading, sidebarLeadingInset)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .toggleStyle(.switch)
                        .buttonBorderShape(.capsule)
                }

            if appState.isDesktopSidebarVisible {
                MacFloatingSidebarView(cachedLANIP: cachedLANIP)
                    .padding(.leading, g)
                    .padding(.top, topChromeH + g)
                    .padding(.bottom, g)
                    .transition(reduceMotion ? .opacity : .move(edge: .leading).combined(with: .opacity))
            }

            MacGlassTopBarView(topBarHeight: topBarH, showAccountSheet: $showAccountSheet)
                .padding(.top, g)
                .padding(.horizontal, g)

            if isIslandExpanded {
                Color.black.opacity(0.001)
                    .ignoresSafeArea()
                    .contentShape(Rectangle())
                    .onTapGesture {
                        withAnimation(.spring(duration: 0.34, bounce: 0.2)) {
                            isIslandExpanded = false
                        }
                    }
                    .zIndex(55)
            }
        }
        .overlay(alignment: .top) {
            MacDynamicIslandView(topBarHeight: topBarH, isExpanded: $isIslandExpanded)
                .padding(.top, g)
        }
        .overlay {
            if let picker = appState.macMasteryPicker {
                ZStack {
                    Color.black.opacity(0.32)
                        .ignoresSafeArea()
                        .contentShape(Rectangle())
                        .onTapGesture {
                            withAnimation(.spring(duration: 0.24, bounce: 0.12)) {
                                appState.macMasteryPicker = nil
                            }
                        }

                    MasteryTargetPickerSheet(
                        candidate: picker.candidate,
                        queuedItems: picker.queuedItems,
                        onAdded: picker.onAdded,
                        onClose: {
                            withAnimation(.spring(duration: 0.24, bounce: 0.12)) {
                                appState.macMasteryPicker = nil
                            }
                        }
                    )
                    .frame(width: 560)
                    .frame(maxHeight: 640)
                    .padding(.vertical, 36)
                    .transition(reduceMotion ? .opacity : .scale(scale: 0.94).combined(with: .opacity))
                }
                .zIndex(90)
            }
        }
        .ignoresSafeArea(edges: .top)
        .animation(.spring(duration: 0.3, bounce: 0.12), value: appState.isDesktopSidebarVisible)
        .animation(.spring(duration: 0.26, bounce: 0.14), value: appState.macMasteryPicker?.id)
    }

    @ContentBuilder
    private func detailContent(for item: DesktopNavItem) -> some View {
        switch item {
        case .dashboard: DashboardView()
        case .automation: AutomationView()
        case .combat: CombatView()
        case .roguelike: RoguelikeView()
        case .training: TrainingView()
        case .tools: CustomToolsView()
        case .logs: LogsView()
        case .statistics: StatisticsView()
        case .config: ConfigView()
        case .security: AccountSecurityView()
        }
    }
}
#endif
