import LaPlumaCore
import SwiftUI

struct LogsView: View {
    @Environment(AppState.self) private var appState
    @State private var entries: [RealtimeLogEntry] = []
    @State private var filterLevel: LogLevel? = nil
    @State private var showRaw = false
    @State private var searchText = ""
    @State private var autoScroll = true
    @State private var logFiles: [LogFileInfo] = []
    @State private var showFilesSheet = false
    @State private var isLoading = false

    private var filteredEntries: [RealtimeLogEntry] {
        entries.filter { entry in
            if let filterLevel, entry.level != filterLevel { return false }
            let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !q.isEmpty {
                let text = showRaw ? entry.rawMessage : entry.message
                return text.localizedCaseInsensitiveContains(q)
            }
            return true
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            filterToolbar
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(Color(.secondarySystemGroupedBackground))

            Divider()

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 6) {
                        if isLoading && entries.isEmpty {
                            ProgressView("拉取实时日志…")
                                .frame(maxWidth: .infinity)
                                .padding(.top, 40)
                        } else if filteredEntries.isEmpty {
                            ContentUnavailableView(
                                "暂无匹配日志",
                                systemImage: "doc.text.magnifyingglass",
                                description: Text("任务运行时会在此实时刷新输出")
                            )
                            .padding(.top, 40)
                        } else {
                            ForEach(filteredEntries) { entry in
                                logRow(entry)
                                    .id(entry.id)
                            }
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                }
                .background(Color(.systemGroupedBackground))
                .onChange(of: filteredEntries.last?.id) { _, lastID in
                    if autoScroll, let lastID {
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo(lastID, anchor: .bottom)
                        }
                    }
                }
            }
        }
        .navigationTitle("运行日志")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $searchText, prompt: "筛选日志关键词")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Toggle("自动滚到底部", isOn: $autoScroll)
                    Toggle("显示原始文本", isOn: $showRaw)
                    Divider()
                    Button {
                        showFilesSheet = true
                    } label: {
                        Label("历史日志文件", systemImage: "folder")
                    }
                    Button {
                        let text = filteredEntries.map { "[\($0.time)][\($0.level.rawValue)] \(showRaw ? $0.rawMessage : $0.message)" }.joined(separator: "\n")
                        UIPasteboard.general.string = text
                        appState.showToast("已复制当前日志")
                    } label: {
                        Label("复制全部日志", systemImage: "doc.on.doc")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .task {
            await loadInitial()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { break }
                await pollMore()
            }
        }
        .sheet(isPresented: $showFilesSheet) {
            HistoryLogFilesSheet(files: logFiles)
        }
    }

    private var filterToolbar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                levelChip(title: "全部", level: nil, color: .accentColor)
                levelChip(title: "错误", level: .error, color: .red)
                levelChip(title: "警告", level: .warn, color: .orange)
                levelChip(title: "信息", level: .info, color: .blue)
                levelChip(title: "调试", level: .debug, color: .secondary)
            }
        }
    }

    private func levelChip(title: String, level: LogLevel?, color: Color) -> some View {
        let selected = filterLevel == level
        return Button {
            filterLevel = level
        } label: {
            Text(title)
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(selected ? color.opacity(0.18) : Color(.tertiarySystemFill), in: Capsule())
                .foregroundStyle(selected ? color : .secondary)
        }
        .buttonStyle(.plain)
    }

    private func logRow(_ entry: RealtimeLogEntry) -> some View {
        HStack(alignment: .top, spacing: 8) {
            if !entry.time.isEmpty {
                Text(entry.time)
                    .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .frame(width: 56, alignment: .leading)
            }

            Text(entry.level.rawValue)
                .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                .foregroundStyle(levelColor(entry.level))
                .padding(.horizontal, 5)
                .padding(.vertical, 1.5)
                .background(levelColor(entry.level).opacity(0.14), in: RoundedRectangle(cornerRadius: 4, style: .continuous))

            Text(showRaw ? entry.rawMessage : entry.message)
                .font(.system(size: 12, design: showRaw ? .monospaced : .default))
                .foregroundStyle(entry.level == .error ? .red : .primary)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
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
        if let fetched = try? await appState.client.fetchRecentLogs(lines: 180) {
            entries = fetched
        }
        if let files = try? await appState.client.fetchLogFiles() {
            logFiles = files
        }
    }

    private func pollMore() async {
        let lastSeq = entries.compactMap(\.sequence).max() ?? 0
        if let fresh = try? await appState.client.fetchRecentLogs(lines: 120, afterSequence: lastSeq), !fresh.isEmpty {
            if lastSeq > 0 {
                let existing = Set(entries.map(\.id))
                entries.append(contentsOf: fresh.filter { !existing.contains($0.id) })
                if entries.count > 400 {
                    entries.removeFirst(entries.count - 400)
                }
            } else {
                entries = fresh
            }
        }
    }
}

private struct HistoryLogFilesSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let files: [LogFileInfo]
    @State private var selectedContent: String?
    @State private var selectedTitle: String?

    var body: some View {
        NavigationStack {
            Group {
                if let content = selectedContent {
                    ScrollView {
                        Text(content)
                            .font(.system(size: 11, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                    }
                    .navigationTitle(selectedTitle ?? "日志内容")
                    .toolbar {
                        ToolbarItem(placement: .topBarLeading) {
                            Button("返回列表") { selectedContent = nil }
                        }
                    }
                } else {
                    List(files) { file in
                        Button {
                            Task {
                                if let res = try? await appState.client.readLogFile(path: file.path) {
                                    selectedTitle = file.name
                                    selectedContent = res.content
                                }
                            }
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(file.name).font(.subheadline.weight(.semibold))
                                if let mod = file.modified {
                                    Text(mod).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                        .foregroundStyle(.primary)
                    }
                    .navigationTitle("历史日志文件")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("关闭") { dismiss() }
                }
            }
        }
    }
}
