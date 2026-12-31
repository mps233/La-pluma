import LaPlumaCore
import SwiftUI

struct CustomToolsView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme
    @State private var tools: [CustomToolInfo] = []
    @State private var selectedToolID: String?
    @State private var isLoading = false
    @State private var loadError: String?
    @State private var runningID: String?
    @State private var runningAction: String?
    @State private var useNormalToken = false
    @State private var blacklistText = ""
    @State private var yellowHeadhunting = true
    @State private var yellowModuleBlock = false
    @State private var strongholdMode = "badge"
    @State private var strongholdTarget = 3
    @State private var strongholdRuns = 60
    @State private var strongholdAttempts = 0
    @State private var pixelColor = 0
    @State private var pixelCells: [String: Int] = [:]
    @State private var pixelSwipe = true
    @State private var pixelGridDelay = "0"
    @State private var showClearPixelsConfirm = false
    @State private var dryRunPreview: String?
    @State private var hapticTrigger = false

    private var selectedTool: CustomToolInfo? {
        tools.first(where: { $0.id == selectedToolID }) ?? tools.first
    }

    var body: some View {
        Group {
            #if os(macOS)
            macToolsWorkspace
            #else
            ScrollView {
                VStack(spacing: LaPlumaMetrics.sectionGap) {
                    // Recognition Quick Cards
                    LaPlumaSectionCard(
                        icon: PrtsGlyph.operatorDossier.assetName,
                        title: "数据识别工具",
                        subtitle: "扫描游戏仓库材料与干员练度供养成规划使用",
                        tint: .blue
                    ) {
                        HStack(spacing: 10) {
                            recognitionTile(id: "depot", title: "仓库识别", icon: PrtsGlyph.packageBox.assetName, tint: .blue) {
                                try await appState.client.runDepotRecognition()
                            }
                            recognitionTile(id: "operbox", title: "干员识别", icon: PrtsGlyph.operatorDossier.assetName, tint: .purple) {
                                try await appState.client.runOperBoxRecognition()
                            }
                        }
                    }

                    // Built-in Tools Selector Grid
                    LaPlumaSectionCard(
                        icon: PrtsGlyph.tools.assetName,
                        title: "扩展小工具",
                        subtitle: "选择工具后在下方调整参数并运行",
                        tint: .accentColor
                    ) {
                        if isLoading && tools.isEmpty {
                            ProgressView("加载工具列表…").frame(maxWidth: .infinity).padding(.vertical, 20)
                        } else if let loadError, tools.isEmpty {
                            VStack(spacing: 8) {
                                Text("加载失败：\(loadError)")
                                    .font(.caption)
                                    .foregroundStyle(.red)
                                Button("重试") { Task { await loadTools() } }
                                    .buttonStyle(.glass)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                        } else if tools.isEmpty {
                            Text("服务端暂无可用自定义工具").font(.caption).foregroundStyle(.secondary)
                        } else {
                            LazyVGrid(
                                columns: [
                                    GridItem(.flexible(), spacing: LaPlumaMetrics.sectionGap),
                                    GridItem(.flexible(), spacing: LaPlumaMetrics.sectionGap),
                                ],
                                spacing: LaPlumaMetrics.sectionGap
                            ) {
                                ForEach(tools) { tool in
                                    let active = selectedTool?.id == tool.id
                                    let toolIcon = iconName(for: tool.id)
                                    Button {
                                        withAnimation(.spring(duration: 0.25)) {
                                            selectedToolID = tool.id
                                            dryRunPreview = nil
                                        }
                                    } label: {
                                        VStack(alignment: .leading, spacing: 6) {
                                            LaPlumaGlyphView(toolIcon, size: toolIcon.hasPrefix("prts-") ? 18 : 16, weight: .semibold)
                                                .foregroundStyle(active ? .white : Color.accentColor)
                                                .frame(width: 32, height: 32)
                                                .background(active ? Color.accentColor : Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                            Text(tool.name)
                                                .font(.system(size: 13.5, weight: .bold))
                                                .lineLimit(1)
                                            Text(tool.description)
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                                .lineLimit(2)
                                        }
                                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                                        .padding(11)
                                        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 14))
                                        .overlay {
                                            RoundedRectangle(cornerRadius: 14)
                                                .strokeBorder(active ? Color.accentColor : LaPlumaPalette.cardBorder(colorScheme), lineWidth: active ? 1.5 : 1)
                                        }
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }

                    // Active Tool Detail & Execution Card
                    if let tool = selectedTool {
                        LaPlumaSectionCard(
                            icon: iconName(for: tool.id),
                            title: tool.name,
                            subtitle: tool.description,
                            tint: .accentColor
                        ) {
                            VStack(alignment: .leading, spacing: 12) {
                                toolParametersContent(for: tool)

                                HStack(spacing: 10) {
                                    Button {
                                        hapticTrigger.toggle()
                                        Task { await run(tool: tool, dryRun: true) }
                                    } label: {
                                        Text("干跑检查")
                                            .font(.system(size: 13, weight: .semibold))
                                            .frame(maxWidth: .infinity)
                                            .frame(height: 30)
                                    }
                                    .buttonStyle(.glass)
                                    .disabled(runningID != nil || (tool.id == "pixel-paint" && pixelCells.isEmpty))

                                    Button {
                                        hapticTrigger.toggle()
                                        Task { await run(tool: tool, dryRun: false) }
                                    } label: {
                                        HStack(spacing: 5) {
                                            if runningID == tool.id && runningAction == "run" { ProgressView().tint(.white).scaleEffect(0.75) }
                                            Text(runningID == tool.id && runningAction == "run" ? "运行中…" : "立即执行")
                                                .font(.system(size: 13, weight: .semibold))
                                        }
                                        .frame(maxWidth: .infinity)
                                        .frame(height: 30)
                                    }
                                    .buttonStyle(.glassProminent)
                                    .disabled(runningID != nil || !appState.serviceOnline || (tool.id == "pixel-paint" && pixelCells.isEmpty))
                                }

                                dryRunPreviewBlock
                            }
                        }
                    }
                }
                .laPlumaDesktopReadable()
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .refreshable { await loadTools() }
            #endif
        }
        .background { LaPlumaBackdrop() }
        .navigationTitle("小工具")
        .laPlumaInlineNavigationTitle()
        .task { await loadTools() }
        .confirmationDialog("清空 24×24 点阵？", isPresented: $showClearPixelsConfirm, titleVisibility: .visible) {
            Button("确认清空", role: .destructive) { pixelCells = [:] }
            Button("取消", role: .cancel) {}
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    // MARK: - macOS Single-Screen 2-Column Master-Detail Tools Workspace (1:1 with Web CustomTools.tsx)

    #if os(macOS)
    private var macToolsWorkspace: some View {
        let g = LaPlumaMetrics.sectionGap
        return GeometryReader { geo in
            let availW = max(600, geo.size.width - g * 2)
            let availH = max(420, geo.size.height - g * 2)
            let listW = floor(min(max(availW * 0.28, 236), 300))
            let detailW = availW - g - listW

            Group {
                if isLoading && tools.isEmpty {
                    ProgressView("正在读取工具列表…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let loadError, tools.isEmpty {
                    VStack(spacing: 10) {
                        Text("工具列表暂不可用：\(loadError)")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Button("重试") { Task { await loadTools() } }
                            .buttonStyle(.glass)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    HStack(alignment: .top, spacing: g) {
                        // Left Tool List Column
                        LaPlumaSectionCard(
                            icon: PrtsGlyph.tools.assetName,
                            title: "扩展工具",
                            subtitle: "共 \(tools.count) 项可用",
                            tint: .accentColor
                        ) {
                            EmptyView()
                        } bodyContent: {
                            ScrollView {
                                VStack(spacing: 8) {
                                    ForEach(tools) { tool in
                                        let active = selectedTool?.id == tool.id
                                        let toolIcon = iconName(for: tool.id)
                                        Button {
                                            withAnimation(.spring(duration: 0.22)) {
                                                selectedToolID = tool.id
                                                dryRunPreview = nil
                                            }
                                        } label: {
                                            HStack(alignment: .top, spacing: 10) {
                                                LaPlumaGlyphView(toolIcon, size: toolIcon.hasPrefix("prts-") ? 17 : 15, weight: .semibold)
                                                    .foregroundStyle(active ? .white : Color.accentColor)
                                                    .frame(width: 30, height: 30)
                                                    .background(active ? Color.accentColor : Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                                VStack(alignment: .leading, spacing: 2) {
                                                    Text(tool.name)
                                                        .font(.subheadline.bold())
                                                        .foregroundStyle(.primary)
                                                        .lineLimit(1)
                                                    Text(tool.description)
                                                        .font(.caption2)
                                                        .foregroundStyle(.secondary)
                                                        .lineLimit(2)
                                                }
                                                Spacer(minLength: 0)
                                            }
                                            .padding(10)
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                            .background(
                                                active ? Color.accentColor.opacity(0.12) : LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6),
                                                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            )
                                            .overlay {
                                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                    .strokeBorder(active ? Color.accentColor : LaPlumaPalette.cardBorder(colorScheme), lineWidth: active ? 1.25 : 1)
                                            }
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .scrollIndicators(.never)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                        }
                        .frame(width: listW, height: availH)

                        // Right Detail Card (Pinned Header Actions + Scrollable Body)
                        if let tool = selectedTool {
                            LaPlumaSectionCard(
                                icon: iconName(for: tool.id),
                                title: tool.name,
                                subtitle: tool.description,
                                tint: .accentColor
                            ) {
                                HStack(spacing: 8) {
                                    Button {
                                        hapticTrigger.toggle()
                                        Task { await run(tool: tool, dryRun: true) }
                                    } label: {
                                        HStack(spacing: 5) {
                                            if runningID == tool.id && runningAction == "check" {
                                                ProgressView().controlSize(.mini)
                                            }
                                            Text("检查参数")
                                                .font(.system(size: 12.5, weight: .semibold))
                                        }
                                        .padding(.horizontal, 10)
                                        .frame(height: 28)
                                    }
                                    .buttonStyle(.glass)
                                    .disabled(runningID != nil || (tool.id == "pixel-paint" && pixelCells.isEmpty))

                                    Button {
                                        hapticTrigger.toggle()
                                        Task { await run(tool: tool, dryRun: false) }
                                    } label: {
                                        HStack(spacing: 5) {
                                            if runningID == tool.id && runningAction == "run" {
                                                ProgressView().tint(.white).controlSize(.mini)
                                            } else {
                                                Image(systemName: "play.fill").font(.system(size: 10.5))
                                            }
                                            Text(runningID == tool.id && runningAction == "run" ? "运行中…" : "立即执行")
                                                .font(.system(size: 12.5, weight: .semibold))
                                        }
                                        .padding(.horizontal, 12)
                                        .frame(height: 28)
                                    }
                                    .buttonStyle(.glassProminent)
                                    .disabled(runningID != nil || !appState.serviceOnline || (tool.id == "pixel-paint" && pixelCells.isEmpty))
                                }
                            } bodyContent: {
                                ScrollView {
                                    VStack(alignment: .leading, spacing: 14) {
                                        toolParametersContent(for: tool)
                                        dryRunPreviewBlock
                                    }
                                }
                                .scrollIndicators(.never)
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                            }
                            .frame(width: detailW, height: availH)
                        }
                    }
                }
            }
            .padding(g)
            .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
        }
    }
    #endif

    @ViewBuilder
    private func toolParametersContent(for tool: CustomToolInfo) -> some View {
        if tool.id == "pixel-paint" {
            pixelPaintWorkspace
        } else if tool.id == "auto-raise-potential" {
            LaPlumaToggleRow(title: "同时使用通用信物", subtitle: "开启后允许消耗通用干员信物提升潜能", isOn: $useNormalToken)
                .padding(12)
                .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else if tool.id == "event-shop-blacklist" {
            VStack(alignment: .leading, spacing: 6) {
                Text("商店黑名单物品（每行一项或逗号分隔，最多 100 项）")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                TextField("家具零件\n芯片助剂", text: $blacklistText, axis: .vertical)
                    .lineLimit(5...10)
                    .textFieldStyle(.plain)
                    .font(.subheadline)
                    .frame(minWidth: 0, maxWidth: .infinity, alignment: .topLeading)
                    .padding(12)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                    }
            }
        } else if tool.id == "yellow-ticket-store" {
            VStack(alignment: .leading, spacing: 10) {
                Toggle("兑换全部寻访凭证（≥ 258 黄票）", isOn: $yellowHeadhunting)
                    .font(.subheadline)
                Toggle("兑换模组数据块", isOn: $yellowModuleBlock)
                    .font(.subheadline)
                Text("同时勾选两项时将自动启用 sequential 顺序连购模式。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } else if tool.id == "stronghold-protocol" {
            VStack(alignment: .leading, spacing: 12) {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("运行模式").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Picker("运行模式", selection: $strongholdMode) {
                            Text("刷策略角标（通关）").tag("badge")
                            Text("刷等级分（放生速通）").tag("score")
                        }
                        .labelsHidden()
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }

                    if strongholdMode == "badge" {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("角标目标").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            Picker("角标目标", selection: $strongholdTarget) {
                                Text("金色角标（3 次）").tag(3)
                                Text("彩色角标（6 次）").tag(6)
                            }
                            .labelsHidden()
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            Text("目标通关次数").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            HStack {
                                Text("\(strongholdRuns) 次").font(.subheadline.bold()).monospacedDigit()
                                Spacer()
                                Stepper("", value: $strongholdRuns, in: 1...999, step: 5).labelsHidden()
                            }
                            .padding(.horizontal, 10)
                            .frame(height: 32)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            Text("最大尝试次数").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            HStack {
                                Text(strongholdAttempts == 0 ? "不限" : "\(strongholdAttempts) 次").font(.subheadline.bold()).monospacedDigit()
                                Spacer()
                                Stepper("", value: $strongholdAttempts, in: 0...999, step: 5).labelsHidden()
                            }
                            .padding(.horizontal, 10)
                            .frame(height: 32)
                            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                }

                Text("第 3 期「规程」：请在游戏内进入卫戍协议「极速模拟」界面并确认使用默认装扮后再启动。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } else {
            Text("该工具无需额外参数，可直接点击右上角检查参数或立即执行。")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func paletteColor(_ idx: Int) -> Color {
        Color(hue: Double(idx % 40) * 9.0 / 360.0, saturation: 0.62, brightness: 0.85)
    }

    private var pixelPaintWorkspace: some View {
        let gridSide: CGFloat = 288
        let cellSide: CGFloat = gridSide / 24.0
        return HStack(alignment: .top, spacing: 16) {
            // Left: Interactive 24x24 Canvas
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("24×24 点阵画板")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text("已填 \(pixelCells.count) 格")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Button("清空点阵") {
                        showClearPixelsConfirm = true
                    }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.glass)
                    .disabled(pixelCells.isEmpty)
                }

                Canvas { context, size in
                    let step = size.width / 24.0
                    let bg = colorScheme == .dark ? Color.white.opacity(0.04) : Color.black.opacity(0.04)
                    let line = colorScheme == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.08)
                    context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(bg))
                    for (key, cIdx) in pixelCells {
                        let parts = key.split(separator: ":").compactMap { Int($0) }
                        if parts.count == 2 {
                            let rect = CGRect(x: CGFloat(parts[0]) * step + 0.5, y: CGFloat(parts[1]) * step + 0.5, width: step - 1, height: step - 1)
                            context.fill(Path(roundedRect: rect, cornerRadius: 2), with: .color(paletteColor(cIdx)))
                        }
                    }
                    var gridPath = Path()
                    for i in 1..<24 {
                        let p = CGFloat(i) * step
                        gridPath.move(to: CGPoint(x: p, y: 0))
                        gridPath.addLine(to: CGPoint(x: p, y: size.height))
                        gridPath.move(to: CGPoint(x: 0, y: p))
                        gridPath.addLine(to: CGPoint(x: size.width, y: p))
                    }
                    context.stroke(gridPath, with: .color(line), lineWidth: 0.5)
                }
                .frame(width: gridSide, height: gridSide)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                }
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { value in
                            let x = Int(value.location.x / cellSide)
                            let y = Int(value.location.y / cellSide)
                            if (0..<24).contains(x), (0..<24).contains(y) {
                                pixelCells["\(x):\(y)"] = pixelColor
                            }
                        }
                )
            }

            // Right: 40-Color Palette & Options
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("色板（共 40 色）")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    HStack(spacing: 5) {
                        Circle()
                            .fill(paletteColor(pixelColor))
                            .frame(width: 12, height: 12)
                        Text("当前 #\(pixelColor + 1)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }

                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 5), count: 8), spacing: 5) {
                    ForEach(0..<40, id: \.self) { idx in
                        Button {
                            pixelColor = idx
                        } label: {
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(paletteColor(idx))
                                .frame(height: 24)
                                .overlay {
                                    if pixelColor == idx {
                                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                                            .strokeBorder(.white, lineWidth: 2)
                                    }
                                }
                        }
                        .buttonStyle(.plain)
                        .help("色板 #\(idx + 1)")
                    }
                }

                LaPlumaToggleRow(title: "同色同行拖动填色", subtitle: "合并连续格子提升填色速度", isOn: $pixelSwipe)
                    .padding(10)
                    .background(LaPlumaPalette.cardMutedFill(colorScheme).opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                LaPlumaTextField(label: "每格额外等待（毫秒）", placeholder: "0", text: $pixelGridDelay, keyboard: .numberPad)
            }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .topLeading)
        }
    }

    @ViewBuilder
    private var dryRunPreviewBlock: some View {
        if let dryRunPreview {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("干跑计划输出")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("清除") { self.dryRunPreview = nil }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        #if os(iOS)
                        .frame(minHeight: 44)
                        #endif
                        .buttonStyle(.plain)
                }
                ScrollView {
                    Text(dryRunPreview)
                        .font(.system(size: 11, design: .monospaced))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                }
                .frame(maxHeight: 160)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
    }

    private func recognitionTile(id: String, title: String, icon: String, tint: Color, action: @escaping () async throws -> Void) -> some View {
        Button {
            hapticTrigger.toggle()
            Task {
                runningID = id
                defer { runningID = nil }
                do {
                    try await action()
                    appState.showToast("已启动\(title)")
                } catch {
                    appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
                }
            }
        } label: {
            VStack(spacing: 8) {
                if runningID == id {
                    ProgressView().frame(height: 28)
                } else {
                    LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 22 : 20, weight: .semibold)
                        .foregroundStyle(tint)
                        .frame(width: 40, height: 40)
                        .background(tint.opacity(0.15), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                Text(title).font(.system(size: 13.5, weight: .bold))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 15))
            .overlay { RoundedRectangle(cornerRadius: 15).strokeBorder(LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1) }
        }
        .buttonStyle(.plain)
        .disabled(runningID != nil || !appState.serviceOnline)
    }

    private func iconName(for id: String) -> String {
        switch id {
        case "pixel-paint": return "paintbrush.fill"
        case "auto-raise-potential": return PrtsGlyph.mastery.assetName
        case "material-synthesis": return PrtsGlyph.sanity.assetName
        case "cursed-relic": return PrtsGlyph.crown.assetName
        case "event-shop-blacklist", "green-ticket-store", "yellow-ticket-store", "red-ticket-store": return PrtsGlyph.storeCart.assetName
        case "stronghold-protocol": return "shield.lefthalf.filled"
        default: return PrtsGlyph.tools.assetName
        }
    }

    private func loadTools() async {
        isLoading = true
        loadError = nil
        defer { isLoading = false }
        do {
            let list = try await appState.client.listCustomTools()
            tools = list
            if selectedToolID == nil { selectedToolID = list.first?.id }
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func run(tool: CustomToolInfo, dryRun: Bool) async {
        runningID = tool.id
        runningAction = dryRun ? "check" : "run"
        defer {
            runningID = nil
            runningAction = nil
        }
        var params: [String: JSONValue] = [:]
        if tool.id == "pixel-paint" {
            var grouped: [Int: [[Int]]] = [:]
            for (key, cIdx) in pixelCells {
                let parts = key.split(separator: ":").compactMap { Int($0) }
                if parts.count == 2 {
                    grouped[cIdx, default: []].append(parts)
                }
            }
            guard !grouped.isEmpty else {
                appState.showToast("请先在 24×24 点阵上点击绘制格子", isError: true)
                return
            }
            let groupsArray: [JSONValue] = grouped.keys.sorted().map { cIdx in
                let pts: [JSONValue] = (grouped[cIdx] ?? []).map { pair in
                    .array([.number(Double(pair[0])), .number(Double(pair[1]))])
                }
                return .object(["color": .number(Double(cIdx)), "points": .array(pts)])
            }
            params["groups"] = .array(groupsArray)
            params["swipe"] = .bool(pixelSwipe)
            params["grid_delay"] = .number(Double(Int(pixelGridDelay) ?? 0))
        } else if tool.id == "auto-raise-potential" {
            params["use_normal_token"] = .bool(useNormalToken)
        } else if tool.id == "event-shop-blacklist" {
            let items = blacklistText
                .split { $0 == "\n" || $0 == "," || $0 == "，" }
                .map { String($0).trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
            params["blacklist"] = .array(items.map { .string($0) })
        } else if tool.id == "yellow-ticket-store" {
            guard yellowHeadhunting || yellowModuleBlock else {
                appState.showToast("请至少勾选一项黄票商店兑换目标", isError: true)
                return
            }
            params["headhunting_permit"] = .bool(yellowHeadhunting)
            params["module_data_block"] = .bool(yellowModuleBlock)
        } else if tool.id == "stronghold-protocol" {
            params["mode"] = .string(strongholdMode)
            if strongholdMode == "badge" {
                params["theme"] = .string("Regulation")
                params["target"] = .number(Double(strongholdTarget))
                params["runs"] = .number(Double(strongholdRuns))
                params["attempts"] = .number(Double(strongholdAttempts))
            }
        }
        do {
            let result = try await appState.client.runCustomTool(toolId: tool.id, params: params, dryRun: dryRun)
            if dryRun {
                let encoder = JSONEncoder()
                encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
                if let data = try? encoder.encode(result), let text = String(data: data, encoding: .utf8) {
                    dryRunPreview = text
                }
                appState.showToast("「\(tool.name)」干跑检查完成")
            } else {
                dryRunPreview = nil
                appState.showToast("已开始执行「\(tool.name)」")
            }
        } catch {
            appState.showToast("执行失败：\(error.localizedDescription)", isError: true)
        }
    }
}
