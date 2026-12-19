import LaPlumaCore
import SwiftUI

struct LogsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum ContentMode: String, CaseIterable, Identifiable {
        case summary = "摘要"
        case raw = "原始"
        var id: String { rawValue }
    }

    @State private var entries: [RealtimeLogEntry] = []
    @State private var filterLevel: LogLevel? = nil
    @State private var contentMode: ContentMode = .summary
    @State private var searchText = ""
    @State private var autoScroll = true
    @State private var logFiles: [LogFileInfo] = []
    @State private var showFilesSheet = false
    @State private var isLoading = false
    @State private var emptyPollCount = 0

    private var filteredEntries: [RealtimeLogEntry] {
        entries.filter { entry in
            if let filterLevel {
                if entry.level != filterLevel { return false }
            } else if contentMode == .summary && entry.level == .debug {
                return false
            }
            let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !q.isEmpty {
                let text = contentMode == .raw ? entry.rawMessage : entry.message
                return text.localizedCaseInsensitiveContains(q)
            }
            return true
        }
    }

    var body: some View {
        VStack(spacing: 10) {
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
                            .font(.system(size: 11.5, weight: .semibold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(autoScroll ? Color.accentColor.opacity(0.16) : LaPlumaPalette.cardMutedFill(colorScheme), in: Capsule())
                            .foregroundStyle(autoScroll ? Color.accentColor : .secondary)
                    }
                    .buttonStyle(.plain)
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 7) {
                        levelChip(title: "全部", level: nil, color: .accentColor)
                        levelChip(title: "错误", level: .error, color: .red)
                        levelChip(title: "警告", level: .warn, color: .orange)
                        levelChip(title: "信息", level: .info, color: .blue)
                        levelChip(title: "调试", level: .debug, color: .secondary)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)

            // Log Console Panel
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 6) {
                        if isLoading && entries.isEmpty {
                            ProgressView("拉取实时日志…")
                                .frame(maxWidth: .infinity)
                                .padding(.top, 40)
                        } else if filteredEntries.isEmpty {
                            VStack(spacing: 8) {
                                LaPlumaGlyphView(.logs, size: 28)
                                    .foregroundStyle(.secondary)
                                Text("暂无匹配日志")
                                    .font(.subheadline.weight(.semibold))
                                Text("任务运行时会在此每 2 秒自动增量刷新")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 48)
                        } else {
                            ForEach(filteredEntries) { entry in
                                logRow(entry)
                                    .id(entry.id)
                            }
                        }
                    }
                    .padding(12)
                }
                .background(
                    LaPlumaPalette.cardFill(colorScheme),
                    in: RoundedRectangle(cornerRadius: 20, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                )
                .padding(.horizontal, 16)
                .padding(.bottom, 12)
                .onChange(of: filteredEntries.last?.id) { _, lastID in
                    if autoScroll, let lastID {
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo(lastID, anchor: .bottom)
                        }
                    }
                }
            }
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .navigationTitle("运行日志")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $searchText, prompt: "筛选日志关键词")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        showFilesSheet = true
                    } label: {
                        Label("历史日志文件", systemImage: "folder")
                    }
                    Button {
                        let text = filteredEntries.map { "[\($0.time)][\($0.level.rawValue)] \(contentMode == .raw ? $0.rawMessage : $0.message)" }.joined(separator: "\n")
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
                .scrollIndicators(.hidden)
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

    private func logRow(_ entry: RealtimeLogEntry) -> some View {
        HStack(alignment: .top, spacing: 8) {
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
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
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

private struct HistoryLogFilesSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let files: [LogFileInfo]
    @State private var selectedContent: String?
    @State private var selectedTitle: String?
    @State private var isReadingFile = false
    @State private var readError: String?

    var body: some View {
        NavigationStack {
            Group {
                if isReadingFile {
                    VStack {
                        ProgressView("读取日志文件…")
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background { LaPlumaBackdrop() }
                } else if let content = selectedContent {
                    ScrollView {
                        Text(content)
                            .font(.system(size: 11, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(14)
                    }
                    .scrollEdgeEffectStyle(.soft, for: .all)
                    .background { LaPlumaBackdrop() }
                    .navigationTitle(selectedTitle ?? "日志内容")
                    .toolbar {
                        ToolbarItem(placement: .topBarLeading) { Button("返回列表") { selectedContent = nil } }
                    }
                } else {
                    ScrollView {
                        VStack(spacing: 10) {
                            if let readError {
                                LaPlumaCard(cornerRadius: 14, padding: 12) {
                                    Text("读取失败：\(readError)")
                                        .font(.caption)
                                        .foregroundStyle(.red)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                            ForEach(files) { file in
                                Button {
                                    Task {
                                        isReadingFile = true
                                        readError = nil
                                        defer { isReadingFile = false }
                                        do {
                                            let res = try await appState.client.readLogFile(path: file.path)
                                            selectedTitle = file.name
                                            selectedContent = res.content
                                        } catch {
                                            readError = error.localizedDescription
                                        }
                                    }
                                } label: {
                                    LaPlumaCard(cornerRadius: 14, padding: 12) {
                                        HStack {
                                            VStack(alignment: .leading, spacing: 2) {
                                                Text(file.name).font(.subheadline.weight(.semibold))
                                                HStack(spacing: 8) {
                                                    if let mod = file.modified { Text(mod).font(.caption).foregroundStyle(.secondary) }
                                                    if let size = file.size, size > 0 {
                                                        Text(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))
                                                            .font(.caption2.monospacedDigit())
                                                            .foregroundStyle(.secondary)
                                                    }
                                                }
                                            }
                                            Spacer()
                                            Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                                        }
                                    }
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(16)
                    }
                    .scrollEdgeEffectStyle(.soft, for: .all)
                    .background { LaPlumaBackdrop() }
                    .navigationTitle("历史日志文件")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("关闭") { dismiss() } }
            }
        }
    }
}
