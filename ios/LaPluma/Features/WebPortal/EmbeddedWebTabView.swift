import LaPlumaCore
import SwiftUI
import WebKit

struct EmbeddedWebTabView: View {
    @Environment(AppState.self) private var appState
    let title: String
    let path: String

    @State private var reloadTrigger = 0

    var body: some View {
        NavigationStack {
            LaPlumaWebView(
                baseURL: appState.baseURL,
                path: path,
                client: appState.client,
                reloadTrigger: reloadTrigger
            )
            .ignoresSafeArea(edges: .bottom)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        reloadTrigger += 1
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                }
            }
        }
    }
}

struct MorePortalView: View {
    @Environment(AppState.self) private var appState
    @State private var navPath = NavigationPath()

    private struct WebDestination: Hashable {
        let title: String
        let path: String
    }

    var body: some View {
        NavigationStack(path: $navPath) {
            List {
                Section("功能工作区") {
                    linkRow("肉鸽", icon: "sparkles.rectangle.stack", path: "/app/roguelike")
                    linkRow("养成", icon: "target", path: "/app/training")
                    linkRow("小工具", icon: "wrench.and.screwdriver", path: "/app/tools")
                }

                Section("记录与设置") {
                    linkRow("日志", icon: "doc.text.magnifyingglass", path: "/app/logs")
                    linkRow("数据统计", icon: "chart.bar.xaxis", path: "/app/statistics")
                    linkRow("系统配置", icon: "gearshape.fill", path: "/app/config")
                }

                Section("客户端") {
                    LabeledContent("服务器", value: appState.serverURLString)
                    Button("退出登录", role: .destructive) {
                        Task { await appState.logout() }
                    }
                }
            }
            .navigationTitle("更多")
            .navigationDestination(for: WebDestination.self) { dest in
                LaPlumaWebView(
                    baseURL: appState.baseURL,
                    path: dest.path,
                    client: appState.client,
                    reloadTrigger: 0
                )
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(dest.title)
                .navigationBarTitleDisplayMode(.inline)
            }
            .onAppear {
                if let pending = appState.pendingWebPath {
                    appState.pendingWebPath = nil
                    let titleMap: [String: String] = [
                        "/app/roguelike": "肉鸽",
                        "/app/training": "养成",
                        "/app/tools": "小工具",
                        "/app/logs": "日志",
                        "/app/statistics": "数据统计",
                        "/app/config": "系统配置",
                    ]
                    navPath.append(WebDestination(title: titleMap[pending] ?? "详情", path: pending))
                }
            }
        }
    }

    private func linkRow(_ title: String, icon: String, path: String) -> some View {
        NavigationLink(value: WebDestination(title: title, path: path)) {
            Label(title, systemImage: icon)
        }
    }
}

/// WKWebView wrapper that bridges the native URLSession cookies / PAT token and strips
/// duplicate web navigation chrome so embedded pages feel native inside iOS 26 TabView.
struct LaPlumaWebView: UIViewRepresentable {
    let baseURL: URL
    let path: String
    let client: LaPlumaClient
    let reloadTrigger: Int

    private static let hideChromeScript = """
    (function() {
      const style = document.createElement('style');
      style.textContent = `
        .la-pluma-tabbar, .la-pluma-navbar, .la-pluma-island-layer { display: none !important; }
        .la-pluma-content { padding-top: 12px !important; padding-bottom: 24px !important; }
        .la-pluma-scroll-host { -webkit-mask-image: none !important; mask-image: none !important; }
      `;
      document.documentElement.appendChild(style);
    })();
    """

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        let script = WKUserScript(source: Self.hideChromeScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        config.userContentController.addUserScript(script)

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = .systemGroupedBackground
        webView.scrollView.backgroundColor = .systemGroupedBackground
        loadAuthenticated(webView: webView, coordinator: context.coordinator)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        let target = baseURL.absoluteString + path
        if context.coordinator.lastURL != target || context.coordinator.lastReloadTrigger != reloadTrigger {
            context.coordinator.lastReloadTrigger = reloadTrigger
            loadAuthenticated(webView: webView, coordinator: context.coordinator)
        }
    }

    private func loadAuthenticated(webView: WKWebView, coordinator: Coordinator) {
        let targetString = baseURL.absoluteString + path
        coordinator.lastURL = targetString
        guard let url = URL(string: targetString) else { return }

        Task { @MainActor in
            let cookies = await client.cookiesForWebView()
            let token = await client.currentBearerToken()
            let store = webView.configuration.websiteDataStore.httpCookieStore
            for cookie in cookies {
                await store.setCookie(cookie)
            }
            if let token, !token.isEmpty {
                let escaped = token.replacingOccurrences(of: "'", with: "\\'")
                let js = "try { localStorage.setItem('la-pluma-access-token', '\(escaped)'); } catch(e) {}"
                let tokenScript = WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)
                webView.configuration.userContentController.addUserScript(tokenScript)
            }
            webView.load(URLRequest(url: url))
        }
    }

    final class Coordinator {
        var lastURL: String?
        var lastReloadTrigger = 0
    }
}
