import LaPlumaCore
import SwiftUI

struct SanityHeroCard: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let skland: SklandStatus
    let liveSanity: LiveSanityReading?
    let baseURL: URL
    let isSyncing: Bool
    let onSync: () -> Void
    let onBindTap: () -> Void
    var onSelectAccount: ((String) -> Void)? = nil
    var onSelectUID: ((String) -> Void)? = nil

    private var hasQuickSwitcher: Bool {
        (skland.accounts?.count ?? 0) > 1 || (skland.bindings?.count ?? 0) > 1
    }

    private var toneColor: Color {
        .accentColor
    }

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(LaPlumaPalette.cardFill(colorScheme))

            if let sanity = liveSanity {
                SanityLiquidWaveLayer(percent: sanity.percent, tone: toneColor, isFull: sanity.isFull)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            }

            VStack(alignment: .leading, spacing: 6) {
                headerRow
                if let sanity = liveSanity {
                    sanityBody(sanity)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    Spacer(minLength: 0)
                    unboundBody
                }
            }
            .padding(.horizontal, 13)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .overlay {
            RoundedRectangle(cornerRadius: 18)
                .strokeBorder(
                    colorScheme == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.03),
                    lineWidth: 1
                )
        }
        .shadow(
            color: Color.black.opacity(colorScheme == .dark ? 0.28 : 0.06),
            radius: 12,
            y: 5
        )
    }

    private var headerRow: some View {
        HStack(spacing: 8) {
            if skland.configured {
                if hasQuickSwitcher {
                    Menu {
                        if let accounts = skland.accounts, accounts.count > 1 {
                            Section("森空岛账号") {
                                ForEach(accounts) { acc in
                                    Button {
                                        onSelectAccount?(acc.id)
                                    } label: {
                                        HStack {
                                            Text("\(acc.resolvedDisplayName)\(acc.channel.map { " · \($0)" } ?? "")")
                                            if acc.active == true || acc.id == skland.activeAccountId {
                                                Image(systemName: "checkmark")
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if let bindings = skland.bindings, bindings.count > 1 {
                            Section("绑定角色") {
                                ForEach(bindings) { b in
                                    Button {
                                        onSelectUID?(b.uid)
                                    } label: {
                                        HStack {
                                            Text("\(b.nickname ?? b.uid)\(b.channelName.map { " · \($0)" } ?? "")")
                                            if b.uid == skland.uid {
                                                Image(systemName: "checkmark")
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 8) {
                            doctorAvatar
                            VStack(alignment: .leading, spacing: 1) {
                                HStack(spacing: 4) {
                                    Text(skland.nickname ?? "博士")
                                        .font(.system(size: 13.5, weight: .bold))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    if let lv = skland.profile?.level, lv > 0 {
                                        Text("Lv.\(lv)")
                                            .font(.system(size: 10, weight: .semibold))
                                            .monospacedDigit()
                                            .foregroundStyle(.secondary)
                                    }
                                    if let count = skland.accounts?.count, count > 1 {
                                        Text("×\(count)")
                                            .font(.system(size: 9.5, weight: .bold))
                                            .foregroundStyle(Color.accentColor)
                                            .padding(.horizontal, 4)
                                            .padding(.vertical, 1)
                                            .background(Color.accentColor.opacity(0.14), in: Capsule())
                                    }
                                    Image(systemName: "chevron.up.chevron.down")
                                        .font(.system(size: 8.5, weight: .bold))
                                        .foregroundStyle(.secondary)
                                }
                                let sub = [skland.channel, skland.profile?.cleanMainStageProgress].compactMap { $0 }.joined(separator: " · ")
                                if !sub.isEmpty {
                                    Text(sub)
                                        .font(.system(size: 10.5, weight: .medium))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                        }
                    }
                    .laPlumaCleanMenu()
                    .disabled(isSyncing)
                } else {
                    Button(action: onBindTap) {
                        HStack(spacing: 8) {
                            doctorAvatar
                            VStack(alignment: .leading, spacing: 1) {
                                HStack(spacing: 4) {
                                    Text(skland.nickname ?? "博士")
                                        .font(.system(size: 13.5, weight: .bold))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    if let lv = skland.profile?.level, lv > 0 {
                                        Text("Lv.\(lv)")
                                            .font(.system(size: 10, weight: .semibold))
                                            .monospacedDigit()
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                let sub = [skland.channel, skland.profile?.cleanMainStageProgress].compactMap { $0 }.joined(separator: " · ")
                                if !sub.isEmpty {
                                    Text(sub)
                                        .font(.system(size: 10.5, weight: .medium))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                Spacer(minLength: 0)
                Button("刷新森空岛理智", systemImage: "arrow.clockwise", action: onSync)
                    .labelStyle(.iconOnly)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .rotationEffect(.degrees(isSyncing && !reduceMotion ? 360 : 0))
                    .animation(
                        isSyncing && !reduceMotion ? .linear(duration: 0.9).repeatForever(autoreverses: false) : .default,
                        value: isSyncing
                    )
                    #if os(iOS)
                    .frame(minWidth: 44, minHeight: 44)
                    #else
                    .frame(width: 24, height: 24)
                    #endif
                    .contentShape(.rect)
                    .buttonStyle(.plain)
                    .disabled(isSyncing)
            } else {
                LaPlumaGlyphView(.sanity, size: 17)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 30, height: 30)
                    .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text("森空岛")
                        .font(.system(size: 13.5, weight: .bold))
                    Text("未绑定账号")
                        .font(.system(size: 10.5))
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
        }
    }

    @ViewBuilder
    private var doctorAvatar: some View {
        if let charID = skland.profile?.resolvedAvatarCharID,
           let url = LaPlumaClient.operatorAvatarURL(baseURL: baseURL, charID: charID) {
            AsyncImage(url: url) { phase in
                if let img = phase.image {
                    img.resizable().scaledToFill()
                } else {
                    avatarPlaceholder
                }
            }
            .frame(width: 30, height: 30)
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        } else {
            avatarPlaceholder
        }
    }

    private var avatarPlaceholder: some View {
        RoundedRectangle(cornerRadius: 9)
            .fill(Color.accentColor.opacity(0.18))
            .frame(width: 30, height: 30)
            .overlay {
                Text(String((skland.nickname ?? "博").prefix(1)))
                    .font(.subheadline.bold())
                    .foregroundStyle(Color.accentColor)
            }
    }

    private func sanityBody(_ sanity: LiveSanityReading) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Spacer(minLength: 0)
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                HStack(alignment: .center, spacing: 6) {
                    LaPlumaGlyphView(.sanity, size: 24)
                        .foregroundStyle(toneColor)
                    HStack(alignment: .firstTextBaseline, spacing: 2) {
                        Text("\(sanity.current)")
                            .font(.system(size: 32, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .tracking(-1.2)
                            .foregroundStyle(.primary)
                        Text("/\(sanity.max)")
                            .font(.system(size: 13, weight: .medium, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(.secondary.opacity(0.75))
                    }
                }
                Spacer(minLength: 4)
                if sanity.isFull {
                    HStack(spacing: 3) {
                        Image(systemName: "checkmark")
                            .font(.system(size: 9.5, weight: .bold))
                        Text("已满")
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .foregroundStyle(Color.accentColor)
                } else if let label = sanity.fullAtLabel {
                    HStack(spacing: 3) {
                        Image(systemName: "clock")
                            .font(.system(size: 9.5, weight: .medium))
                            .opacity(0.72)
                        Text(label)
                            .font(.system(size: 11, weight: .semibold))
                            .monospacedDigit()
                            .lineLimit(1)
                    }
                    .foregroundStyle(sanity.isHigh ? Color.accentColor : .secondary)
                }
            }
            Spacer(minLength: 0)
            microStatsRow
        }
    }

    private enum MicroStatTone {
        case muted, bright, warn
    }

    private struct MicroStatItem: Identifiable {
        let kind: ArknightsMicroStatKind
        let value: String
        let tone: MicroStatTone
        let label: String
        var id: ArknightsMicroStatKind { kind }
    }

    @ViewBuilder
    private var microStatsRow: some View {
        let items: [MicroStatItem] = {
            var out: [MicroStatItem] = []
            if let r = skland.routine {
                if r.dailyTotal > 0 {
                    out.append(MicroStatItem(
                        kind: .daily,
                        value: "\(r.dailyCurrent)/\(r.dailyTotal)",
                        tone: r.dailyCurrent >= r.dailyTotal ? .bright : .muted,
                        label: "日常任务 \(r.dailyCurrent)/\(r.dailyTotal)"
                    ))
                }
                if r.weeklyTotal > 0 {
                    out.append(MicroStatItem(
                        kind: .weekly,
                        value: "\(r.weeklyCurrent)/\(r.weeklyTotal)",
                        tone: r.weeklyCurrent >= r.weeklyTotal ? .bright : .muted,
                        label: "周常任务 \(r.weeklyCurrent)/\(r.weeklyTotal)"
                    ))
                }
            }
            if let c = skland.campaign, c.total > 0 {
                out.append(MicroStatItem(
                    kind: .campaign,
                    value: "\(c.current)",
                    tone: c.current >= c.total ? .bright : .muted,
                    label: "本周剿灭 \(c.current)/\(c.total)"
                ))
            }
            if let b = skland.building, b.laborMax > 0 {
                let tone: MicroStatTone = ((b.tiredCount ?? 0) > 0 || b.laborCurrent >= b.laborMax)
                    ? .warn
                    : ((b.recruitReady ?? 0) > 0 ? .bright : .muted)
                out.append(MicroStatItem(
                    kind: .drone,
                    value: "\(b.laborCurrent)",
                    tone: tone,
                    label: "基建无人机 \(b.laborCurrent)/\(b.laborMax)"
                ))
            }
            return out
        }()

        if !items.isEmpty {
            HStack(spacing: 0) {
                ForEach(items.enumerated(), id: \.element.id) { idx, item in
                    if idx > 0 {
                        Spacer(minLength: 4)
                    }
                    HStack(spacing: 3) {
                        ArknightsMicroGlyph(kind: item.kind, size: 12)
                        Text(item.value)
                            .font(.system(size: 10.5, weight: .semibold))
                            .monospacedDigit()
                            .lineLimit(1)
                    }
                    .foregroundStyle(microStatColor(item.tone))
                    .opacity(item.tone == .muted ? 0.7 : 1)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(item.label)
                }
            }
        }
    }

    private func microStatColor(_ tone: MicroStatTone) -> Color {
        switch tone {
        case .muted: return .secondary
        case .bright: return .primary
        case .warn: return .orange
        }
    }

    private var unboundBody: some View {
        Button(action: onBindTap) {
            HStack(spacing: 3) {
                Text("绑定森空岛")
                    .font(.subheadline.weight(.semibold))
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
            }
            .foregroundStyle(Color.accentColor)
        }
        .buttonStyle(.plain)
        .padding(.bottom, 2)
    }
}
