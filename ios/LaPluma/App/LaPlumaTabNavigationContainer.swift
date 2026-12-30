import SwiftUI

/// Wraps root tab content in a `NavigationStack` on iOS while passing through directly on macOS
/// so `MacRootShellView` owns the window chrome and uniform-gap top bar.
struct LaPlumaTabNavigationContainer<Content: View>: View {
    let content: Content

    init(@ContentBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        #if os(iOS)
        NavigationStack {
            content
        }
        #else
        content
        #endif
    }
}
