#if os(macOS)
import SwiftUI

/// Configures the host macOS window for an edge-to-edge uniform-gap Liquid Glass chrome:
/// transparent 52pt titlebar with zero system divider, draggable background, and traffic lights
/// aligned with the 16pt outer margin and 36pt custom Liquid Glass top bar (center y = 34pt).
struct MacWindowChromeAccessor: NSViewRepresentable {
    var trafficLightLeading: CGFloat = 16
    var trafficLightCenterFromTop: CGFloat = 34

    func makeCoordinator() -> Coordinator {
        Coordinator(leading: trafficLightLeading, centerFromTop: trafficLightCenterFromTop)
    }

    func makeNSView(context: Context) -> ChromeObserverView {
        let view = ChromeObserverView()
        let coordinator = context.coordinator
        view.onAttachWindow = { window in
            coordinator.attach(to: window)
        }
        return view
    }

    func updateNSView(_ nsView: ChromeObserverView, context: Context) {
        context.coordinator.leading = trafficLightLeading
        context.coordinator.centerFromTop = trafficLightCenterFromTop
        if let window = nsView.window {
            context.coordinator.attach(to: window)
        }
    }

    final class ChromeObserverView: NSView {
        var onAttachWindow: ((NSWindow) -> Void)?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let window {
                onAttachWindow?(window)
            }
        }

        override func layout() {
            super.layout()
            if let window {
                onAttachWindow?(window)
            }
        }
    }

    @MainActor
    final class Coordinator: NSObject {
        var leading: CGFloat
        var centerFromTop: CGFloat
        private weak var observedWindow: NSWindow?
        nonisolated(unsafe) private var observers: [NSObjectProtocol] = []
        private var isAdjustingLights = false

        init(leading: CGFloat, centerFromTop: CGFloat) {
            self.leading = leading
            self.centerFromTop = centerFromTop
        }

        deinit {
            for token in observers {
                NotificationCenter.default.removeObserver(token)
            }
        }

        func attach(to window: NSWindow) {
            if observedWindow !== window {
                for token in observers {
                    NotificationCenter.default.removeObserver(token)
                }
                observers.removeAll()
                observedWindow = window

                window.titleVisibility = .hidden
                window.titlebarAppearsTransparent = true
                window.titlebarSeparatorStyle = .none
                window.isMovableByWindowBackground = true
                if !window.styleMask.contains(.fullSizeContentView) {
                    window.styleMask.insert(.fullSizeContentView)
                }
                if window.toolbar == nil {
                    let toolbar = NSToolbar(identifier: "LaPlumaChromeSpacerToolbar")
                    window.toolbar = toolbar
                }
                window.toolbarStyle = .unified

                let names: [Notification.Name] = [
                    NSWindow.didResizeNotification,
                    NSWindow.didEndLiveResizeNotification,
                    NSWindow.didBecomeKeyNotification,
                    NSWindow.didResignKeyNotification,
                    NSWindow.didExitFullScreenNotification,
                ]
                for name in names {
                    let token = NotificationCenter.default.addObserver(
                        forName: name,
                        object: window,
                        queue: .main
                    ) { [weak self, weak window] _ in
                        Task { @MainActor [weak self, weak window] in
                            guard let self, let window else { return }
                            self.layoutTrafficLights(in: window)
                        }
                    }
                    observers.append(token)
                }

                // Re-apply after AppKit lays out the newly attached 52pt unified toolbar container
                Task { @MainActor [weak self, weak window] in
                    guard let self, let window else { return }
                    self.observeTrafficLightContainer(in: window)
                    self.layoutTrafficLights(in: window)
                }
            }
            layoutTrafficLights(in: window)
        }

        private func observeTrafficLightContainer(in window: NSWindow) {
            guard let closeBtn = window.standardWindowButton(.closeButton) else { return }
            closeBtn.postsFrameChangedNotifications = true
            let targets: [NSView] = [closeBtn, closeBtn.superview].compactMap { $0 }
            for view in targets {
                view.postsFrameChangedNotifications = true
                let token = NotificationCenter.default.addObserver(
                    forName: NSView.frameDidChangeNotification,
                    object: view,
                    queue: .main
                ) { [weak self, weak window] _ in
                    Task { @MainActor [weak self, weak window] in
                        guard let self, let window else { return }
                        self.layoutTrafficLights(in: window)
                    }
                }
                observers.append(token)
            }
        }

        func layoutTrafficLights(in window: NSWindow) {
            guard !isAdjustingLights, !window.styleMask.contains(.fullScreen) else { return }
            let types: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
            let buttons = types.compactMap { window.standardWindowButton($0) }
            guard buttons.count == 3, let container = buttons[0].superview else { return }

            isAdjustingLights = true
            defer { isAdjustingLights = false }

            let spacing: CGFloat = 20
            for (idx, btn) in buttons.enumerated() {
                let h = btn.frame.height
                let targetY: CGFloat
                if container.isFlipped {
                    targetY = centerFromTop - h / 2
                } else {
                    targetY = container.bounds.height - centerFromTop - h / 2
                }
                let x = leading + CGFloat(idx) * spacing
                if abs(btn.frame.origin.x - x) > 0.5 || abs(btn.frame.origin.y - targetY) > 0.5 {
                    btn.setFrameOrigin(NSPoint(x: x, y: targetY))
                }
            }
        }
    }
}
#endif
