#if os(macOS)
import LaPlumaCore
import SwiftUI

struct MacAppUpdateSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss

    @State private var isChecking = false
    @State private var isStartingInstall = false
    @State private var progress: AppUpdateProgress?
    @State private var errorMessage: String?

    private var status: AppUpdateStatus? { appState.appUpdateStatus }

    private var isInstalling: Bool {
        progress?.active == true || progress?.phase == "restarting"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 14) {
                Image(.brandMark)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 48, height: 48)
                    .shadow(color: .black.opacity(0.16), radius: 8, y: 3)
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 4) {
                    Text(status?.hasUpdate == true ? "发现新版本" : "应用更新")
                        .font(.title2)
                        .bold()

                    HStack(spacing: 8) {
                        Text("当前 v\(status?.currentVersion ?? currentBundleVersion)")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                        if let latest = status?.latestVersion, !latest.isEmpty {
                            Image(systemName: "arrow.right")
                                .font(.caption)
                                .bold()
                                .foregroundStyle(.secondary)
                                .accessibilityHidden(true)
                            Text("最新 v\(latest)")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(status?.hasUpdate == true ? Color.accentColor : .secondary)
                        }
                    }
                }

                Spacer()

                Button {
                    Task { await checkNow() }
                } label: {
                    if isChecking {
                        ProgressView().controlSize(.small)
                    } else {
                        Label("重新检查", systemImage: "arrow.clockwise")
                    }
                }
                .disabled(isChecking || isInstalling)
            }

            Divider()

            if let notes = status?.notes, !notes.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(status?.releaseName ?? "更新说明")
                        .font(.subheadline.weight(.semibold))
                    ScrollView {
                        Text(notes)
                            .font(.callout)
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxHeight: 210)
                    .padding(12)
                    .background(Color.laPlumaQuaternaryFill, in: .rect(cornerRadius: 12))
                }
            } else if status?.hasUpdate == false {
                Label("当前已是最新版本，无需更新。", systemImage: "checkmark.seal.fill")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .symbolRenderingMode(.hierarchical)
                    .padding(.vertical, 8)
            } else if let checkErr = status?.checkError, !checkErr.isEmpty {
                Label(checkErr, systemImage: "exclamationmark.triangle.fill")
                    .font(.subheadline)
                    .foregroundStyle(.orange)
            }

            if let prog = progress, prog.active || prog.phase == "restarting" || prog.phase == "done" {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text(prog.message ?? phaseLabel(prog.phase))
                            .font(.subheadline.weight(.medium))
                        Spacer()
                        if let pct = prog.percent, pct > 0 {
                            Text("\(pct)%")
                                .font(.caption.monospacedDigit().weight(.semibold))
                                .foregroundStyle(.secondary)
                        }
                    }
                    if let pct = prog.percent, pct > 0 {
                        ProgressView(value: Double(pct), total: 100)
                    } else {
                        ProgressView()
                            .progressViewStyle(.linear)
                    }
                    if let downloaded = prog.downloaded, let total = prog.total, total > 0 {
                        Text("\(downloaded, format: .byteCount(style: .file)) / \(total, format: .byteCount(style: .file))")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(12)
                .background(Color.accentColor.opacity(0.08), in: .rect(cornerRadius: 12))
            }

            if let errorMessage {
                Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(.red)
            }

            Spacer(minLength: 0)

            HStack(spacing: 10) {
                if let url = status?.releaseUrl, !url.isEmpty {
                    Button("GitHub Releases", systemImage: "safari") {
                        MacDesktopServices.openExternalURL(url)
                    }
                }

                Spacer()

                Button("关闭") {
                    dismiss()
                }
                .keyboardShortcut(.cancelAction)

                if status?.hasUpdate == true {
                    if status?.canRemoteInstall == true {
                        Button {
                            Task { await startInstall() }
                        } label: {
                            HStack(spacing: 6) {
                                if isStartingInstall || isInstalling {
                                    ProgressView().controlSize(.small)
                                }
                                Text(isInstalling ? "正在更新…" : "立即下载并安装")
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(isStartingInstall || isInstalling)
                    } else if let dl = status?.downloadUrl ?? status?.releaseUrl {
                        Button("下载安装包") {
                            MacDesktopServices.openExternalURL(dl)
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }
            }
        }
        .padding(22)
        .frame(minWidth: 480, idealWidth: 500, minHeight: 380, idealHeight: 420)
        .task {
            if status == nil {
                await checkNow()
            }
            if let existing = try? await appState.client.fetchAppUpdateProgress(), existing.active {
                progress = existing
            }
        }
        .task(id: isInstalling) {
            guard isInstalling else { return }
            await pollUpdateProgress()
        }
    }

    private var currentBundleVersion: String {
        (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "1.2.1"
    }

    private func checkNow() async {
        isChecking = true
        errorMessage = nil
        defer { isChecking = false }
        await appState.refreshAppUpdate(force: true)
    }

    private func startInstall() async {
        isStartingInstall = true
        errorMessage = nil
        defer { isStartingInstall = false }
        do {
            let resp = try await appState.client.installAppUpdate()
            progress = resp.progress ?? AppUpdateProgress(active: true, phase: "downloading", message: "正在准备下载…")
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func pollUpdateProgress() async {
        while !Task.isCancelled {
            do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
            do {
                let latest = try await appState.client.fetchAppUpdateProgress()
                progress = latest
                if let err = latest.error, !err.isEmpty {
                    errorMessage = err
                }
                if !latest.active && latest.phase != "restarting" {
                    return
                }
            } catch {
                if progress?.phase == "restarting" {
                    return
                }
            }
        }
    }

    private func phaseLabel(_ phase: String) -> String {
        switch phase {
        case "downloading": "正在下载安装包…"
        case "verifying": "正在校验 SHA-256 完整性…"
        case "extracting": "正在解压并验证签名…"
        case "restarting": "即将重启并应用新版本…"
        case "done": "更新完成"
        case "error": "更新失败"
        default: "准备中…"
        }
    }
}
#endif
