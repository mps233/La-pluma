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

    private enum MicroStatKind: String {
        case daily, weekly, campaign, drone
    }

    private enum MicroStatTone {
        case muted, bright, warn
    }

    private struct MicroStatItem: Identifiable {
        let kind: MicroStatKind
        let value: String
        let tone: MicroStatTone
        let label: String
        var id: String { kind.rawValue }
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
                ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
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
                    .font(.system(size: 13, weight: .semibold))
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(Color.accentColor)
        }
        .buttonStyle(.plain)
        .padding(.bottom, 2)
    }

    /// Vector Arknights in-game micro glyphs (24x24 design grid): Daily 24, Weekly 7, Annihilation emblem, Base Drone.
    private struct ArknightsMicroGlyph: View {
        let kind: MicroStatKind
        let size: CGFloat

        var body: some View {
            Canvas { context, canvasSize in
                let s = min(canvasSize.width, canvasSize.height) / 24.0
                let p: (CGFloat, CGFloat) -> CGPoint = { CGPoint(x: $0 * s, y: $1 * s) }
                let roundStroke: (CGFloat) -> StrokeStyle = { StrokeStyle(lineWidth: $0 * s, lineCap: .round, lineJoin: .round) }

                switch kind {
                case .daily:
                    var topArc = Path()
                    topArc.addArc(center: p(12, 12), radius: 8.8 * s, startAngle: .degrees(-88), endAngle: .degrees(-8), clockwise: false)
                    context.stroke(topArc, with: .foreground, style: roundStroke(2.1))

                    var topHead = Path()
                    topHead.move(to: p(22.8, 9.6))
                    topHead.addLine(to: p(20.4, 13.4))
                    topHead.addLine(to: p(17.6, 10.2))
                    topHead.closeSubpath()
                    context.fill(topHead, with: .foreground)

                    var botArc = Path()
                    botArc.addArc(center: p(12, 12), radius: 8.8 * s, startAngle: .degrees(92), endAngle: .degrees(172), clockwise: false)
                    context.stroke(botArc, with: .foreground, style: roundStroke(2.1))

                    var botHead = Path()
                    botHead.move(to: p(1.2, 14.4))
                    botHead.addLine(to: p(3.6, 10.6))
                    botHead.addLine(to: p(6.4, 13.8))
                    botHead.closeSubpath()
                    context.fill(botHead, with: .foreground)

                    var two = Path()
                    two.move(to: p(7.2, 10.1))
                    two.addCurve(to: p(11.1, 10.2), control1: p(7.4, 8.5), control2: p(11.1, 8.6))
                    two.addCurve(to: p(7.3, 14.3), control1: p(11.1, 11.4), control2: p(8.8, 12.6))
                    two.addLine(to: p(7.3, 15.3))
                    two.addLine(to: p(11.3, 15.3))
                    context.stroke(two, with: .foreground, style: roundStroke(1.8))

                    var four = Path()
                    four.move(to: p(16.2, 15.3))
                    four.addLine(to: p(16.2, 8.7))
                    four.addLine(to: p(12.9, 13.2))
                    four.addLine(to: p(17.3, 13.2))
                    context.stroke(four, with: .foreground, style: roundStroke(1.8))

                case .weekly:
                    let box = Path(roundedRect: CGRect(x: 3.2 * s, y: 5 * s, width: 17.6 * s, height: 15.8 * s), cornerRadius: 3 * s)
                    context.stroke(box, with: .foreground, style: roundStroke(2.0))

                    var bar = Path()
                    bar.move(to: p(3.2, 9.4))
                    bar.addLine(to: p(20.8, 9.4))
                    context.stroke(bar, with: .foreground, style: roundStroke(2.0))

                    var pins = Path()
                    pins.move(to: p(8, 2.8))
                    pins.addLine(to: p(8, 6.2))
                    pins.move(to: p(16, 2.8))
                    pins.addLine(to: p(16, 6.2))
                    context.stroke(pins, with: .foreground, style: roundStroke(2.2))

                    var seven = Path()
                    seven.move(to: p(9.4, 12.2))
                    seven.addLine(to: p(14.8, 12.2))
                    seven.addLine(to: p(11.1, 18))
                    context.stroke(seven, with: .foreground, style: roundStroke(2.1))

                case .campaign:
                    var outer = Path()
                    outer.move(to: p(12, 3.2))
                    outer.addLine(to: p(20.8, 12))
                    outer.addLine(to: p(12, 20.8))
                    outer.addLine(to: p(3.2, 12))
                    outer.closeSubpath()
                    context.stroke(outer, with: .foreground, style: roundStroke(1.9))

                    var inner = Path()
                    inner.move(to: p(12, 8.4))
                    inner.addLine(to: p(15.6, 12))
                    inner.addLine(to: p(12, 15.6))
                    inner.addLine(to: p(8.4, 12))
                    inner.closeSubpath()
                    context.stroke(inner, with: .foreground, style: roundStroke(1.6))

                    var hilts = Path()
                    hilts.move(to: p(3.5, 3.5)); hilts.addLine(to: p(7.6, 7.6))
                    hilts.move(to: p(20.5, 3.5)); hilts.addLine(to: p(16.4, 7.6))
                    hilts.move(to: p(3.5, 20.5)); hilts.addLine(to: p(7.6, 16.4))
                    hilts.move(to: p(20.5, 20.5)); hilts.addLine(to: p(16.4, 16.4))
                    context.stroke(hilts, with: .foreground, style: roundStroke(1.8))

                    var guards = Path()
                    guards.move(to: p(4.8, 7.6)); guards.addLine(to: p(7.6, 4.8))
                    guards.move(to: p(16.4, 4.8)); guards.addLine(to: p(19.2, 7.6))
                    guards.move(to: p(4.8, 16.4)); guards.addLine(to: p(7.6, 19.2))
                    guards.move(to: p(16.4, 19.2)); guards.addLine(to: p(19.2, 16.4))
                    context.stroke(guards, with: .foreground, style: roundStroke(1.7))

                case .drone:
                    let core = Path(roundedRect: CGRect(x: 8.3 * s, y: 8.3 * s, width: 7.4 * s, height: 7.4 * s), cornerRadius: 1.8 * s)
                    context.fill(core, with: .foreground)

                    var arms = Path()
                    arms.move(to: p(9.2, 9.2)); arms.addLine(to: p(4.6, 4.6))
                    arms.move(to: p(14.8, 9.2)); arms.addLine(to: p(19.4, 4.6))
                    arms.move(to: p(9.2, 14.8)); arms.addLine(to: p(4.6, 19.4))
                    arms.move(to: p(14.8, 14.8)); arms.addLine(to: p(19.4, 19.4))
                    context.stroke(arms, with: .foreground, style: roundStroke(2.1))

                    var rotors = Path()
                    rotors.move(to: p(2.6, 6.6)); rotors.addLine(to: p(6.6, 2.6))
                    rotors.move(to: p(17.4, 2.6)); rotors.addLine(to: p(21.4, 6.6))
                    rotors.move(to: p(2.6, 17.4)); rotors.addLine(to: p(6.6, 21.4))
                    rotors.move(to: p(17.4, 21.4)); rotors.addLine(to: p(21.4, 17.4))
                    context.stroke(rotors, with: .foreground, style: roundStroke(2.1))
                }
            }
            .frame(width: size, height: size)
        }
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
