import LaPlumaCore
import SwiftUI

/// Reusable full-featured native notification configuration card supporting Webhook
/// (multi-line headers, Bearer / HMAC / whsec_ secrets, live test) and Telegram Bot.
struct NotificationSettingsCard: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    @Binding var notifications: NotificationSettingsModel
    @Binding var isDirty: Bool
    var onSaved: (() -> Void)?

    @State private var isSaving = false
    @State private var testingChannel: String?
    @State private var testFeedback: (channel: String, success: Bool, message: String)?
    @State private var revealWebhookSecret = false
    @State private var revealTelegramToken = false
    @State private var hapticTrigger = false

    var body: some View {
        LaPlumaSectionCard(
            icon: "bell.badge.fill",
            title: "通知与 Webhook",
            subtitle: notifications.enabled ? "支持 Webhook（Grok Bot / 飞书 / 自定义）与 Telegram" : "开启后自动汇报流程完成与异常",
            tint: .purple
        ) {
            Toggle("", isOn: Binding(
                get: { notifications.enabled },
                set: { newVal in
                    notifications.enabled = newVal
                    isDirty = true
                }
            ))
            .labelsHidden()
            .tint(Color.accentColor)
        } bodyContent: {
            VStack(alignment: .leading, spacing: 14) {
                if notifications.enabled {
                    webhookSection

                    Rectangle()
                        .fill(LaPlumaPalette.divider(colorScheme))
                        .frame(height: 1)

                    telegramSection
                } else {
                    Text("开启后可在每日流程结束、报错或自动专精完成/阻塞时收到推送通知。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                if let feedback = testFeedback {
                    HStack(spacing: 8) {
                        Image(systemName: feedback.success ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                            .foregroundStyle(feedback.success ? .green : .orange)
                        Text(feedback.message)
                            .font(.caption)
                            .foregroundStyle(.primary)
                        Spacer(minLength: 0)
                    }
                    .padding(10)
                    .background(
                        (feedback.success ? Color.green : Color.orange).opacity(0.12),
                        in: RoundedRectangle(cornerRadius: 11, style: .continuous)
                    )
                }

                Button {
                    hapticTrigger.toggle()
                    Task { await saveConfig() }
                } label: {
                    HStack(spacing: 6) {
                        if isSaving { ProgressView().tint(.white).scaleEffect(0.8) }
                        Text(isSaving ? "保存中…" : (isDirty ? "保存通知配置" : "已同步通知配置"))
                            .font(.system(size: 13.5, weight: .semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 30)
                }
                .buttonStyle(.glassProminent)
                .disabled(isSaving)
            }
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    // MARK: - Webhook Section

    private var webhookSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            LaPlumaToggleRow(
                title: "Webhook 推送",
                subtitle: "支持标准签名、Bearer 令牌与多行标头",
                isOn: Binding(
                    get: { notifications.channels.webhook.enabled },
                    set: { notifications.channels.webhook.enabled = $0; isDirty = true }
                )
            )

            if notifications.channels.webhook.enabled {
                LaPlumaTextField(
                    label: "Webhook URL",
                    placeholder: "https://api2.cursor.sh/automations/webhook/...",
                    text: Binding(
                        get: { notifications.channels.webhook.url },
                        set: { notifications.channels.webhook.url = $0; isDirty = true }
                    ),
                    keyboard: .URL
                )

                VStack(alignment: .leading, spacing: 5) {
                    Text("自定义请求标头（每行一条，如 Authorization: Bearer ...）")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    TextEditor(text: Binding(
                        get: { notifications.channels.webhook.header },
                        set: { notifications.channels.webhook.header = $0; isDirty = true }
                    ))
                        .font(.system(size: 13, design: .monospaced))
                        .scrollContentBackground(.hidden)
                        .frame(minHeight: 62, maxHeight: 100)
                        .padding(8)
                        .background(
                            LaPlumaPalette.cardMutedFill(colorScheme),
                            in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                        )
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled(true)
                }

                secretField(
                    label: "签名密钥（可选，支持 whsec_ 或 HMAC 密钥）",
                    placeholder: "whsec_... 或 Bearer 密钥",
                    text: Binding(
                        get: { notifications.channels.webhook.secret },
                        set: { notifications.channels.webhook.secret = $0; isDirty = true }
                    ),
                    revealed: $revealWebhookSecret
                )

                Button {
                    hapticTrigger.toggle()
                    Task { await testWebhook() }
                } label: {
                    HStack(spacing: 6) {
                        if testingChannel == "webhook" {
                            ProgressView().scaleEffect(0.75)
                        } else {
                            Image(systemName: "paperplane.fill")
                                .font(.system(size: 11.5))
                        }
                        Text(testingChannel == "webhook" ? "发送测试中…" : "测试 Webhook 推送")
                            .font(.system(size: 12.5, weight: .semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 28)
                }
                .buttonStyle(.glass)
                .disabled(testingChannel != nil || notifications.channels.webhook.url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
    }

    // MARK: - Telegram Section

    private var telegramSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            LaPlumaToggleRow(
                title: "Telegram Bot 推送",
                subtitle: "支持文字与截图汇报",
                isOn: Binding(
                    get: { notifications.channels.telegram.enabled },
                    set: { notifications.channels.telegram.enabled = $0; isDirty = true }
                )
            )

            if notifications.channels.telegram.enabled {
                secretField(
                    label: "Bot Token",
                    placeholder: "123456:ABC-DEF...",
                    text: Binding(
                        get: { notifications.channels.telegram.botToken },
                        set: { notifications.channels.telegram.botToken = $0; isDirty = true }
                    ),
                    revealed: $revealTelegramToken
                )

                LaPlumaTextField(
                    label: "Chat ID",
                    placeholder: "-1001234567890",
                    text: Binding(
                        get: { notifications.channels.telegram.chatId },
                        set: { notifications.channels.telegram.chatId = $0; isDirty = true }
                    )
                )

                Button {
                    hapticTrigger.toggle()
                    Task { await testTelegram() }
                } label: {
                    HStack(spacing: 6) {
                        if testingChannel == "telegram" {
                            ProgressView().scaleEffect(0.75)
                        } else {
                            Image(systemName: "paperplane.fill")
                                .font(.system(size: 11.5))
                        }
                        Text(testingChannel == "telegram" ? "发送测试中…" : "测试 Telegram 推送")
                            .font(.system(size: 12.5, weight: .semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 28)
                }
                .buttonStyle(.glass)
                .disabled(
                    testingChannel != nil
                        || notifications.channels.telegram.botToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        || notifications.channels.telegram.chatId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                )
            }
        }
    }

    private func secretField(
        label: String,
        placeholder: String,
        text: Binding<String>,
        revealed: Binding<Bool>
    ) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(.secondary)
            HStack(spacing: 8) {
                Group {
                    if revealed.wrappedValue {
                        TextField(placeholder, text: text)
                    } else {
                        SecureField(placeholder, text: text)
                    }
                }
                .font(.system(size: 13.5, design: .monospaced))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)

                Button {
                    revealed.wrappedValue.toggle()
                } label: {
                    Image(systemName: revealed.wrappedValue ? "eye.slash" : "eye")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(
                LaPlumaPalette.cardMutedFill(colorScheme),
                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
            )
        }
    }

    // MARK: - Actions

    private func saveConfig() async {
        isSaving = true
        defer { isSaving = false }
        do {
            try await appState.client.saveNotificationConfig(notifications)
            isDirty = false
            appState.showToast("通知配置已保存")
            onSaved?()
        } catch {
            appState.showToast("保存失败：\(error.localizedDescription)", isError: true)
        }
    }

    private func testWebhook() async {
        testingChannel = "webhook"
        defer { testingChannel = nil }
        let wh = notifications.channels.webhook
        do {
            let res = try await appState.client.testNotificationChannel(
                channel: "webhook",
                config: [
                    "enabled": .bool(true),
                    "url": .string(wh.url),
                    "header": .string(wh.header),
                    "secret": .string(wh.secret),
                ]
            )
            testFeedback = ("webhook", res.success, res.message)
        } catch {
            testFeedback = ("webhook", false, error.localizedDescription)
        }
    }

    private func testTelegram() async {
        testingChannel = "telegram"
        defer { testingChannel = nil }
        let tg = notifications.channels.telegram
        do {
            let res = try await appState.client.testNotificationChannel(
                channel: "telegram",
                config: [
                    "enabled": .bool(true),
                    "botToken": .string(tg.botToken),
                    "chatId": .string(tg.chatId),
                ]
            )
            testFeedback = ("telegram", res.success, res.message)
        } catch {
            testFeedback = ("telegram", false, error.localizedDescription)
        }
    }
}
