import LaPlumaCore
import SwiftUI
#if os(macOS)
import AppKit
import UniformTypeIdentifiers
#endif

struct LogsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum ContentMode: String, CaseIterable, Identifiable {
        case summary = "摘要"
        case raw = "原始"
        var id: String { rawValue }
    }

    private struct DisplayLogRow: Identifiable {
        let entry: RealtimeLogEntry
        let repeatCount: Int
        var id: String { entry.id }
    }

    @State private var entries: [RealtimeLogEntry] = []
    @State private var filterLevel: LogLevel? = nil
    @State private var contentMode: ContentMode = .summary
    @State private var searchText = ""
    @State private var autoScroll = true
    @State private var runOnly = false
    @State private var collapseRepeats = true
    @State private var expandedRawIDs: Set<String> = []
    @State private var showCleanupConfirm = false
    @State private var showClearViewConfirm = false
    @State private var logFiles: [LogFileInfo] = []
    @State private var showFilesSheet = false
    @State private var selectedHistoryFile: LogFileInfo?
    @State private var historyEntries: [RealtimeLogEntry] = []
    @State private var isLoadingHistoryFile = false
    @State private var historyLoadError: String?
    @State private var isLoading = false
    @State private var emptyPollCount = 0

    private var activeEntries: [RealtimeLogEntry] {
        selectedHistoryFile == nil ? entries : historyEntries
    }

    private var filteredEntries: [RealtimeLogEntry] {
        var source = activeEntries
        if selectedHistoryFile == nil && runOnly,
           let lastRunStart = source.lastIndex(where: { entry in
               let msg = entry.message + " " + entry.rawMessage
               return msg.contains("开始执行") || msg.contains("启动任务") || msg.contains("TaskStart") || msg.contains("run_started")
           }) {
            source = Array(source[lastRunStart...])
        }
        return source.filter { entry in
            if let filterLevel {
                if entry.level != filterLevel { return false }
            } else if contentMode == .summary && entry.level == .debug {
                return false
            }
            let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !q.isEmpty {
                let text = contentMode == .raw ? entry.rawMessage : entry.message
                return text.localizedStandardContains(q)
            }
            return true
        }
    }

    private var displayRows: [DisplayLogRow] {
        let base = filteredEntries
        guard collapseRepeats else {
            return base.map { DisplayLogRow(entry: $0, repeatCount: 1) }
        }
        var out: [DisplayLogRow] = []
        for item in base {
            let text = contentMode == .raw ? item.rawMessage : item.message
            if let last = out.last {
                let lastText = contentMode == .raw ? last.entry.rawMessage : last.entry.message
                if last.entry.level == item.level && lastText == text {
                    out[out.count - 1] = DisplayLogRow(entry: item, repeatCount: last.repeatCount + 1)
                    continue
                }
            }
            out.append(DisplayLogRow(entry: item, repeatCount: 1))
        }
        return out
    }

    var body: some View {
        let rows = displayRows
        return Group {
            #if os(macOS)
            macLogsWorkspace(rows: rows)
            #else
            VStack(spacing: LaPlumaMetrics.sectionGap) {
                // Top Controls Card
                VStack(spacing: 10) {
                    HStack(spacing: 10) {
                        LaPlumaSegmentedBar(options: ContentMode.allCases, selection: $contentMode, label: { $0.rawValue })
                            .frame(width: 150)

                        Spacer()

                        Button {
                            autoScroll.toggle()
                        } label: {
                            Label("自动跟随", systemImage: autoScroll ? "arrow.down.circle.fill" : "arrow.down.circle")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(autoScroll ? Color.accentColor.opacity(0.16) : LaPlumaPalette.cardMutedFill(colorScheme), in: .capsule)
                                .foregroundStyle(autoScroll ? Color.accentColor : .secondary)
                        }
                        .buttonStyle(.plain)
                    }

                    ScrollView(.horizontal) {
                        HStack(spacing: 7) {
                            levelChip(title: "全部", level: nil, color: .accentColor)
                            levelChip(title: "错误", level: .error, color: .red)
                            levelChip(title: "警告", level: .warn, color: .orange)
                            levelChip(title: "信息", level: .info, color: .blue)
                            levelChip(title: "调试", level: .debug, color: .secondary)

                            Divider().frame(height: 16)

                            toggleChip(title: "仅本次运行", active: runOnly) { runOnly.toggle() }
                            toggleChip(title: "折叠重复", active: collapseRepeats) { collapseRepeats.toggle() }
                        }
                    }
                    .scrollIndicators(.never)
                }
                .padding(.horizontal, LaPlumaMetrics.pageHorizontalPadding)
                .padding(.top, 8)

                // Log Console Panel
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 6) {
                            if isLoading && entries.isEmpty {
                                ProgressView("拉取实时日志…")
                                    .frame(maxWidth: .infinity)
                                    .padding(.top, 40)
                            } else if rows.isEmpty {
                                if !searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                    ContentUnavailableView.search
                                        .padding(.vertical, 32)
                                } else {
                                    ContentUnavailableView(
                                        "暂无匹配日志",
                                        systemImage: "doc.text.magnifyingglass",
                                        description: Text("任务运行时会在此每 2 秒自动增量刷新")
                                    )
                                    .padding(.vertical, 32)
                                }
                            } else {
                                ForEach(rows) { row in
                                    logRow(row)
                                        .id(row.id)
                                }
                            }
                        }
                        .padding(12)
                    }
                    .background(
                        LaPlumaPalette.cardFill(colorScheme),
                        in: .rect(cornerRadius: LaPlumaMetrics.cardCornerRadius)
                    )
                    .overlay {
                        RoundedRectangle(cornerRadius: LaPlumaMetrics.cardCornerRadius)
                            .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                    }
                    .padding(.horizontal, LaPlumaMetrics.pageHorizontalPadding)
                    .padding(.bottom, LaPlumaMetrics.pageBottomPadding)
                    .onChange(of: rows.last?.id) { _, lastID in
                        if autoScroll, let lastID {
                            withAnimation(.easeOut(duration: 0.2)) {
                                proxy.scrollTo(lastID, anchor: .bottom)
                            }
                        }
                    }
                }
            }
            #endif
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .navigationTitle("运行日志")
        .laPlumaInlineNavigationTitle()
        #if os(iOS)
        .searchable(text: $searchText, prompt: "筛选日志关键词")
        .toolbar {
            ToolbarItem(placement: .laPlumaTrailing) {
                Menu("日志操作", systemImage: "ellipsis.circle") {
                    logActionsMenuItems
                }
            }
        }
        #endif
        .alert("清理历史日志文件", isPresented: $showCleanupConfirm) {
            Button("开始清理", role: .destructive) {
                Task { await cleanupLogFiles() }
            }
            Button("取消", role: .cancel) {}
        } message: {
            Text("将删除较早的 MAA 调试日志文件，使总占用空间控制在 10 MB 以内。")
        }
        .alert("清空当前实时日志视图？", isPresented: $showClearViewConfirm) {
            Button("清空视图", role: .destructive) {
                entries = []
                expandedRawIDs = []
                emptyPollCount = 0
                appState.showToast("已清空当前日志视图")
            }
            Button("取消", role: .cancel) {}
        } message: {
            Text("仅清空当前显示的实时日志列表，不会删除服务端历史日志文件。")
        }
        .task {
            await loadInitial()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { break }
                if selectedHistoryFile == nil {
                    await pollMore()
                }
            }
        }
        .sheet(isPresented: $showFilesSheet) {
            HistoryLogFilesSheet(files: logFiles)
                .scrollIndicators(.never)
        }
    }

    // MARK: - macOS Single-Screen 1-Row Toolbar + 2-Column Console | History Sidebar (1:1 with Web LogViewer.tsx)

    #if os(macOS)
    private func macLogsWorkspace(rows: [DisplayLogRow]) -> some View {
        let g = LaPlumaMetrics.sectionGap
        return VStack(spacing: g) {
            // Unified 1-row controls bar (.log-controls-bar)
            HStack(spacing: 10) {
                LaPlumaSegmentedBar(options: ContentMode.allCases, selection: $contentMode, label: { $0.rawValue })
                    .fixedSize()

                LaPlumaCard(cornerRadius: 14, padding: 6) {
                    HStack(spacing: 6) {
                        macCompactToggleChip(title: "自动滚动", active: autoScroll) { autoScroll.toggle() }
                        macCompactToggleChip(title: "本次运行", active: runOnly) { runOnly.toggle() }
                        macCompactToggleChip(title: "折叠重复", active: collapseRepeats) { collapseRepeats.toggle() }

                        Picker("日志级别", selection: $filterLevel) {
                            Text("全部").tag(Optional<LogLevel>.none)
                            Text("错误").tag(Optional<LogLevel>.some(.error))
                            Text("警告").tag(Optional<LogLevel>.some(.warn))
                            Text("信息").tag(Optional<LogLevel>.some(.info))
                            Text("调试").tag(Optional<LogLevel>.some(.debug))
                        }
                        .labelsHidden()
                        .frame(width: 78)

                        HStack(spacing: 5) {
                            Image(systemName: "magnifyingglass")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            TextField("筛选关键词…", text: $searchText)
                                .textFieldStyle(.plain)
                                .font(.caption)
                                .frame(minWidth: 64, maxWidth: .infinity, alignment: .leading)
                            if !searchText.isEmpty {
                                Button("清除", systemImage: "xmark.circle.fill") { searchText = "" }
                                    .labelStyle(.iconOnly)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                    .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 8)
                        .frame(height: 26)
                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))

                        Button("清空") {
                            showClearViewConfirm = true
                        }
                        .font(.caption.weight(.semibold))
                        .buttonStyle(.glass)
                        .fixedSize()
                        .disabled(selectedHistoryFile != nil || entries.isEmpty)

                        Button {
                            exportLogsToFile()
                        } label: {
                            Label("导出", systemImage: "square.and.arrow.up")
                                .font(.caption.weight(.semibold))
                        }
                        .buttonStyle(.glassProminent)
                        .fixedSize()
                        .disabled(filteredEntries.isEmpty)
                    }
                }
            }

            // 2-Column Workspace Grid: Console (left) | Persistent History Files Sidebar (right)
            GeometryReader { geo in
                let sideW = floor(min(max(geo.size.width * 0.27, 250), 320))
                let consoleW = max(360, geo.size.width - g - sideW)
                HStack(alignment: .top, spacing: g) {
                    macLogConsoleCard(rows: rows)
                        .frame(width: consoleW, height: geo.size.height)

                    macHistorySidebarCard
                        .frame(width: sideW, height: geo.size.height)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(g)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func macCompactToggleChip(title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11, weight: .semibold))
                .lineLimit(1)
                .fixedSize()
                .padding(.horizontal, 8)
                .padding(.vertical, 4.5)
                .background(active ? Color.accentColor.opacity(0.18) : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                .overlay(Capsule().strokeBorder(active ? Color.accentColor.opacity(0.45) : LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                .foregroundStyle(active ? Color.accentColor : .secondary)
        }
        .buttonStyle(.plain)
    }

    private func macLogConsoleCard(rows: [DisplayLogRow]) -> some View {
        let isHistory = selectedHistoryFile != nil
        let title = isHistory ? "历史日志 · \(selectedHistoryFile?.name ?? "")" : "实时日志"
        let subtitle: String? = {
            if let f = selectedHistoryFile {
                let parts = [f.modified, f.size.map { Int64($0).formatted(.byteCount(style: .file)) }].compactMap { $0 }
                return parts.isEmpty ? "支持摘要/原始切换与关键词过滤" : parts.joined(separator: " · ")
            }
            return "每 2 秒自动增量同步服务端实时日志"
        }()

        return LaPlumaSectionCard(
            icon: PrtsGlyph.logs.assetName,
            title: title,
            subtitle: subtitle,
            tint: isHistory ? .purple : .accentColor
        ) {
            HStack(spacing: 8) {
                if isHistory {
                    Button {
                        selectedHistoryFile = nil
                        historyEntries = []
                        historyLoadError = nil
                    } label: {
                        Label("返回实时", systemImage: "arrow.uturn.backward")
                            .font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.glass)
                }
                LaPlumaBadge(text: "\(rows.count) 条", tint: isHistory ? .purple : .accentColor)
            }
        } bodyContent: {
            ScrollViewReader { proxy in
                ZStack(alignment: .bottomTrailing) {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 6) {
                            if isLoadingHistoryFile {
                                ProgressView("正在读取历史日志…")
                                    .frame(maxWidth: .infinity)
                                    .padding(.top, 48)
                            } else if let historyLoadError {
                                VStack(spacing: 8) {
                                    Text("读取失败：\(historyLoadError)")
                                        .font(.caption)
                                        .foregroundStyle(.red)
                                    if let f = selectedHistoryFile {
                                        Button("重新加载") { Task { await openHistoryFile(f) } }
                                            .buttonStyle(.glass)
                                    }
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.top, 40)
                            } else if isLoading && entries.isEmpty && !isHistory {
                                ProgressView("拉取实时日志…")
                                    .frame(maxWidth: .infinity)
                                    .padding(.top, 48)
                            } else if rows.isEmpty {
                                ContentUnavailableView(
                                    "暂无匹配日志",
                                    systemImage: "doc.text.magnifyingglass",
                                    description: Text(isHistory ? "当前筛选条件下没有匹配行" : "任务运行时会在此每 2 秒自动增量刷新")
                                )
                                .padding(.vertical, 48)
                            } else {
                                ForEach(rows) { row in
                                    logRow(row)
                                        .id(row.id)
                                }
                            }
                        }
                    }
                    .scrollIndicators(.never)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .onChange(of: rows.last?.id) { _, lastID in
                        if autoScroll && !isHistory, let lastID {
                            withAnimation(.easeOut(duration: 0.2)) {
                                proxy.scrollTo(lastID, anchor: .bottom)
                            }
                        }
                    }

                    if !rows.isEmpty, let lastID = rows.last?.id {
                        Button {
                            withAnimation(.easeOut(duration: 0.22)) {
                                proxy.scrollTo(lastID, anchor: .bottom)
                            }
                        } label: {
                            Label("回到底部", systemImage: "arrow.down")
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                        }
                        .buttonStyle(.glass)
                        .padding(6)
                    }
                }
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macHistorySidebarCard: some View {
        LaPlumaSectionCard(
            icon: "folder.fill",
            title: "历史日志文件",
            subtitle: "点击在左侧加载筛选",
            tint: .blue
        ) {
            HStack(spacing: 6) {
                LaPlumaBadge(text: "\(logFiles.count)", tint: .blue)
                Button("清理旧日志", systemImage: "trash") {
                    showCleanupConfirm = true
                }
                .labelStyle(.iconOnly)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .buttonStyle(.plain)
                .help("清理历史日志（保留 10MB）")
            }
        } bodyContent: {
            ScrollView {
                if logFiles.isEmpty {
                    Text("暂无历史日志文件")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 32)
                } else {
                    VStack(spacing: 6) {
                        ForEach(logFiles) { file in
                            let isSelected = selectedHistoryFile?.path == file.path
                            Button {
                                Task { await openHistoryFile(file) }
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(file.name)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(isSelected ? Color.accentColor : .primary)
                                        .lineLimit(1)
                                    HStack(spacing: 6) {
                                        if let mod = file.modified {
                                            Text(mod)
                                                .font(.caption2)
                                                .foregroundStyle(.secondary)
                                                .lineLimit(1)
                                        }
                                        Spacer()
                                        if let size = file.size, size > 0 {
                                            Text(Int64(size), format: .byteCount(style: .file))
                                                .font(.caption2.monospacedDigit())
                                                .foregroundStyle(.tertiary)
                                        }
                                    }
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(
                                    isSelected ? Color.accentColor.opacity(0.14) : LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6),
                                    in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                                )
                                .overlay {
                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .strokeBorder(isSelected ? Color.accentColor : LaPlumaPalette.cardBorder(colorScheme), lineWidth: isSelected ? 1.2 : 1)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func openHistoryFile(_ file: LogFileInfo) async {
        selectedHistoryFile = file
        isLoadingHistoryFile = true
        historyLoadError = nil
        defer { isLoadingHistoryFile = false }
        do {
            let res = try await appState.client.readLogFile(path: file.path)
            let lines = res.content.split(whereSeparator: \.isNewline).map(String.init)
            historyEntries = lines.map { LogLineParser.parseLine($0) }
        } catch is CancellationError {
            return
        } catch {
            historyEntries = []
            historyLoadError = error.localizedDescription
        }
    }

    private func exportLogsToFile() {
        let text = filteredEntries
            .map { "[\($0.time)][\($0.level.rawValue)] \(contentMode == .raw ? $0.rawMessage : $0.message)" }
            .joined(separator: "\n")
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.plainText]
        panel.nameFieldStringValue = selectedHistoryFile?.name ?? "la-pluma-logs.txt"
        if panel.runModal() == .OK, let url = panel.url {
            do {
                try text.write(to: url, atomically: true, encoding: .utf8)
                appState.showToast("已导出日志至 \(url.lastPathComponent)")
            } catch {
                appState.showToast("导出失败：\(error.localizedDescription)", isError: true)
            }
        }
    }
    #endif

    @ViewBuilder
    private var logActionsMenuItems: some View {
        Button {
            showFilesSheet = true
        } label: {
            Label("历史日志文件", systemImage: "folder")
        }
        Button {
            let text = filteredEntries.map { "[\($0.time)][\($0.level.rawValue)] \(contentMode == .raw ? $0.rawMessage : $0.message)" }.joined(separator: "\n")
            PlatformClipboard.copy(text)
            appState.showToast("已复制当前日志")
        } label: {
            Label("复制全部日志", systemImage: "doc.on.doc")
        }
        Divider()
        Button {
            Task { await clearRecentLogs() }
        } label: {
            Label("清空实时日志缓存", systemImage: "eraser")
        }
        Button(role: .destructive) {
            showCleanupConfirm = true
        } label: {
            Label("清理历史日志（保留 10MB）", systemImage: "trash")
        }
    }

    private func levelChip(title: String, level: LogLevel?, color: Color) -> some View {
        let selected = filterLevel == level
        return Button {
            filterLevel = level
        } label: {
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .padding(.horizontal, 11)
                .padding(.vertical, 5)
                .background(selected ? color.opacity(0.20) : LaPlumaPalette.cardFill(colorScheme), in: Capsule())
                .overlay(Capsule().strokeBorder(selected ? color.opacity(0.45) : LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                .foregroundStyle(selected ? color : .secondary)
        }
        .buttonStyle(.plain)
    }

    private func toggleChip(title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11.5, weight: .semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(active ? Color.accentColor.opacity(0.18) : LaPlumaPalette.cardFill(colorScheme), in: Capsule())
                .overlay(Capsule().strokeBorder(active ? Color.accentColor.opacity(0.45) : LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1))
                .foregroundStyle(active ? Color.accentColor : .secondary)
        }
        .buttonStyle(.plain)
    }

    private func logRow(_ row: DisplayLogRow) -> some View {
        let entry = row.entry
        let canExpandRaw = contentMode == .summary && entry.rawMessage != entry.message && !entry.rawMessage.isEmpty
        let isExpanded = expandedRawIDs.contains(entry.id)

        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: 8) {
                if !entry.time.isEmpty {
                    Text(entry.time)
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .frame(width: 54, alignment: .leading)
                }

                Text(entry.level.rawValue)
                    .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                    .foregroundStyle(levelColor(entry.level))
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1.5)
                    .background(levelColor(entry.level).opacity(0.16), in: RoundedRectangle(cornerRadius: 4, style: .continuous))

                Text(contentMode == .raw ? entry.rawMessage : entry.message)
                    .font(.system(size: 12, design: contentMode == .raw ? .monospaced : .default))
                    .foregroundStyle(entry.level == .error ? .red : .primary)
                    #if os(macOS)
                    .lineLimit(nil)
                    #else
                    .lineLimit(contentMode == .raw ? nil : 2)
                    #endif
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)

                if row.repeatCount > 1 {
                    Text("×\(row.repeatCount)")
                        .font(.system(size: 10, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(Color.accentColor)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.accentColor.opacity(0.14), in: Capsule())
                }

                if canExpandRaw {
                    Button {
                        withAnimation(.easeInOut(duration: 0.16)) {
                            if isExpanded {
                                expandedRawIDs.remove(entry.id)
                            } else {
                                expandedRawIDs.insert(entry.id)
                            }
                        }
                    } label: {
                        Text(isExpanded ? "收起" : "原文")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(isExpanded ? Color.accentColor : .secondary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(
                                (isExpanded ? Color.accentColor.opacity(0.14) : Color.laPlumaQuaternaryFill),
                                in: Capsule()
                            )
                    }
                    .buttonStyle(.plain)
                }
            }

            if canExpandRaw && isExpanded {
                Text(entry.rawMessage)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(LaPlumaPalette.cardFill(colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }

    private func clearRecentLogs() async {
        do {
            try await appState.client.clearRecentLogs()
            entries = []
            expandedRawIDs = []
            emptyPollCount = 0
            appState.showToast("已清空实时日志缓存")
        } catch {
            appState.showToast("清空失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func cleanupLogFiles() async {
        do {
            let res = try await appState.client.cleanupLogFiles(maxSizeMB: 10)
            let freedMB = (Double(res.freedBytes) / (1024 * 1024)).formatted(.number.precision(.fractionLength(1)))
            appState.showToast("已清理 \(res.removed) 个文件，释放 \(freedMB) MB")
            if let files = try? await appState.client.fetchLogFiles() { logFiles = files }
        } catch {
            appState.showToast("清理失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func levelColor(_ level: LogLevel) -> Color {
        switch level {
        case .error: return .red
        case .warn: return .orange
        case .info: return .blue
        case .debug: return .secondary
        }
    }

    private func loadInitial() async {
        isLoading = true
        defer { isLoading = false }
        if let fetched = try? await appState.client.fetchRecentLogs(lines: 180) { entries = fetched }
        if let files = try? await appState.client.fetchLogFiles() { logFiles = files }
    }

    private func pollMore() async {
        let shouldResetSeq = emptyPollCount >= 20
        let lastSeq = shouldResetSeq ? 0 : (entries.compactMap(\.sequence).max() ?? 0)
        guard let fresh = try? await appState.client.fetchRecentLogs(lines: 120, afterSequence: lastSeq) else {
            return
        }
        if !fresh.isEmpty {
            emptyPollCount = 0
            if lastSeq > 0 {
                let existing = Set(entries.map(\.id))
                entries.append(contentsOf: fresh.filter { !existing.contains($0.id) })
                if entries.count > 400 { entries.removeFirst(entries.count - 400) }
            } else {
                entries = fresh
            }
        } else if lastSeq > 0 {
            emptyPollCount += 1
        } else {
            emptyPollCount = 0
        }
    }
}
