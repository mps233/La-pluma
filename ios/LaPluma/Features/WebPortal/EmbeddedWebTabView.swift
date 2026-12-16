import LaPlumaCore
import SwiftUI
import UIKit
import WebKit

struct EmbeddedWebTabView: View {
    @Environment(AppState.self) private var appState
    let title: String
    let path: String

    @State private var reloadTrigger = 0
    @State private var isLoading = false

    var body: some View {
        NavigationStack {
            ZStack(alignment: .top) {
                LaPlumaWebView(
                    baseURL: appState.baseURL,
                    path: path,
                    theme: appState.themePreference,
                    client: appState.client,
                    reloadTrigger: reloadTrigger,
                    isLoading: $isLoading
                )
                .ignoresSafeArea(edges: .bottom)

                if isLoading {
                    ProgressView()
                        .progressViewStyle(.linear)
                        .tint(Color.accentColor)
                }
            }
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
    @State private var detailReloadTrigger = 0
    @State private var detailLoading = false

    private enum NativeDestination: Hashable {
        case training
        case logs
        case statistics
        case roguelike
        case tools
        case security
    }

    private struct WebDestination: Hashable {
        let title: String
        let path: String
    }

    var body: some View {
        NavigationStack(path: $navPath) {
            ScrollView {
                VStack(spacing: 14) {
                    // 2-Column Bento Workspace Grid
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                        bentoTile(
                            dest: .roguelike,
                            title: "集成战略",
                            subtitle: "肉鸽与生息演算",
                            icon: "sparkles.rectangle.stack",
                            tint: .purple
                        )
                        bentoTile(
                            dest: .training,
                            title: "干员养成",
                            subtitle: "精二规划与自动专精",
                            icon: "target",
                            tint: .accentColor
                        )
                        bentoTile(
                            dest: .statistics,
                            title: "数据统计",
                            subtitle: "理智趋势与掉落汇总",
                            icon: "chart.bar.xaxis",
                            tint: .blue
                        )
                        bentoTile(
                            dest: .logs,
                            title: "运行日志",
                            subtitle: "实时流与历史档案",
                            icon: "doc.text.magnifyingglass",
                            tint: .green
                        )
                        bentoTile(
                            dest: .tools,
                            title: "小工具",
                            subtitle: "识别与扩展脚本",
                            icon: "wrench.and.screwdriver",
                            tint: .orange
                        )
                        bentoTile(
                            dest: .security,
                            title: "账号安全",
                            subtitle: "设备会话与 PAT",
                            icon: "key.shield.fill",
                            tint: .red
                        )
                    }

                    // Appearance & Client Summary Card
                    LaPlumaSectionCard(
                        icon: "paintbrush.fill",
                        title: "外观与连接",
                        subtitle: appState.serverURLString,
                        tint: .accentColor
                    ) {
                        LaPlumaBadge(
                            text: "v\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0") (\(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"))",
                            tint: .accentColor
                        )
                    } bodyContent: {
                        VStack(spacing: 12) {
                            LaPlumaSegmentedBar(
                                options: AppThemePreference.allCases,
                                selection: Bindable(appState).themePreference,
                                label: { $0.label },
                                icon: { $0.iconName }
                            )

                            Button {
                                Task { await appState.logout() }
                            } label: {
                                Label("退出登录并切换服务器", systemImage: "rectangle.portrait.and.arrow.right")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 30)
                            }
                            .buttonStyle(.glass)
                            .tint(.red)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .background { LaPlumaBackdrop() }
            .navigationTitle("更多")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: NativeDestination.self) { dest in
                switch dest {
                case .training: TrainingView()
                case .logs: LogsView()
                case .statistics: StatisticsView()
                case .roguelike: RoguelikeView()
                case .tools: CustomToolsView()
                case .security: AccountSecurityView()
                }
            }
            .navigationDestination(for: WebDestination.self) { dest in
                ZStack(alignment: .top) {
                    LaPlumaWebView(
                        baseURL: appState.baseURL,
                        path: dest.path,
                        theme: appState.themePreference,
                        client: appState.client,
                        reloadTrigger: detailReloadTrigger,
                        isLoading: $detailLoading
                    )
                    .ignoresSafeArea(edges: .bottom)

                    if detailLoading {
                        ProgressView()
                            .progressViewStyle(.linear)
                            .tint(Color.accentColor)
                    }
                }
                .navigationTitle(dest.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            detailReloadTrigger += 1
                        } label: {
                            Image(systemName: "arrow.clockwise")
                        }
                    }
                }
            }
            .onAppear {
                if let pending = appState.pendingWebPath {
                    appState.pendingWebPath = nil
                    switch pending {
                    case "/app/training":
                        navPath.append(NativeDestination.training)
                    case "/app/logs":
                        navPath.append(NativeDestination.logs)
                    case "/app/statistics":
                        navPath.append(NativeDestination.statistics)
                    case "/app/roguelike":
                        navPath.append(NativeDestination.roguelike)
                    case "/app/tools":
                        navPath.append(NativeDestination.tools)
                    case "/app/security":
                        navPath.append(NativeDestination.security)
                    default:
                        navPath.append(WebDestination(title: "详情", path: pending))
                    }
                }
            }
        }
    }

    private func bentoTile(
        dest: NativeDestination,
        title: String,
        subtitle: String,
        icon: String,
        tint: Color
    ) -> some View {
        NavigationLink(value: dest) {
            LaPlumaCard(cornerRadius: 18, padding: 14) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Image(systemName: icon)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(tint)
                            .frame(width: 34, height: 34)
                            .background(tint.opacity(0.16), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.tertiary)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title)
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(.primary)
                        Text(subtitle)
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
            }
        }
        .buttonStyle(.plain)
    }
}

