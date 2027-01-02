import SwiftUI
#if os(macOS)
import AppKit
#endif

#if os(iOS)
@main
struct LaPlumaApp: App {
    @UIApplicationDelegateAdaptor(OrientationLockManager.self) private var appDelegate
    @State private var appState = AppState()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        URLCache.shared = URLCache(
            memoryCapacity: 50 * 1024 * 1024,
            diskCapacity: 200 * 1024 * 1024,
            diskPath: "la-pluma-assets-cache"
        )
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if appState.isAuthenticated {
                    RootTabView()
                } else {
                    ServerConnectView()
                }
            }
            .scrollIndicators(.never)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .environment(appState)
            .onAppear {
                appState.applyPlatformAppearance()
            }
            .task {
                appState.applyPlatformAppearance()
                await appState.bootstrap()
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active, appState.isAuthenticated {
                    Task { await appState.refreshDashboard() }
                }
            }
        }
    }
}

#elseif os(macOS)
@main
struct LaPlumaApp: App {
    @NSApplicationDelegateAdaptor(MacAppDelegate.self) private var appDelegate
    @State private var appState = AppState()
    @State private var backend = LocalBackendManager()
    @Environment(\.openWindow) private var openWindow

    init() {
        URLCache.shared = URLCache(
            memoryCapacity: 80 * 1024 * 1024,
            diskCapacity: 300 * 1024 * 1024,
            diskPath: "la-pluma-assets-cache"
        )
    }

    var body: some Scene {
        WindowGroup("La Pluma", id: "main") {
            MacRootShellView()
                .scrollIndicators(.never)
                .environment(appState)
                .environment(backend)
                .frame(minWidth: 1020, minHeight: 660)
                .onAppear {
                    appState.applyPlatformAppearance()
                }
                .task {
                    appState.applyPlatformAppearance()
                    await bootstrapMacApp()
                }
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
                    Task { await appState.refreshDashboardIfStale(minAge: 5) }
                }
        }
        .defaultSize(width: 1280, height: 820)
        .windowStyle(.hiddenTitleBar)
        .commands {
            CommandGroup(after: .appInfo) {
                Button("检查更新…", action: openUpdateCheck)
                Divider()
                Button("打开数据目录", action: MacDesktopServices.openDataDirectory)
                Button("打开日志目录", action: MacDesktopServices.openLogsDirectory)
            }

            CommandMenu("导航") {
                navShortcutButton(.dashboard, key: "1")
                navShortcutButton(.automation, key: "2")
                navShortcutButton(.combat, key: "3")
                navShortcutButton(.roguelike, key: "4")
                navShortcutButton(.training, key: "5")
                navShortcutButton(.tools, key: "6")
                Divider()
                navShortcutButton(.logs, key: "7")
                navShortcutButton(.statistics, key: "8")
                navShortcutButton(.config, key: "9")
                navShortcutButton(.security, key: "0")
                Divider()
                Button(appState.isDesktopSidebarVisible ? "隐藏侧边栏" : "显示侧边栏", action: toggleSidebar)
                    .keyboardShortcut("s", modifiers: [.command, .option])
                Button("刷新数据", action: refreshDashboard)
                    .keyboardShortcut("r", modifiers: .command)
            }
        }

        MenuBarExtra {
            MacMenuBarView()
                .scrollIndicators(.never)
                .environment(appState)
                .environment(backend)
                .onAppear {
                    appState.applyPlatformAppearance()
                }
        } label: {
            Image(systemName: menuBarSymbolName)
                .accessibilityLabel("La Pluma")
        }
        .menuBarExtraStyle(.window)
    }

    private func bootstrapMacApp() async {
        appDelegate.backend = backend
        appDelegate.onReopenMainWindow = {
            openWindow(id: "main")
        }
        if backend.connectionMode == .local {
            let ready = await backend.startIfNeeded()
            if ready {
                await appState.switchServerURL(backend.localBaseURLString)
            } else {
                appState.isBootstrapping = false
            }
        } else {
            await appState.bootstrap()
        }
    }

    private func openUpdateCheck() {
        appState.showUpdateSheet = true
        Task { await appState.refreshAppUpdate(force: true) }
    }

    private func toggleSidebar() {
        withAnimation(.spring(duration: 0.3, bounce: 0.12)) {
            appState.isDesktopSidebarVisible.toggle()
        }
    }

    private func refreshDashboard() {
        Task { await appState.refreshDashboard(forceSklandSync: true) }
    }

    private func navShortcutButton(_ item: DesktopNavItem, key: KeyEquivalent) -> some View {
        Button(item.title) {
            appState.activeDesktopNav = item
        }
        .keyboardShortcut(key, modifiers: .command)
    }

    private var menuBarSymbolName: String {
        if !appState.serviceOnline { "exclamationmark.circle" }
        else if appState.isFlowRunning { "play.circle.fill" }
        else if appState.isMasteryRunning { "sparkles" }
        else { "feather" }
    }
}
#endif
