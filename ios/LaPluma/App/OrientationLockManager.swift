#if os(iOS)
import SwiftUI

@MainActor
final class OrientationLockManager: NSObject, UIApplicationDelegate {
    static var allowedMask: UIInterfaceOrientationMask = .allButUpsideDown

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        Self.allowedMask
    }

    static func lock(_ mask: UIInterfaceOrientationMask, preferred: UIInterfaceOrientationMask? = nil) {
        allowedMask = mask
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else {
            return
        }

        scene.windows.first(where: \.isKeyWindow)?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        let target = preferred ?? mask
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: target)) { _ in }
    }
}
#endif
