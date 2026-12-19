import LaPlumaCore
import SwiftUI

struct SanityHeroCard: View {
    @Environment(\.colorScheme) private var colorScheme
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
                Spacer(minLength: 0)
                if let sanity = liveSanity {
                    sanityBody(sanity)
                } else {
                    unboundBody
                }
            }
            .padding(.horizontal, 13)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(
                    colorScheme == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.03),
                    lineWidth: 1
                )
        )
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
                                HStack(spacing: 3) {
                                    Text(skland.nickname ?? "博士")
                                        .font(.system(size: 13.5, weight: .bold))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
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
                    .disabled(isSyncing)
                } else {
                    doctorAvatar
                    VStack(alignment: .leading, spacing: 1) {
                        Text(skland.nickname ?? "博士")
                            .font(.system(size: 13.5, weight: .bold))
                            .lineLimit(1)
                        let sub = [skland.channel, skland.profile?.cleanMainStageProgress].compactMap { $0 }.joined(separator: " · ")
                        if !sub.isEmpty {
                            Text(sub)
                                .font(.system(size: 10.5, weight: .medium))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }
                Spacer(minLength: 0)
                Button(action: onSync) {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .rotationEffect(.degrees(isSyncing ? 360 : 0))
                        .animation(isSyncing ? .linear(duration: 0.9).repeatForever(autoreverses: false) : .default, value: isSyncing)
                        .frame(width: 24, height: 24)
                }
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
        RoundedRectangle(cornerRadius: 9, style: .continuous)
            .fill(Color.accentColor.opacity(0.18))
            .frame(width: 30, height: 30)
            .overlay(
                Text(String((skland.nickname ?? "博").prefix(1)))
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Color.accentColor)
            )
    }

    private func sanityBody(_ sanity: LiveSanityReading) -> some View {
        VStack(alignment: .leading, spacing: 5) {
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
                    HStack(spacing: 4) {
                        Circle()
                            .fill(Color.accentColor)
                            .frame(width: 5, height: 5)
                        Text("已满")
                            .font(.system(size: 10.5, weight: .semibold))
                    }
                    .foregroundStyle(Color.accentColor)
                    .padding(.horizontal, 7.5)
                    .padding(.vertical, 3)
                    .background(Color.accentColor.opacity(colorScheme == .dark ? 0.18 : 0.12), in: Capsule())
                    .overlay(
                        Capsule()
                            .strokeBorder(Color.accentColor.opacity(colorScheme == .dark ? 0.28 : 0.20), lineWidth: 0.75)
                    )
                } else if let label = sanity.fullAtLabel {
                    Text(label)
                        .font(.system(size: 11, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(sanity.isHigh ? Color.accentColor : .secondary)
                        .lineLimit(1)
                }
            }

            microStatsRow
        }
    }

    @ViewBuilder
    private var microStatsRow: some View {
        let items: [(String, String, Color)] = {
            var out: [(String, String, Color)] = []
            if let r = skland.routine {
                out.append(("日", "\(r.dailyCurrent)/\(r.dailyTotal)", r.dailyCurrent >= r.dailyTotal ? .green : .secondary))
                out.append(("周", "\(r.weeklyCurrent)/\(r.weeklyTotal)", r.weeklyCurrent >= r.weeklyTotal ? .green : .secondary))
            }
            if let c = skland.campaign {
                out.append(("剿", "\(c.current)", c.current >= c.total ? .green : .secondary))
            }
            if let b = skland.building {
                out.append(("机", "\(b.laborCurrent)", b.laborCurrent >= b.laborMax ? .orange : .accentColor))
            }
            return out
        }()

        if !items.isEmpty {
            HStack(spacing: 6) {
                ForEach(items, id: \.0) { key, val, color in
                    HStack(spacing: 2) {
                        Text(key)
                            .foregroundStyle(.secondary.opacity(0.75))
                        Text(val)
                            .fontWeight(.semibold)
                            .foregroundStyle(color)
                    }
                    .font(.system(size: 9.5))
                    .monospacedDigit()
                    .lineLimit(1)
                }
            }
        }
    }

    private var unboundBody: some View {
        Button(action: onBindTap) {
            HStack(spacing: 3) {
                Text("绑定森空岛")
                    .font(.system(size: 13, weight: .semibold))
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(Color.accentColor)
        }
        .buttonStyle(.plain)
        .padding(.bottom, 2)
    }
}

/// Smooth GPU-animated bottom-up sinusoidal liquid reservoir driven by SwiftUI TimelineView + Canvas.
private struct SanityLiquidWaveLayer: View {
    @Environment(\.colorScheme) private var colorScheme
    let percent: Double
    let tone: Color
    let isFull: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0)) { timeline in
            Canvas { context, size in
                let t = timeline.date.timeIntervalSinceReferenceDate
                let clamped = max(0, min(100, percent))
                let fillFraction: Double = clamped <= 0 ? 0 : (isFull ? 0.74 : max(0.16, min(0.72, 0.14 + clamped * 0.0058)))
                let waterLineY = size.height * (1.0 - fillFraction)

                let topOpacity = colorScheme == .dark ? 0.24 : 0.17
                let bottomOpacity = colorScheme == .dark ? 0.09 : 0.05
                let backOpacity = colorScheme == .dark ? 0.13 : 0.10

                // Back slower wave
                var backPath = Path()
                let ampBack: CGFloat = isFull ? 3.2 : 4.5
                let wavelengthBack = size.width * 1.15
                backPath.move(to: CGPoint(x: 0, y: size.height))
                for x in stride(from: 0, through: size.width, by: 4) {
                    let phase = (Double(x) / Double(wavelengthBack)) * .pi * 2.0 - t * 0.65
                    let y = waterLineY - 2 + CGFloat(sin(phase)) * ampBack
                    backPath.addLine(to: CGPoint(x: x, y: y))
                }
                backPath.addLine(to: CGPoint(x: size.width, y: size.height))
                backPath.closeSubpath()
                context.fill(backPath, with: .color(tone.opacity(backOpacity)))

                // Front primary wave
                var frontPath = Path()
                let ampFront: CGFloat = isFull ? 2.4 : 3.5
                let wavelengthFront = size.width * 0.85
                frontPath.move(to: CGPoint(x: 0, y: size.height))
                for x in stride(from: 0, through: size.width, by: 4) {
                    let phase = (Double(x) / Double(wavelengthFront)) * .pi * 2.0 + t * 1.05
                    let y = waterLineY + CGFloat(sin(phase)) * ampFront
                    frontPath.addLine(to: CGPoint(x: x, y: y))
                }
                frontPath.addLine(to: CGPoint(x: size.width, y: size.height))
                frontPath.closeSubpath()

                let gradient = Gradient(colors: [tone.opacity(topOpacity), tone.opacity(bottomOpacity)])
                context.fill(
                    frontPath,
                    with: .linearGradient(
                        gradient,
                        startPoint: CGPoint(x: size.width / 2, y: waterLineY),
                        endPoint: CGPoint(x: size.width / 2, y: size.height)
                    )
                )
            }
        }
        .allowsHitTesting(false)
    }
}