/// WKWebView wrapper that bridges the native URLSession cookies / PAT token,
/// syncs the iOS theme preference, adds pull-to-refresh, and strips duplicate web
/// navigation chrome at document-start so embedded pages feel seamless inside iOS 26 TabView.
struct LaPlumaWebView: UIViewRepresentable {
    let baseURL: URL
    let path: String
    let theme: AppThemePreference
    let client: LaPlumaClient
    let reloadTrigger: Int
    @Binding var isLoading: Bool

    private static let hideChromeScript = """
    (function() {
      const css = `
        .la-pluma-tabbar,
        .la-pluma-navbar,
        .la-pluma-sidebar,
        .la-pluma-sidebar-toggle,
        .la-pluma-island-layer,
        .la-pluma-island-host { display: none !important; }
        .la-pluma-page,
        .la-pluma-page-body,
        .la-pluma-scroll-host {
          padding-top: 0 !important;
          margin-top: 0 !important;
          -webkit-mask-image: none !important;
          mask-image: none !important;
        }
        .la-pluma-content {
          padding-top: 10px !important;
          padding-bottom: 96px !important;
        }
      `;
      function inject() {
        if (document.getElementById('la-pluma-ios-embed-style')) return;
        const style = document.createElement('style');
        style.id = 'la-pluma-ios-embed-style';
        style.textContent = css;
        (document.head || document.documentElement).appendChild(style);
      }
      inject();
      document.addEventListener('DOMContentLoaded', inject, { once: true });
    })();
    """

    private static func themeSyncScript(_ theme: AppThemePreference) -> String {
        let value = theme.rawValue
        return """
        (function() {
          try {
            var raw = localStorage.getItem('la-pluma-ui');
            var parsed = raw ? JSON.parse(raw) : { state: {}, version: 0 };
            if (!parsed.state) parsed.state = {};
            parsed.state.theme = '\(value)';
            localStorage.setItem('la-pluma-ui', JSON.stringify(parsed));
            var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
            var resolved = '\(value)' === 'system' ? (prefersDark ? 'dark' : 'light') : '\(value)';
            document.documentElement.dataset.theme = resolved;
            document.documentElement.classList.toggle('dark', resolved === 'dark');
          } catch (e) {}
        })();
        """
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(isLoading: $isLoading)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        let chromeScript = WKUserScript(source: Self.hideChromeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        let themeScript = WKUserScript(source: Self.themeSyncScript(theme), injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(chromeScript)
        config.userContentController.addUserScript(themeScript)

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = .systemGroupedBackground
        webView.scrollView.backgroundColor = .systemGroupedBackground
        webView.allowsBackForwardNavigationGestures = true

        let refreshControl = UIRefreshControl()
        refreshControl.addTarget(context.coordinator, action: #selector(Coordinator.handleRefresh(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refreshControl
        context.coordinator.webView = webView

        loadAuthenticated(webView: webView, coordinator: context.coordinator)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        if context.coordinator.lastTheme != theme {
            context.coordinator.lastTheme = theme
            webView.evaluateJavaScript(Self.themeSyncScript(theme))
        }
        let target = baseURL.absoluteString + path
        if context.coordinator.lastURL != target || context.coordinator.lastReloadTrigger != reloadTrigger {
            context.coordinator.lastReloadTrigger = reloadTrigger
            loadAuthenticated(webView: webView, coordinator: context.coordinator)
        }
    }

    private func loadAuthenticated(webView: WKWebView, coordinator: Coordinator) {
        let targetString = baseURL.absoluteString + path
        coordinator.lastURL = targetString
        coordinator.lastTheme = theme
        let sep = targetString.contains("?") ? "&" : "?"
        guard let url = URL(string: "\(targetString)\(sep)iosEmbed=1") else { return }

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

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        @Binding var isLoading: Bool
        weak var webView: WKWebView?
        var lastURL: String?
        var lastReloadTrigger = 0
        var lastTheme: AppThemePreference?

        init(isLoading: Binding<Bool>) {
            _isLoading = isLoading
        }

        @objc func handleRefresh(_ sender: UIRefreshControl) {
            webView?.reload()
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            isLoading = true
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            isLoading = false
            webView.scrollView.refreshControl?.endRefreshing()
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            isLoading = false
            webView.scrollView.refreshControl?.endRefreshing()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            isLoading = false
            webView.scrollView.refreshControl?.endRefreshing()
        }
    }
}
