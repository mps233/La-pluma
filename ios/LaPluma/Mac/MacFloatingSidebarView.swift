#if os(macOS)
import LaPlumaCore
import SwiftUI

struct MacFloatingSidebarView: View {
    @Environment(AppState.self) private var appState
    @Environment(LocalBackendManager.self) private var backend
    @Environment(\.colorScheme) private var colorScheme

    let cachedLANIP: String?
    @State private var hoveredNav: DesktopNavItem?
    @State private var hoveredBrand = false
    @State private var searchQuery = ""

    private var trimmedQuery: String {
        searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var filteredPrimary: [DesktopNavItem] {
        filterItems(DesktopNavItem.primaryGroup)
    }

    private var filteredSecondary: [DesktopNavItem] {
        filterItems(DesktopNavItem.secondaryGroup)
    }

    var body: some View {
        VStack(spacing: 0) {
            sidebarHeader

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)
                .padding(.horizontal, 12)

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if !filteredPrimary.isEmpty {
                        sidebarGroup(title: "任务与执行", items: filteredPrimary)
                    }
                    if !filteredSecondary.isEmpty {
                        sidebarGroup(title: "记录与设置", items: filteredSecondary)
                    }
                    if filteredPrimary.isEmpty && filteredSecondary.isEmpty {
                        Text("未找到匹配的工作区")
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.vertical, 20)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }
            .scrollIndicators(.never)

            Rectangle()
                .fill(LaPlumaPalette.divider(colorScheme))
                .frame(height: 1)
                .padding(.horizontal, 12)

            sidebarFooter
        }
        .frame(width: 216)
        .frame(maxHeight: .infinity)
        .glassEffect(.regular, in: .rect(cornerRadius: LaPlumaMetrics.cardCornerRadius))
        .overlay {
            RoundedRectangle(cornerRadius: LaPlumaMetrics.cardCornerRadius)
                .strokeBorder(
                    colorScheme == .dark ? Color.white.opacity(0.11) : Color.black.opacity(0.06),
                    lineWidth: 0.75
                )
        }
        .shadow(
            color: Color.black.opacity(colorScheme == .dark ? 0.34 : 0.10),
            radius: 16,
            y: 5
        )
        .task {
            if appState.dailyOperatorQuote == .defaultDaily {
                await appState.refreshDailyOperatorQuote()
            }
        }
    }

    // MARK: - Header (Search + Daily Operator Identity)

    private var sidebarHeader: some View {
        let quote = appState.dailyOperatorQuote

        return VStack(alignment: .leading, spacing: 10) {
            MacNativeSearchField(
                text: $searchQuery,
                placeholder: "搜索工作区",
                onSubmit: jumpToFirstSearchMatch
            )
            .controlSize(.extraLarge)
            .frame(height: 36)

            HStack(spacing: 10) {
                dailyOperatorAvatar(operatorId: quote.operatorId)

                VStack(alignment: .leading, spacing: 1.5) {
                    Text(quote.operator)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text(quote.quote)
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 4)
            .frame(minHeight: 40)
            .help("\(quote.operator)：\(quote.quote)")
        }
        .padding(.horizontal, 12)
        .padding(.top, 12)
        .padding(.bottom, 10)
    }

    @ViewBuilder
    private func dailyOperatorAvatar(operatorId: String) -> some View {
        let avatarURL = LaPlumaClient.operatorAvatarURL(baseURL: appState.baseURL, charID: operatorId)
        Group {
            if let avatarURL {
                AsyncImage(url: avatarURL) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    } else {
                        brandMarkFallbackAvatar
                    }
                }
            } else {
                brandMarkFallbackAvatar
            }
        }
        .frame(width: 34, height: 34)
        .clipShape(.circle)
        .overlay {
            Circle()
                .strokeBorder(
                    Color.primary.opacity(colorScheme == .dark ? 0.14 : 0.10),
                    lineWidth: 1
                )
        }
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.24 : 0.08), radius: 3, y: 1)
        .accessibilityHidden(true)
    }

    private var brandMarkFallbackAvatar: some View {
        Image(.brandMark)
            .resizable()
            .scaledToFit()
            .padding(4)
            .background(LaPlumaPalette.cardMutedFill(colorScheme))
    }

    // MARK: - Nav Groups

    private func sidebarGroup(title: String, items: [DesktopNavItem]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(.tertiary)
                .padding(.horizontal, 10)
                .padding(.bottom, 4)

            ForEach(items) { item in
                let isSelected = appState.activeDesktopNav == item
                let isHovered = hoveredNav == item
                Button {
                    appState.activeDesktopNav = item
                    if !searchQuery.isEmpty {
                        searchQuery = ""
                        NSApp.keyWindow?.makeFirstResponder(nil)
                    }
                } label: {
                    HStack(spacing: 10) {
                        LaPlumaGlyphView(item.glyphName, size: 16)
                            .foregroundStyle(
                                isSelected
                                    ? Color.white
                                    : (isHovered ? Color.primary.opacity(0.86) : Color.secondary)
                            )
                            .frame(width: 18, height: 18)

                        Text(item.title)
                            .font(.system(size: 13.5, weight: isSelected ? .semibold : .medium))
                            .foregroundStyle(
                                isSelected
                                    ? Color.white
                                    : (isHovered ? Color.primary : Color.primary.opacity(0.82))
                            )

                        Spacer(minLength: 0)

                        if item == .automation && appState.isFlowRunning {
                            Circle()
                                .fill(isSelected ? Color.white : Color.green)
                                .frame(width: 7, height: 7)
                        } else if item == .training && appState.isMasteryRunning {
                            Circle()
                                .fill(isSelected ? Color.white : Color.laPlumaMasteryAccent(colorScheme))
                                .frame(width: 7, height: 7)
                        }
                    }
                    .padding(.horizontal, 10)
                    .frame(height: 36)
                    .background {
                        if isSelected {
                            selectedItemBackground
                        } else if isHovered {
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(Color.primary.opacity(colorScheme == .dark ? 0.065 : 0.055))
                        }
                    }
                    .contentShape(.rect(cornerRadius: 10))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                .onHover { hovering in
                    hoveredNav = hovering ? item : (hoveredNav == item ? nil : hoveredNav)
                }
            }
        }
    }

    private var selectedItemBackground: some View {
        RoundedRectangle(cornerRadius: 10, style: .continuous)
            .fill(
                LinearGradient(
                    colors: [
                        Color.accentColor.opacity(0.92),
                        Color.accentColor,
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
            .overlay {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(Color.white.opacity(0.22), lineWidth: 0.5)
            }
            .shadow(color: Color.accentColor.opacity(0.32), radius: 6, y: 2)
    }

    // MARK: - Footer (Brand + Version + Update Badge)

    private var sidebarFooter: some View {
        let lanSubtitle: String? = (backend.connectionMode == .local && backend.lanAccessEnabled)
            ? cachedLANIP.map { "LAN \($0):\(backend.localPort)" }
            : nil

        return HStack(spacing: 8) {
            Button {
                appState.activeDesktopNav = .dashboard
            } label: {
                HStack(spacing: 10) {
                    Image(.brandMark)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 34, height: 34)
                        .shadow(color: .black.opacity(0.16), radius: 4, y: 2)
                        .accessibilityHidden(true)

                    VStack(alignment: .leading, spacing: 1) {
                        Text("La Pluma")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        Text(lanSubtitle ?? "v\(currentVersion)")
                            .font(.system(size: 11, weight: .medium).monospacedDigit())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 6)
                .frame(height: 40)
                .background(
                    hoveredBrand ? Color.primary.opacity(colorScheme == .dark ? 0.06 : 0.05) : Color.clear,
                    in: .rect(cornerRadius: 10)
                )
                .contentShape(.rect(cornerRadius: 10))
            }
            .buttonStyle(.plain)
            .onHover { hovering in
                hoveredBrand = hovering
            }
            .help(lanSubtitle.map { "La Pluma v\(currentVersion) · \($0)" } ?? "La Pluma v\(currentVersion) · 返回控制台")

            if appState.appUpdateStatus?.hasUpdate == true {
                Button("查看新版本更新", systemImage: "arrow.down.to.line") {
                    appState.showUpdateSheet = true
                }
                .labelStyle(.iconOnly)
                .font(.system(size: 12.5, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 28, height: 28)
                .background(Color.accentColor, in: .circle)
                .overlay {
                    Circle().strokeBorder(Color.white.opacity(0.24), lineWidth: 0.5)
                }
                .shadow(color: Color.accentColor.opacity(0.42), radius: 5, y: 2)
                .buttonStyle(.plain)
                .help("发现新版本 v\(appState.appUpdateStatus?.latestVersion ?? "")，点击更新")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

    // MARK: - Search Helpers

    private func filterItems(_ items: [DesktopNavItem]) -> [DesktopNavItem] {
        let q = trimmedQuery.lowercased()
        guard !q.isEmpty else { return items }
        return items.filter { item in
            item.title.lowercased().contains(q)
                || item.rawValue.lowercased().contains(q)
                || searchKeywords(for: item).contains(where: { $0.lowercased().contains(q) })
        }
    }

    private func jumpToFirstSearchMatch() {
        guard let target = filteredPrimary.first ?? filteredSecondary.first else { return }
        appState.activeDesktopNav = target
        searchQuery = ""
        NSApp.keyWindow?.makeFirstResponder(nil)
    }

    private func searchKeywords(for item: DesktopNavItem) -> [String] {
        switch item {
        case .dashboard: ["首页", "理智", "面板", "模拟器", "概览", "dashboard"]
        case .automation: ["流程", "每日", "定时", "通知", "webhook", "基建", "公招", "刷图"]
        case .combat: ["抄作业", "保全", "悖论", "作战", "copilot", "sss"]
        case .roguelike: ["集成战略", "生息演算", "萨卡兹", "萨米", "水月", "傀影"]
        case .training: ["精二", "精英化", "专精", "干员养成", "材料"]
        case .tools: ["像素", "画板", "工具"]
        case .logs: ["实时日志", "历史日志", "asst"]
        case .statistics: ["干员识别", "仓库", "掉落", "统计"]
        case .config: ["设置", "adb", "更新", "系统", "安全", "成员", "森空岛"]
        case .security: ["账号", "密码", "密钥", "安全"]
        }
    }

    private var currentVersion: String {
        (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "1.2.1"
    }
}

private struct MacNativeSearchField: NSViewRepresentable {
    @Binding var text: String
    let placeholder: String
    let onSubmit: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeNSView(context: Context) -> NSSearchField {
        let field = NSSearchField()
        field.placeholderString = placeholder
        field.controlSize = .extraLarge
        field.bezelStyle = .roundedBezel
        field.font = .systemFont(ofSize: 13)
        field.sendsSearchStringImmediately = true
        field.sendsWholeSearchString = false
        field.focusRingType = .default
        field.delegate = context.coordinator
        field.target = context.coordinator
        field.action = #selector(Coordinator.handleAction(_:))
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }

    func updateNSView(_ nsView: NSSearchField, context: Context) {
        context.coordinator.parent = self
        if nsView.controlSize != .extraLarge {
            nsView.controlSize = .extraLarge
        }
        if nsView.placeholderString != placeholder {
            nsView.placeholderString = placeholder
        }
        let isComposing = (nsView.currentEditor() as? NSTextView)?.hasMarkedText() == true
        if !isComposing && nsView.stringValue != text {
            nsView.stringValue = text
        }
    }

    @MainActor
    final class Coordinator: NSObject, NSSearchFieldDelegate {
        var parent: MacNativeSearchField

        init(parent: MacNativeSearchField) {
            self.parent = parent
        }

        func controlTextDidChange(_ obj: Notification) {
            guard let field = obj.object as? NSSearchField else { return }
            let isComposing = (field.currentEditor() as? NSTextView)?.hasMarkedText() == true
            if !isComposing && parent.text != field.stringValue {
                parent.text = field.stringValue
            }
        }

        @objc func handleAction(_ sender: NSSearchField) {
            if parent.text != sender.stringValue {
                parent.text = sender.stringValue
            }
        }

        func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
            if commandSelector == #selector(NSResponder.insertNewline(_:)) {
                if !textView.hasMarkedText() {
                    parent.onSubmit()
                    return true
                }
            } else if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
                if !parent.text.isEmpty {
                    parent.text = ""
                } else {
                    control.window?.makeFirstResponder(nil)
                }
                return true
            }
            return false
        }
    }
}
#endif
