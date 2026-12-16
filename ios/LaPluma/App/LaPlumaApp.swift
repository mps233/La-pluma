import SwiftUI
import UIKit

@MainActor
final class OrientationLockManager: NSObject, UIApplicationDelegate {
    static var allowedMask: UIInterfaceOrientationMask = .portrait

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        Self.allowedMask
    }

    static func lock(_ mask: UIInterfaceOrientationMask, preferred: UIInterfaceOrientationMask? = nil) {
        allowedMask = mask
        guard let scene = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first
        else { return }

        scene.windows.first?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        let target = preferred ?? mask
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: target)) { _ in }
    }
}

@main
struct LaPlumaApp: App {
    @UIApplicationDelegateAdaptor(OrientationLockManager.self) private var appDelegate
    @State private var appState = AppState()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            Group {
                if appState.isAuthenticated {
                    RootTabView()
                } else {
                    ServerConnectView()
                }
            }
            .environment(appState)
            .preferredColorScheme(appState.preferredColorScheme)
            .task {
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
