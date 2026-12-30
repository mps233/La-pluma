import LaPlumaCore
import SwiftUI

struct HistoryLogFilesSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let files: [LogFileInfo]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 10) {
                    if files.isEmpty {
                        ContentUnavailableView("暂无历史日志", systemImage: "doc.text")
                            .padding(.top, 40)
                    } else {
                        ForEach(files) { file in
                            NavigationLink(value: file) {
                                LaPlumaCard(cornerRadius: 14, padding: 12) {
                                    HStack {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(file.name)
                                                .font(.subheadline.weight(.semibold))
                                                .foregroundStyle(.primary)
                                            HStack(spacing: 8) {
                                                if let mod = file.modified {
                                                    Text(mod)
                                                        .font(.caption)
                                                        .foregroundStyle(.secondary)
                                                }
                                                if let size = file.size, size > 0 {
                                                    Text(Int64(size), format: .byteCount(style: .file))
                                                        .font(.caption.monospacedDigit())
                                                        .foregroundStyle(.secondary)
                                                }
                                            }
                                        }
                                        Spacer()
                                        Image(systemName: "chevron.right")
                                            .font(.caption)
                                            .foregroundStyle(.tertiary)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(16)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("历史日志文件")
            .laPlumaInlineNavigationTitle()
            .navigationDestination(for: LogFileInfo.self) { file in
                HistoryLogFileDetailView(file: file)
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
    }
}

private struct HistoryLogFileDetailView: View {
    @Environment(AppState.self) private var appState
    let file: LogFileInfo

    @State private var content: String?
    @State private var errorMessage: String?

    var body: some View {
        Group {
            if let content {
                ScrollView {
                    Text(content)
                        .font(.caption.monospaced())
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                }
            } else if let errorMessage {
                ContentUnavailableView("读取失败", systemImage: "exclamationmark.triangle", description: Text(errorMessage))
            } else {
                ProgressView("读取日志文件…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .scrollEdgeEffectStyle(.soft, for: .all)
        .background { LaPlumaBackdrop() }
        .navigationTitle(file.name)
        .laPlumaInlineNavigationTitle()
        .task {
            do {
                let res = try await appState.client.readLogFile(path: file.path)
                content = res.content
            } catch is CancellationError {
                return
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}
