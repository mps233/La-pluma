import LaPlumaCore
import SwiftUI

struct RoguelikeView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var colorScheme

    private enum Mode: String, CaseIterable, Identifiable {
        case roguelike = "集成战略"
        case reclamation = "生息演算"
        var id: String { rawValue }
        var icon: String { self == .roguelike ? PrtsGlyph.roguelike.assetName : PrtsGlyph.compass.assetName }
    }

    private struct ThemeOption: Identifiable {
        let id: String
        let label: String
    }

    private let roguelikeThemes: [ThemeOption] = [
        .init(id: "Sarkaz", label: "萨卡兹"),
        .init(id: "Sami", label: "萨米"),
        .init(id: "Mizuki", label: "水月"),
        .init(id: "Phantom", label: "傀影"),
        .init(id: "JieGarden", label: "界园"),
        .init(id: "BlackFlow", label: "黑流树海"),
    ]

    private let reclamationThemes: [ThemeOption] = [
        .init(id: "Tales", label: "沙洲遗闻"),
        .init(id: "RelaunchAnchor", label: "重启锚点"),
    ]

    private let talesReclamationModes: [(Int, String)] = [
        (0, "沙洲：刷繁荣度（无存档）"),
        (1, "沙洲：制作工具刷繁荣度"),
    ]

    private let relaunchReclamationModes: [(Int, String)] = [
        (16, "重启锚点：RA-1 精耕细作"),
        (32, "重启锚点：RA-15 圣聆初雪 60 杀"),
        (48, "重启锚点：RA-4 维什戴尔 Boss"),
    ]

    private let collectibleRewardOptions: [(key: String, label: String)] = [
        ("hot_water", "热水壶"),
        ("shield", "护盾"),
        ("ingot", "源石锭"),
        ("hope", "希望"),
        ("random", "随机奖励"),
        ("key", "钥匙（水月）"),
        ("dice", "骰子（水月）"),
        ("ideas", "2 构想（萨卡兹）"),
        ("ticket", "票券（界园）"),
    ]

    private let blackflowRewardOptions: [(value: Int, label: String)] = [
        (1, "未编号物"),
        (2, "调查预付款"),
        (4, "空间租赁"),
        (8, "退行补偿"),
        (16, "林间代步"),
        (32, "巢寄生"),
        (64, "襁褓天马"),
        (128, "襁褓骏鹰"),
        (256, "襁褓巨龙"),
        (512, "襁褓九头蛇"),
        (1024, "襁褓白泽"),
        (2048, "襁褓金乌"),
    ]

    private let blackflowStrategyOptions: [(String, String)] = [
        ("", "按模式自动推断"),
        ("baby_animal", "培育襁褓动物"),
        ("investment", "投资路线"),
        ("burn_with_investment", "投资后速通三层"),
        ("burn", "速通三层"),
        ("ending1", "第一结局"),
        ("ending2", "第二结局"),
        ("ending3", "第三结局"),
    ]

    private let blackflowCultivationOptions: [(String, String)] = [
        ("swaddled_cat", "襁褓猫"),
        ("swaddled_feathered_serpent", "襁褓羽蛇"),
        ("swaddled_dog", "襁褓狗"),
        ("swaddled_cerberus", "襁褓三头犬"),
    ]

    private let jiePlayTimeTargets: [(Int, String)] = [
        (1, "令（掷地有声）"),
        (2, "黍（种因得果）"),
        (3, "年（三缺一）"),
    ]

    // Top-level mode
    @State private var mode: Mode = .roguelike

    // Roguelike core params
    @State private var selectedTheme = "Sarkaz"
    @State private var runMode = 0
    @State private var squad = ""
    @State private var roles = "稳扎稳打"
    @State private var coreChar = ""
    @State private var useSupport = false
    @State private var useNonfriendSupport = false
    @State private var startCount = ""
    @State private var difficulty = "-1"
    @State private var stopAtBoss = false
    @State private var stopAtMaxLevel = false
    @State private var investmentEnabled = true
    @State private var investmentsCount = ""
    @State private var stopWhenInvestmentFull = false
    @State private var investmentWithMoreScore = false

    // Mode 4 / 30003 collectible & opening params
    @State private var collectibleModeStartList: Set<String> = []
    @State private var startWithEliteTwo = false
    @State private var onlyStartWithEliteTwo = false
    @State private var collectibleModeShopping = false
    @State private var collectibleModeSquad = ""
    @State private var collectibleModeRoles = ""

    // Mode 6 / 7 monthly & deep exploration
    @State private var monthlySquadAutoIterate = false
    @State private var monthlySquadCheckComms = false
    @State private var deepExplorationAutoIterate = false

    // Theme-specific: Mizuki / Sami / Sarkaz / JieGarden / BlackFlow
    @State private var refreshTraderWithDice = false
    @State private var firstFloorFoldartal = ""
    @State private var startFoldartalList = ""
    @State private var expectedCollapsalParadigms = ""
    @State private var useFoldartal = false
    @State private var checkCollapsalParadigms = false
    @State private var doubleCheckCollapsalParadigms = false
    @State private var startWithSeed = ""
    @State private var findPlayTimeTarget = 1
    @State private var blackflowStrategy = ""
    @State private var blackflowCultivationTarget = "swaddled_cat"
    @State private var blackflowStartAnimals = ""
    @State private var blackflowStartRewardsMask = 0
    @State private var blackflowStartUtopia = false
    @State private var blackflowStartRewardPriority = ""

    // Reclamation-specific params
    @State private var reclamationTheme = "Tales"
    @State private var reclamationMode = 1
    @State private var toolsToCraft = "荧光棒"
    @State private var clearStore = false
    @State private var incrementMode = 0
    @State private var numCraftBatches = 16

    // UI & persistence
    @State private var showThemeAdvanced = true
    @State private var configLoaded = false
    @State private var saveTask: Task<Void, Never>?
    @State private var taskStatus: TaskStatusSnapshot?
    @State private var isLaunching = false
    @State private var hapticTrigger = false

    private var activeThemes: [ThemeOption] {
        mode == .roguelike ? roguelikeThemes : reclamationThemes
    }

    private var activeSelectedTheme: String {
        mode == .roguelike ? selectedTheme : reclamationTheme
    }

    private var roguelikeModesForTheme: [(Int, String)] {
        let head: [(Int, String)] = [
            (0, "刷分 / 奖励点数"),
            (1, "刷源石锭投资"),
            (4, "凹开局奖励（烧水）"),
        ]
        let tail: [(Int, String)] = [
            (6, "月度小队"),
            (7, "深入调查"),
        ]
        let extra: [(Int, String)]
        switch selectedTheme {
        case "Sami": extra = [(5, "刷坍缩范式（萨米）")]
        case "Sarkaz": extra = [(10001, "快速第一层（萨卡兹）")]
        case "JieGarden": extra = [(20001, "常乐节点（界园）")]
        case "BlackFlow": extra = [(30001, "刷襁褓动物（黑流树海）"), (30003, "刷开局（黑流树海）")]
        default: extra = []
        }
        return head + extra + tail
    }

    private var squadChoicesForTheme: [(value: String, label: String)] {
        let common = ["指挥分队", "后勤分队", "突击战术分队", "堡垒战术分队", "远程战术分队", "破坏战术分队"]
        let specific: [String]
        switch selectedTheme {
        case "Phantom":
            specific = ["集群分队", "矛头分队", "研究分队"]
        case "Mizuki":
            specific = ["集群分队", "矛头分队", "心胜于物分队", "物尽其用分队", "以人为本分队", "研究分队"]
        case "Sami":
            specific = ["集群分队", "矛头分队", "永恒狩猎分队", "生活至上分队", "科学主义分队", "特训分队"]
        case "Sarkaz":
            specific = ["集群分队", "矛头分队", "魂灵护送分队", "博闻广记分队", "蓝图测绘分队", "因地制宜分队", "异想天开分队", "点刺成锭分队", "拟态学者分队", "专业人士分队"]
        case "JieGarden":
            specific = ["特勤分队", "高台突破分队", "地面突破分队", "游客分队", "司岁台分队", "天师府分队", "花团锦簇分队", "棋行险着分队", "岁影回音分队", "知学分队", "商贾分队"]
        case "BlackFlow":
            specific = ["特勤分队"]
        default:
            specific = []
        }
        var seen = Set<String>()
        var result: [(String, String)] = [("", "默认（由 MAA 选择）")]
        for name in specific + common + ["高规格分队"] where seen.insert(name).inserted {
            result.append((name, name))
        }
        return result
    }

    private var roleChoicesForTheme: [(value: String, label: String)] {
        var list: [(String, String)] = [
            ("稳扎稳打", "稳扎稳打（重装/术师/狙击）"),
            ("先手必胜", "先手必胜（先锋/狙击/特种）"),
            ("取长补短", "取长补短（近卫/辅助/医疗）"),
        ]
        if selectedTheme == "JieGarden" {
            list.append(("灵活部署", "灵活部署（先锋/辅助/特种）"))
            list.append(("坚不可摧", "坚不可摧（重装/术师/医疗）"))
        }
        list.append(("随心所欲", "随心所欲（三张随机）"))
        return list
    }

    private var activeModes: [(Int, String)] {
        if mode == .roguelike { return roguelikeModesForTheme }
        return reclamationTheme == "RelaunchAnchor" ? relaunchReclamationModes : talesReclamationModes
    }

    private var activeRunMode: Int {
        mode == .roguelike ? runMode : reclamationMode
    }

    private var isRoguelikeRunning: Bool {
        guard taskStatus?.isRunning == true else { return false }
        let tt = taskStatus?.taskType?.lowercased() ?? ""
        return tt == "roguelike" || tt == "reclamation" || taskStatus?.roguelikeProgress != nil
    }

    var body: some View {
        Group {
            #if os(macOS)
            macRoguelikeWorkspace
            #else
            ScrollView {
                VStack(spacing: LaPlumaMetrics.sectionGap) {
                    LaPlumaSegmentedBar(
                        options: Mode.allCases,
                        selection: $mode,
                        label: { $0.rawValue },
                        icon: { $0.icon }
                    )

                    if let prog = taskStatus?.roguelikeProgress, isRoguelikeRunning {
                        liveProgressCard(prog)
                    }

                    // 1. Theme Grid Card
                    LaPlumaSectionCard(
                        icon: mode == .roguelike ? PrtsGlyph.roguelike.assetName : PrtsGlyph.compass.assetName,
                        title: "主题选择",
                        subtitle: mode == .roguelike ? "选择集成战略主题（自动切换专属模式与分队）" : "选择生息演算剧本",
                        tint: .purple
                    ) {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                            ForEach(activeThemes) { theme in
                                let active = activeSelectedTheme == theme.id
                                Button(theme.label) {
                                    selectTheme(theme.id)
                                }
                                .font(.system(size: 13, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 10)
                                .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 12))
                                .overlay {
                                    RoundedRectangle(cornerRadius: 12)
                                        .strokeBorder(active ? Color.accentColor : LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                                }
                                .foregroundStyle(active ? .white : .primary)
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    // 2. Mode & Core Parameters Card
                    LaPlumaSectionCard(
                        icon: "slider.horizontal.3",
                        title: "模式与基础参数",
                        subtitle: "自动记忆上次配置",
                        tint: .accentColor
                    ) {
                        VStack(alignment: .leading, spacing: 12) {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("运行模式")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                VStack(spacing: 6) {
                                    ForEach(activeModes, id: \.0) { val, title in
                                        let active = activeRunMode == val
                                        Button {
                                            if mode == .roguelike {
                                                runMode = val
                                            } else {
                                                reclamationMode = val
                                            }
                                            scheduleSaveConfig()
                                        } label: {
                                            HStack {
                                                Text(title)
                                                    .font(.system(size: 13, weight: active ? .semibold : .medium))
                                                Spacer()
                                                if active {
                                                    Image(systemName: "checkmark.circle.fill")
                                                        .foregroundStyle(Color.accentColor)
                                                }
                                            }
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 9)
                                            .background(
                                                active ? Color.accentColor.opacity(0.14) : LaPlumaPalette.cardMutedFill(colorScheme),
                                                in: RoundedRectangle(cornerRadius: 11, style: .continuous)
                                            )
                                            .foregroundStyle(active ? .primary : .secondary)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }

                            if mode == .roguelike {
                                roguelikeCoreControls
                            } else {
                                reclamationControls
                            }
                        }
                    }

                    // 3. Theme / Mode Specific Advanced Parameters Card (Roguelike only)
                    if mode == .roguelike {
                        roguelikeAdvancedCard
                    }

                    // 4. Launch CTA
                    roguelikeLaunchButton
                }
                .laPlumaDesktopReadable()
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            #endif
        }
        .background { LaPlumaBackdrop() }
        .navigationTitle("集成战略")
        .laPlumaInlineNavigationTitle()
        .task {
            await loadSavedConfig()
            while !Task.isCancelled {
                if let status = try? await appState.client.fetchTaskStatus() {
                    taskStatus = status
                }
                do { try await Task.sleep(for: .seconds(taskStatus?.isRunning == true ? 2.5 : 8)) } catch { break }
            }
        }
        .onChange(of: buildSavedConfigPayload()) { _, _ in
            scheduleSaveConfig()
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: hapticTrigger)
    }

    private func selectTheme(_ id: String) {
        withAnimation(.spring(duration: 0.25)) {
            if mode == .roguelike {
                selectedTheme = id
                if !roguelikeModesForTheme.contains(where: { $0.0 == runMode }) {
                    runMode = 0
                }
                if !roleChoicesForTheme.contains(where: { $0.value == roles }) {
                    roles = "稳扎稳打"
                }
            } else {
                reclamationTheme = id
                let valid = id == "RelaunchAnchor" ? relaunchReclamationModes : talesReclamationModes
                if !valid.contains(where: { $0.0 == reclamationMode }) {
                    reclamationMode = valid.first?.0 ?? 0
                }
            }
        }
        scheduleSaveConfig()
    }

    @ViewBuilder
    private var roguelikeLaunchButton: some View {
        if isRoguelikeRunning {
            Button {
                hapticTrigger.toggle()
                Task {
                    await appState.stopCurrentTask()
                    if let status = try? await appState.client.fetchTaskStatus() {
                        taskStatus = status
                    }
                }
            } label: {
                Label("终止执行", systemImage: "stop.fill")
                    .font(.system(size: 13.5, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 32)
            }
            .buttonStyle(.glassProminent)
            .tint(.red)
        } else {
            Button {
                hapticTrigger.toggle()
                Task { await startRoguelike() }
            } label: {
                HStack(spacing: 6) {
                    if isLaunching { ProgressView().tint(.white).scaleEffect(0.75) }
                    Label(isLaunching ? "启动中…" : "立即执行\(mode.rawValue)", systemImage: "play.fill")
                        .font(.system(size: 13.5, weight: .semibold))
                }
                .frame(maxWidth: .infinity)
                .frame(height: 32)
            }
            .buttonStyle(.glassProminent)
            .disabled(isLaunching || !appState.serviceOnline)
        }
    }

    // MARK: - macOS Single-Screen 2-Column Workspace (1:1 with Web RoguelikeTasks.tsx)

    #if os(macOS)
    private var macRoguelikeWorkspace: some View {
        let g = LaPlumaMetrics.sectionGap
        return VStack(alignment: .leading, spacing: g) {
            HStack(spacing: 12) {
                LaPlumaSegmentedBar(
                    options: Mode.allCases,
                    selection: $mode,
                    label: { $0.rawValue },
                    icon: { $0.icon }
                )

                Spacer(minLength: 8)

                if let prog = taskStatus?.roguelikeProgress, isRoguelikeRunning {
                    HStack(spacing: 10) {
                        Circle().fill(.green).frame(width: 7, height: 7)
                        Text("\(prog.theme ?? selectedTheme)")
                            .font(.caption.bold())
                        Text("\(prog.floor ?? 0)层 · \(prog.step ?? 0)步")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                        Text("投资 \(prog.investmentCount ?? 0)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                        Text("已完成 \(prog.runsCompleted ?? 0) 局")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 34)
                    .glassEffect(.regular, in: .capsule)
                }
            }

            GeometryReader { geo in
                let leftW = floor(min(max(geo.size.width * 0.34, 280), 370))
                let rightW = max(340, geo.size.width - g - leftW)
                HStack(alignment: .top, spacing: g) {
                    macRoguelikeLeftPanel
                        .frame(width: leftW, height: geo.size.height)
                    macRoguelikeRightPanel
                        .frame(width: rightW, height: geo.size.height)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(g)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var macRoguelikeLeftPanel: some View {
        LaPlumaSectionCard(
            icon: mode == .roguelike ? PrtsGlyph.roguelike.assetName : PrtsGlyph.compass.assetName,
            title: "主题与开关",
            subtitle: mode == .roguelike ? "选择主题并配置运行开关" : "选择生息演算剧本与开关",
            tint: .purple
        ) {
            LaPlumaBadge(text: "\(activeThemes.count) 个可用", tint: .purple)
        } bodyContent: {
            VStack(spacing: 10) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        // 2-Column Theme Grid with Chinese label + English ID (matching Web)
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                            ForEach(activeThemes) { theme in
                                let active = activeSelectedTheme == theme.id
                                Button {
                                    selectTheme(theme.id)
                                } label: {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(theme.label)
                                            .font(.subheadline.bold())
                                        Text(theme.id)
                                            .font(.caption2.monospaced())
                                            .opacity(active ? 0.85 : 0.6)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 8)
                                    .background(active ? Color.accentColor : LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 11))
                                    .overlay {
                                        RoundedRectangle(cornerRadius: 11)
                                            .strokeBorder(active ? Color.accentColor : LaPlumaPalette.cardBorder(colorScheme), lineWidth: 1)
                                    }
                                    .foregroundStyle(active ? .white : .primary)
                                }
                                .buttonStyle(.plain)
                            }
                        }

                        LaPlumaTextField(
                            label: "自定义主题代号",
                            placeholder: "如 Sarkaz / BlackFlow",
                            text: mode == .roguelike ? $selectedTheme : $reclamationTheme
                        )

                        Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)

                        // All Boolean Toggles consolidated in left rail (matching Web .roguelike-toggle-list)
                        VStack(spacing: 8) {
                            if mode == .roguelike {
                                LaPlumaToggleRow(title: "开局干员使用助战", isOn: $useSupport)
                                LaPlumaToggleRow(title: "允许非好友助战", isOn: $useNonfriendSupport)
                                LaPlumaToggleRow(title: "投资源石锭", isOn: $investmentEnabled)
                                LaPlumaToggleRow(title: "投资满后自动停止", isOn: $stopWhenInvestmentFull)
                                LaPlumaToggleRow(title: "肉鸽等级满后自动停止", isOn: $stopAtMaxLevel)
                                if runMode == 0 {
                                    LaPlumaToggleRow(title: "最终 Boss 前停止", isOn: $stopAtBoss)
                                }
                                if runMode == 1 {
                                    LaPlumaToggleRow(title: "投资后顺路购物", isOn: $investmentWithMoreScore)
                                }
                                if runMode == 4 {
                                    LaPlumaToggleRow(title: "凹精二直升", isOn: $startWithEliteTwo)
                                    if startWithEliteTwo {
                                        LaPlumaToggleRow(title: "只凹精二直升", isOn: $onlyStartWithEliteTwo)
                                    }
                                }
                                if runMode == 4 || runMode == 30003 {
                                    LaPlumaToggleRow(title: "烧水时购物", isOn: $collectibleModeShopping)
                                }
                                if runMode == 6 {
                                    LaPlumaToggleRow(title: "月度小队自动切换", isOn: $monthlySquadAutoIterate)
                                    LaPlumaToggleRow(title: "参考月度小队通信", isOn: $monthlySquadCheckComms)
                                }
                                if runMode == 7 {
                                    LaPlumaToggleRow(title: "深入调查自动切换", isOn: $deepExplorationAutoIterate)
                                }
                                if selectedTheme == "Mizuki" {
                                    LaPlumaToggleRow(title: "骰子刷新商店（水月）", isOn: $refreshTraderWithDice)
                                }
                                if selectedTheme == "Sami" {
                                    LaPlumaToggleRow(title: "使用密文板", isOn: $useFoldartal)
                                    LaPlumaToggleRow(title: "检测坍缩范式", isOn: $checkCollapsalParadigms)
                                    if checkCollapsalParadigms {
                                        LaPlumaToggleRow(title: "坍缩范式防漏检测", isOn: $doubleCheckCollapsalParadigms)
                                    }
                                }
                                if selectedTheme == "BlackFlow" && runMode == 30003 {
                                    LaPlumaToggleRow(title: "凹第一层实托邦（难度 ≥6）", isOn: $blackflowStartUtopia)
                                }
                            } else {
                                if reclamationTheme == "Tales" && reclamationMode == 0 {
                                    LaPlumaToggleRow(title: "完成后清空商店", isOn: $clearStore)
                                } else {
                                    Text("当前剧本无额外开关项")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                        }
                    }
                }
                .scrollIndicators(.never)
                .frame(maxWidth: .infinity, maxHeight: .infinity)

                Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)

                roguelikeLaunchButton
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private var macRoguelikeRightPanel: some View {
        LaPlumaSectionCard(
            icon: "slider.horizontal.3",
            title: "策略设置",
            subtitle: "按当前主题与模式自动展示所需字段并实时记忆",
            tint: .accentColor
        ) {
            LaPlumaBadge(text: activeThemes.first(where: { $0.id == activeSelectedTheme })?.label ?? activeSelectedTheme, tint: .accentColor)
        } bodyContent: {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if mode == .roguelike {
                        // 2-3 Column Field Grid (matching Web .roguelike-field-grid)
                        LazyVGrid(columns: [
                            GridItem(.flexible(), spacing: 12),
                            GridItem(.flexible(), spacing: 12),
                            GridItem(.flexible(), spacing: 12),
                        ], spacing: 12) {
                            VStack(alignment: .leading, spacing: 5) {
                                Text("运行模式").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                Picker("运行模式", selection: $runMode) {
                                    ForEach(activeModes, id: \.0) { val, title in
                                        Text(title).tag(val)
                                    }
                                }
                                .labelsHidden()
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }

                            VStack(alignment: .leading, spacing: 5) {
                                Text("起始分队").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                Picker("起始分队", selection: $squad) {
                                    ForEach(squadChoicesForTheme, id: \.value) { opt in
                                        Text(opt.label).tag(opt.value)
                                    }
                                }
                                .labelsHidden()
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }

                            VStack(alignment: .leading, spacing: 5) {
                                Text("职业组").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                Picker("职业组", selection: $roles) {
                                    ForEach(roleChoicesForTheme, id: \.value) { opt in
                                        Text(opt.label).tag(opt.value)
                                    }
                                }
                                .labelsHidden()
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }

                            LaPlumaTextField(label: "难度（-1 自动）", placeholder: "-1", text: $difficulty, keyboard: .numbersAndPunctuation)
                            LaPlumaTextField(label: "运行次数（留空无限）", placeholder: "无限", text: $startCount, keyboard: .numberPad)
                            if investmentEnabled {
                                LaPlumaTextField(label: "投资次数上限", placeholder: "无限", text: $investmentsCount, keyboard: .numberPad)
                            }
                        }

                        LaPlumaTextField(label: "开局核心干员（逗号分隔最多 3 位，留空自动）", placeholder: "如 维什戴尔,玛恩纳", text: $coreChar)

                        // Theme / Mode Exclusive Strategy Fields (inline, never empty card!)
                        if hasVisibleThemeAdvancedOptions {
                            Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)

                            if runMode == 4 {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text("凹开局目标奖励（命中任一即停）")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 110), spacing: 8)], spacing: 8) {
                                        ForEach(collectibleRewardOptions, id: \.key) { opt in
                                            let active = collectibleModeStartList.contains(opt.key)
                                            Button(opt.label) {
                                                if active { collectibleModeStartList.remove(opt.key) }
                                                else { collectibleModeStartList.insert(opt.key) }
                                                scheduleSaveConfig()
                                            }
                                            .font(.caption.weight(.semibold))
                                            .frame(maxWidth: .infinity)
                                            .padding(.vertical, 7)
                                            .background(active ? Color.orange.opacity(0.22) : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                            .foregroundStyle(active ? .orange : .secondary)
                                            .buttonStyle(.plain)
                                        }
                                    }
                                }
                            }

                            if runMode == 4 || runMode == 30003 {
                                HStack(spacing: 12) {
                                    LaPlumaTextField(label: "烧水分队（留空同步）", placeholder: "默认同步", text: $collectibleModeSquad)
                                    LaPlumaTextField(label: "烧水职业组（留空同步）", placeholder: "默认同步", text: $collectibleModeRoles)
                                }
                            }

                            if selectedTheme == "Sami" {
                                LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                                    LaPlumaTextField(label: "第一层目标密文板（萨米）", placeholder: "如 惊讶", text: $firstFloorFoldartal)
                                    if runMode == 4 {
                                        LaPlumaTextField(label: "开局目标密文板（逗号分隔）", placeholder: "需生活至上分队", text: $startFoldartalList)
                                    }
                                    if runMode == 5 {
                                        LaPlumaTextField(label: "目标坍缩范式（逗号分隔）", placeholder: "目空一些,睁眼瞎", text: $expectedCollapsalParadigms)
                                    }
                                }
                            }

                            if selectedTheme == "Sarkaz" && runMode == 1 {
                                LaPlumaTextField(label: "固定种子（萨卡兹）", placeholder: "留空不启用", text: $startWithSeed)
                            }

                            if selectedTheme == "JieGarden" && runMode == 20001 {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text("常乐节点目标（界园）").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                    Picker("常乐目标", selection: $findPlayTimeTarget) {
                                        ForEach(jiePlayTimeTargets, id: \.0) { val, label in Text(label).tag(val) }
                                    }
                                    .pickerStyle(.segmented)
                                }
                            }

                            if selectedTheme == "BlackFlow" {
                                if runMode == 0 {
                                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                                        VStack(alignment: .leading, spacing: 5) {
                                            Text("黑流树海策略（模式 0）").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                            Picker("黑流策略", selection: $blackflowStrategy) {
                                                ForEach(blackflowStrategyOptions, id: \.0) { val, label in Text(label).tag(val) }
                                            }
                                            .labelsHidden()
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                        }
                                        if blackflowStrategy == "baby_animal" || blackflowStrategy.isEmpty {
                                            VStack(alignment: .leading, spacing: 5) {
                                                Text("培育目标（襁褓动物）").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                                Picker("培育目标", selection: $blackflowCultivationTarget) {
                                                    ForEach(blackflowCultivationOptions, id: \.0) { val, label in Text(label).tag(val) }
                                                }
                                                .labelsHidden()
                                                .frame(maxWidth: .infinity, alignment: .leading)
                                            }
                                        }
                                    }
                                }
                                if runMode == 30003 {
                                    LaPlumaTextField(label: "模式 30003 襁褓动物（逗号分隔）", placeholder: "swaddled_cat,swaddled_dog", text: $blackflowStartAnimals)
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text("模式 30003 开局奖励（命中任一即完成）")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(.secondary)
                                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 108), spacing: 8)], spacing: 8) {
                                            ForEach(blackflowRewardOptions, id: \.value) { opt in
                                                let active = (blackflowStartRewardsMask & opt.value) != 0
                                                Button(opt.label) {
                                                    blackflowStartRewardsMask ^= opt.value
                                                    scheduleSaveConfig()
                                                }
                                                .font(.caption.weight(.semibold))
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 7)
                                                .background(active ? Color.purple.opacity(0.22) : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                                .foregroundStyle(active ? .purple : .secondary)
                                                .buttonStyle(.plain)
                                            }
                                        }
                                    }
                                    if blackflowStartUtopia {
                                        LaPlumaTextField(label: "实托邦奖励优先级（逗号分隔）", placeholder: "space_lease,unnumbered_item", text: $blackflowStartRewardPriority)
                                    }
                                }
                            }
                        }
                    } else {
                        // Reclamation Strategy Fields
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                            VStack(alignment: .leading, spacing: 5) {
                                Text("运行模式").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                Picker("运行模式", selection: $reclamationMode) {
                                    ForEach(activeModes, id: \.0) { val, title in Text(title).tag(val) }
                                }
                                .labelsHidden()
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            VStack(alignment: .leading, spacing: 5) {
                                Text("点击方式").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                Picker("点击方式", selection: $incrementMode) {
                                    Text("连点").tag(0)
                                    Text("长按").tag(1)
                                }
                                .labelsHidden()
                                .pickerStyle(.segmented)
                            }
                        }

                        if reclamationTheme == "Tales" && reclamationMode == 1 {
                            HStack(spacing: 12) {
                                LaPlumaTextField(label: "制作工具名称（逗号分隔）", placeholder: "荧光棒,发电机", text: $toolsToCraft)
                                LaPlumaPillStepper(title: "制造轮数", value: $numCraftBatches, range: 1...64)
                            }
                        }
                    }
                }
            }
            .scrollIndicators(.never)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }
    #endif

    // MARK: - Roguelike Core Controls

    @ViewBuilder
    private var roguelikeCoreControls: some View {
        HStack(spacing: LaPlumaMetrics.sectionGap) {
            VStack(alignment: .leading, spacing: 5) {
                Text("起始分队")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                Picker("起始分队", selection: $squad) {
                    ForEach(squadChoicesForTheme, id: \.value) { opt in
                        Text(opt.label).tag(opt.value)
                    }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            }

            VStack(alignment: .leading, spacing: 5) {
                Text("职业组")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                Picker("职业组", selection: $roles) {
                    ForEach(roleChoicesForTheme, id: \.value) { opt in
                        Text(opt.label).tag(opt.value)
                    }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            }
        }

        LaPlumaTextField(label: "开局核心干员（逗号分隔最多 3 位，留空自动）", placeholder: "如 维什戴尔,玛恩纳", text: $coreChar)

        HStack(spacing: 10) {
            LaPlumaTextField(label: "难度 (-1自动)", placeholder: "-1", text: $difficulty, keyboard: .numbersAndPunctuation)
            LaPlumaTextField(label: "运行次数（留空无限）", placeholder: "无限", text: $startCount, keyboard: .numberPad)
        }

        Rectangle().fill(LaPlumaPalette.divider(colorScheme)).frame(height: 1)

        LaPlumaToggleRow(title: "开局干员使用助战", isOn: $useSupport)
        LaPlumaToggleRow(title: "允许非好友助战", isOn: $useNonfriendSupport)
        LaPlumaToggleRow(title: "投资源石锭", isOn: $investmentEnabled)
        if investmentEnabled {
            LaPlumaTextField(label: "投资次数上限（留空无限）", placeholder: "无限", text: $investmentsCount, keyboard: .numberPad)
        }
        LaPlumaToggleRow(title: "投资满后自动停止", isOn: $stopWhenInvestmentFull)
        LaPlumaToggleRow(title: "肉鸽等级满后自动停止", isOn: $stopAtMaxLevel)
        if runMode == 0 {
            LaPlumaToggleRow(title: "最终 Boss 前停止", isOn: $stopAtBoss)
        }
        if runMode == 1 {
            LaPlumaToggleRow(title: "投资后顺路购物", isOn: $investmentWithMoreScore)
        }
    }

    // MARK: - Roguelike Theme & Mode Specific Advanced Card

    private var roguelikeAdvancedCard: some View {
        LaPlumaSectionCard(
            icon: "sparkles",
            title: "主题与模式专属参数",
            subtitle: "按当前主题（\(roguelikeThemes.first(where: { $0.id == selectedTheme })?.label ?? selectedTheme)）与模式动态展示",
            tint: .orange
        ) {
            Button(
                showThemeAdvanced ? "收起专属参数" : "展开专属参数",
                systemImage: showThemeAdvanced ? "chevron.up" : "chevron.down"
            ) {
                withAnimation(.easeInOut(duration: 0.2)) { showThemeAdvanced.toggle() }
            }
            .labelStyle(.iconOnly)
            .font(.caption.bold())
            .foregroundStyle(.secondary)
            #if os(iOS)
            .frame(minWidth: 44, minHeight: 44)
            #else
            .padding(6)
            #endif
            .contentShape(.rect)
            .buttonStyle(.plain)
        } bodyContent: {
            if showThemeAdvanced {
                VStack(alignment: .leading, spacing: 12) {
                    // Mode 4: Collectible / Burn Opening
                    if runMode == 4 {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("凹开局目标奖励（命中任一即停）")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(.secondary)
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 94), spacing: 6)], spacing: 6) {
                                ForEach(collectibleRewardOptions, id: \.key) { opt in
                                    let active = collectibleModeStartList.contains(opt.key)
                                    Button(opt.label) {
                                        if active { collectibleModeStartList.remove(opt.key) }
                                        else { collectibleModeStartList.insert(opt.key) }
                                        scheduleSaveConfig()
                                    }
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 7)
                                    .background(active ? Color.orange.opacity(0.22) : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                    .foregroundStyle(active ? .orange : .secondary)
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                        LaPlumaToggleRow(title: "凹精二直升", isOn: $startWithEliteTwo)
                        if startWithEliteTwo {
                            LaPlumaToggleRow(title: "只凹精二直升", isOn: $onlyStartWithEliteTwo)
                        }
                    }

                    // Mode 4 or 30003: Burn water shared options
                    if runMode == 4 || runMode == 30003 {
                        LaPlumaToggleRow(title: "烧水时购物", isOn: $collectibleModeShopping)
                        HStack(spacing: 10) {
                            LaPlumaTextField(label: "烧水分队（留空同步）", placeholder: "默认同步", text: $collectibleModeSquad)
                            LaPlumaTextField(label: "烧水职业组（留空同步）", placeholder: "默认同步", text: $collectibleModeRoles)
                        }
                    }

                    // Mode 6: Monthly Squad
                    if runMode == 6 {
                        LaPlumaToggleRow(title: "月度小队自动切换", isOn: $monthlySquadAutoIterate)
                        LaPlumaToggleRow(title: "参考月度小队通信", isOn: $monthlySquadCheckComms)
                    }

                    // Mode 7: Deep Exploration
                    if runMode == 7 {
                        LaPlumaToggleRow(title: "深入调查自动切换", isOn: $deepExplorationAutoIterate)
                    }

                    // Theme: Mizuki
                    if selectedTheme == "Mizuki" {
                        LaPlumaToggleRow(title: "骰子刷新商店（水月）", isOn: $refreshTraderWithDice)
                    }

                    // Theme: Sami
                    if selectedTheme == "Sami" {
                        LaPlumaTextField(label: "第一层目标密文板（萨米）", placeholder: "如 惊讶", text: $firstFloorFoldartal)
                        if runMode == 4 {
                            LaPlumaTextField(label: "开局目标密文板（逗号分隔）", placeholder: "需生活至上分队", text: $startFoldartalList)
                        }
                        if runMode == 5 {
                            LaPlumaTextField(label: "目标坍缩范式（逗号分隔）", placeholder: "目空一些,睁眼瞎", text: $expectedCollapsalParadigms)
                        }
                        LaPlumaToggleRow(title: "使用密文板", isOn: $useFoldartal)
                        LaPlumaToggleRow(title: "检测坍缩范式", isOn: $checkCollapsalParadigms)
                        if checkCollapsalParadigms {
                            LaPlumaToggleRow(title: "坍缩范式防漏检测", isOn: $doubleCheckCollapsalParadigms)
                        }
                    }

                    // Theme: Sarkaz
                    if selectedTheme == "Sarkaz" && runMode == 1 {
                        LaPlumaTextField(label: "固定种子（萨卡兹）", placeholder: "留空不启用", text: $startWithSeed)
                    }

                    // Theme: JieGarden
                    if selectedTheme == "JieGarden" && runMode == 20001 {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("常乐节点目标（界园）")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(.secondary)
                            Picker("常乐目标", selection: $findPlayTimeTarget) {
                                ForEach(jiePlayTimeTargets, id: \.0) { val, label in
                                    Text(label).tag(val)
                                }
                            }
                            .pickerStyle(.segmented)
                        }
                    }

                    // Theme: BlackFlow
                    if selectedTheme == "BlackFlow" {
                        if runMode == 0 {
                            VStack(alignment: .leading, spacing: 5) {
                                Text("黑流树海策略（模式 0）")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                Picker("黑流策略", selection: $blackflowStrategy) {
                                    ForEach(blackflowStrategyOptions, id: \.0) { val, label in
                                        Text(label).tag(val)
                                    }
                                }
                                .pickerStyle(.menu)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                            }

                            if blackflowStrategy == "baby_animal" || blackflowStrategy.isEmpty {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text("培育目标（襁褓动物）")
                                        .font(.system(size: 11.5, weight: .semibold))
                                        .foregroundStyle(.secondary)
                                    Picker("培育目标", selection: $blackflowCultivationTarget) {
                                        ForEach(blackflowCultivationOptions, id: \.0) { val, label in
                                            Text(label).tag(val)
                                        }
                                    }
                                    .pickerStyle(.menu)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 7)
                                    .background(LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                                }
                            }
                        }

                        if runMode == 30003 {
                            LaPlumaTextField(label: "模式 30003 襁褓动物（逗号分隔）", placeholder: "swaddled_cat,swaddled_dog", text: $blackflowStartAnimals)

                            VStack(alignment: .leading, spacing: 6) {
                                Text("模式 30003 开局奖励（命中任一即完成）")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: 88), spacing: 6)], spacing: 6) {
                                    ForEach(blackflowRewardOptions, id: \.value) { opt in
                                        let active = (blackflowStartRewardsMask & opt.value) != 0
                                        Button(opt.label) {
                                            blackflowStartRewardsMask ^= opt.value
                                            scheduleSaveConfig()
                                        }
                                        .font(.system(size: 11, weight: .semibold))
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 7)
                                        .background(active ? Color.purple.opacity(0.22) : LaPlumaPalette.cardMutedFill(colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                        .foregroundStyle(active ? .purple : .secondary)
                                        .buttonStyle(.plain)
                                    }
                                }
                            }

                            LaPlumaToggleRow(title: "凹第一层实托邦（难度需 ≥6）", isOn: $blackflowStartUtopia)
                            if blackflowStartUtopia {
                                LaPlumaTextField(label: "实托邦奖励优先级（逗号分隔）", placeholder: "space_lease,unnumbered_item", text: $blackflowStartRewardPriority)
                            }
                        }
                    }

                    if !hasVisibleThemeAdvancedOptions {
                        Text("当前主题与模式无需额外专属参数")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    private var hasVisibleThemeAdvancedOptions: Bool {
        if [4, 6, 7, 30003].contains(runMode) { return true }
        if selectedTheme == "Mizuki" || selectedTheme == "Sami" { return true }
        if selectedTheme == "Sarkaz" && runMode == 1 { return true }
        if selectedTheme == "JieGarden" && runMode == 20001 { return true }
        if selectedTheme == "BlackFlow" && (runMode == 0 || runMode == 30003) { return true }
        return false
    }

    // MARK: - Reclamation Controls

    @ViewBuilder
    private var reclamationControls: some View {
        if reclamationTheme == "Tales" && reclamationMode == 1 {
            LaPlumaTextField(label: "制作工具名称（逗号分隔）", placeholder: "荧光棒,发电机", text: $toolsToCraft)
            LaPlumaPillStepper(title: "制造轮数", value: $numCraftBatches, range: 1...64)
        }
        Picker("点击方式", selection: $incrementMode) {
            Text("连点").tag(0)
            Text("长按").tag(1)
        }
        .pickerStyle(.segmented)
        if reclamationTheme == "Tales" && reclamationMode == 0 {
            LaPlumaToggleRow(title: "完成后清空商店", isOn: $clearStore)
        }
    }

    // MARK: - Live Progress Card

    private func liveProgressCard(_ prog: RoguelikeProgressInfo) -> some View {
        LaPlumaSectionCard(
            icon: PrtsGlyph.protocol.assetName,
            title: prog.theme ?? selectedTheme,
            subtitle: prog.lastEvent,
            tint: .green
        ) {
            LaPlumaBadge(text: "运行中", dotColor: .green, tint: .green)
        } bodyContent: {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                metricBox(label: "当前层/步", value: "\(prog.floor ?? 0) 层 · \(prog.step ?? 0) 步")
                metricBox(label: "本次投资", value: "\(prog.investmentCount ?? 0)\(prog.investmentTotal.map { " / \($0)" } ?? "")")
                metricBox(label: "已完成局数", value: "\(prog.runsCompleted ?? 0)")
                metricBox(label: "完成节点", value: "\(prog.completedNodes ?? 0)")
            }
        }
    }

    private func metricBox(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.headline).monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(LaPlumaPalette.cardMutedFill(colorScheme), in: .rect(cornerRadius: 12))
    }

    // MARK: - Persistence & Launch

    private func loadSavedConfig() async {
        defer { configLoaded = true }
        guard let cfg = try? await appState.client.loadRoguelikeConfig() else { return }
        if let savedTheme = cfg.taskInputs?["roguelike"], !savedTheme.isEmpty { selectedTheme = savedTheme }
        if let savedRecTheme = cfg.taskInputs?["reclamation"], !savedRecTheme.isEmpty { reclamationTheme = savedRecTheme }
        if let adv = cfg.advancedParams?["roguelike"] {
            if let m = adv["mode"]?.intValue { runMode = m }
            if let sq = adv["squad"]?.stringValue { squad = sq }
            if let r = adv["roles"]?.stringValue, !r.isEmpty { roles = r }
            if let c = adv["coreChar"]?.stringValue { coreChar = c }
            if let d = adv["difficulty"]?.stringValue { difficulty = d }
            if let sc = adv["startCount"]?.stringValue { startCount = sc }
            if let us = adv["useSupport"]?.boolValue { useSupport = us }
            if let nf = adv["useNonfriendSupport"]?.boolValue { useNonfriendSupport = nf }
            if let sb = adv["stopAtBoss"]?.boolValue { stopAtBoss = sb }
            if let sMax = adv["stopAtMaxLevel"]?.boolValue { stopAtMaxLevel = sMax }
            if let inv = adv["investmentEnabled"]?.boolValue { investmentEnabled = inv }
            if let invCnt = adv["investmentsCount"]?.stringValue { investmentsCount = invCnt }
            if let sFull = adv["stopWhenInvestmentFull"]?.boolValue { stopWhenInvestmentFull = sFull }
            if let ims = adv["investmentWithMoreScore"]?.boolValue { investmentWithMoreScore = ims }
            if let col = adv["collectibleModeStartList"]?.enabledFlagKeys { collectibleModeStartList = col }
            if let e2 = adv["startWithEliteTwo"]?.boolValue { startWithEliteTwo = e2 }
            if let oe2 = adv["onlyStartWithEliteTwo"]?.boolValue { onlyStartWithEliteTwo = oe2 }
            if let cs = adv["collectibleModeShopping"]?.boolValue { collectibleModeShopping = cs }
            if let csq = adv["collectibleModeSquad"]?.stringValue { collectibleModeSquad = csq }
            if let cr = adv["collectibleModeRoles"]?.stringValue { collectibleModeRoles = cr }
            if let ma = adv["monthlySquadAutoIterate"]?.boolValue { monthlySquadAutoIterate = ma }
            if let mc = adv["monthlySquadCheckComms"]?.boolValue { monthlySquadCheckComms = mc }
            if let de = adv["deepExplorationAutoIterate"]?.boolValue { deepExplorationAutoIterate = de }
            if let rd = adv["refreshTraderWithDice"]?.boolValue { refreshTraderWithDice = rd }
            if let ff = adv["firstFloorFoldartal"]?.stringValue { firstFloorFoldartal = ff }
            if let sf = adv["startFoldartalList"]?.commaJoinedString { startFoldartalList = sf }
            if let cp = adv["expectedCollapsalParadigms"]?.commaJoinedString { expectedCollapsalParadigms = cp }
            if let uf = adv["useFoldartal"]?.boolValue { useFoldartal = uf }
            if let cc = adv["checkCollapsalParadigms"]?.boolValue { checkCollapsalParadigms = cc }
            if let dc = adv["doubleCheckCollapsalParadigms"]?.boolValue { doubleCheckCollapsalParadigms = dc }
            if let seed = adv["startWithSeed"]?.stringValue { startWithSeed = seed }
            if let fp = adv["findPlayTimeTarget"]?.intValue, (1...3).contains(fp) { findPlayTimeTarget = fp }
            if let bs = adv["blackflowStrategy"]?.stringValue { blackflowStrategy = bs }
            if let bc = adv["blackflowCultivationTarget"]?.stringValue, !bc.isEmpty { blackflowCultivationTarget = bc }
            if let ba = adv["blackflowStartAnimals"]?.commaJoinedString { blackflowStartAnimals = ba }
            if let br = adv["blackflowStartRewards"]?.intValue { blackflowStartRewardsMask = br }
            if let bu = adv["blackflowStartUtopia"]?.boolValue { blackflowStartUtopia = bu }
            if let bp = adv["blackflowStartRewardPriority"]?.commaJoinedString { blackflowStartRewardPriority = bp }
        }
        if let recAdv = cfg.advancedParams?["reclamation"] {
            if let m = recAdv["mode"]?.intValue { reclamationMode = m }
            if let t = recAdv["toolsToCraft"]?.stringValue, !t.isEmpty { toolsToCraft = t }
            if let cs = recAdv["clearStore"]?.boolValue { clearStore = cs }
            if let inc = recAdv["incrementMode"]?.intValue { incrementMode = inc }
            if let batches = recAdv["numCraftBatches"]?.intValue, batches > 0 { numCraftBatches = batches }
        }
        if !roguelikeModesForTheme.contains(where: { $0.0 == runMode }) {
            runMode = 0
        }
        let validRec = reclamationTheme == "RelaunchAnchor" ? relaunchReclamationModes : talesReclamationModes
        if !validRec.contains(where: { $0.0 == reclamationMode }) {
            reclamationMode = validRec.first?.0 ?? 0
        }
    }

    private func buildSavedConfigPayload() -> RoguelikeUserConfigPayload {
        RoguelikeUserConfigPayload(
            taskInputs: [
                "roguelike": selectedTheme,
                "reclamation": reclamationTheme,
            ],
            advancedParams: [
                "roguelike": [
                    "mode": .number(Double(runMode)),
                    "squad": .string(squad),
                    "roles": .string(roles),
                    "coreChar": .string(coreChar),
                    "difficulty": .string(difficulty),
                    "startCount": .string(startCount),
                    "useSupport": .bool(useSupport),
                    "useNonfriendSupport": .bool(useNonfriendSupport),
                    "stopAtBoss": .bool(stopAtBoss),
                    "stopAtMaxLevel": .bool(stopAtMaxLevel),
                    "investmentEnabled": .bool(investmentEnabled),
                    "investmentsCount": .string(investmentsCount),
                    "stopWhenInvestmentFull": .bool(stopWhenInvestmentFull),
                    "investmentWithMoreScore": .bool(investmentWithMoreScore),
                    "collectibleModeStartList": .object(Dictionary(uniqueKeysWithValues: collectibleRewardOptions.map { ($0.key, .bool(collectibleModeStartList.contains($0.key))) })),
                    "startWithEliteTwo": .bool(startWithEliteTwo),
                    "onlyStartWithEliteTwo": .bool(onlyStartWithEliteTwo),
                    "collectibleModeShopping": .bool(collectibleModeShopping),
                    "collectibleModeSquad": .string(collectibleModeSquad),
                    "collectibleModeRoles": .string(collectibleModeRoles),
                    "monthlySquadAutoIterate": .bool(monthlySquadAutoIterate),
                    "monthlySquadCheckComms": .bool(monthlySquadCheckComms),
                    "deepExplorationAutoIterate": .bool(deepExplorationAutoIterate),
                    "refreshTraderWithDice": .bool(refreshTraderWithDice),
                    "firstFloorFoldartal": .string(firstFloorFoldartal),
                    "startFoldartalList": .string(startFoldartalList),
                    "expectedCollapsalParadigms": .string(expectedCollapsalParadigms),
                    "useFoldartal": .bool(useFoldartal),
                    "checkCollapsalParadigms": .bool(checkCollapsalParadigms),
                    "doubleCheckCollapsalParadigms": .bool(doubleCheckCollapsalParadigms),
                    "startWithSeed": .string(startWithSeed),
                    "findPlayTimeTarget": .number(Double(findPlayTimeTarget)),
                    "blackflowStrategy": .string(blackflowStrategy),
                    "blackflowCultivationTarget": .string(blackflowCultivationTarget),
                    "blackflowStartAnimals": .string(blackflowStartAnimals),
                    "blackflowStartRewards": .number(Double(blackflowStartRewardsMask)),
                    "blackflowStartUtopia": .bool(blackflowStartUtopia),
                    "blackflowStartRewardPriority": .string(blackflowStartRewardPriority),
                ],
                "reclamation": [
                    "mode": .number(Double(reclamationMode)),
                    "toolsToCraft": .string(toolsToCraft),
                    "clearStore": .bool(clearStore),
                    "incrementMode": .number(Double(incrementMode)),
                    "numCraftBatches": .number(Double(numCraftBatches)),
                ],
            ]
        )
    }

    private func scheduleSaveConfig() {
        guard configLoaded else { return }
        let payload = buildSavedConfigPayload()
        saveTask?.cancel()
        saveTask = Task {
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            guard !Task.isCancelled else { return }
            do {
                try await appState.client.saveRoguelikeConfig(payload)
            } catch is CancellationError {
                return
            } catch {
                appState.showToast("配置保存失败：\(error.localizedDescription)", isError: true)
            }
        }
    }

    private func splitComma(_ raw: String) -> [String] {
        raw.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    private func startRoguelike() async {
        isLaunching = true
        defer { isLaunching = false }

        try? await appState.client.saveRoguelikeConfig(buildSavedConfigPayload())

        var params: [String: JSONValue] = [
            "theme": .string(activeSelectedTheme),
            "mode": .number(Double(activeRunMode)),
        ]
        if mode == .roguelike {
            params["roles"] = .string(roles.isEmpty ? "稳扎稳打" : roles)
            if !squad.isEmpty { params["squad"] = .string(squad) }
            let coreList = splitComma(coreChar)
            if coreList.count > 1 {
                params["core_char_list"] = .array(coreList.prefix(3).map { name in
                    .object(["name": .string(name), "use_support": .bool(useSupport)])
                })
            } else if let single = coreList.first {
                params["core_char"] = .string(single)
                params["use_support"] = .bool(useSupport)
            }
            if let diffNum = Int(difficulty) { params["difficulty"] = .number(Double(diffNum)) }
            if let cnt = Int(startCount), cnt > 0 { params["starts_count"] = .number(Double(cnt)) }
            if let invCnt = Int(investmentsCount), invCnt > 0 { params["investments_count"] = .number(Double(invCnt)) }
            params["investment_enabled"] = .bool(investmentEnabled)
            params["stop_when_investment_full"] = .bool(stopWhenInvestmentFull)
            params["stop_at_max_level"] = .bool(stopAtMaxLevel)
            params["use_nonfriend_support"] = .bool(useNonfriendSupport)
            if runMode == 0 { params["stop_at_final_boss"] = .bool(stopAtBoss) }
            if runMode == 1 { params["investment_with_more_score"] = .bool(investmentWithMoreScore) }

            if runMode == 4 {
                if !collectibleModeStartList.isEmpty {
                    var startMap: [String: JSONValue] = [:]
                    for key in collectibleModeStartList { startMap[key] = .bool(true) }
                    params["collectible_mode_start_list"] = .object(startMap)
                }
                params["start_with_elite_two"] = .bool(startWithEliteTwo)
                if startWithEliteTwo {
                    params["only_start_with_elite_two"] = .bool(onlyStartWithEliteTwo)
                }
            }
            if runMode == 4 || runMode == 30003 {
                params["collectible_mode_shopping"] = .bool(collectibleModeShopping)
                if !collectibleModeSquad.isEmpty { params["collectible_mode_squad"] = .string(collectibleModeSquad) }
                if !collectibleModeRoles.isEmpty { params["collectible_mode_roles"] = .string(collectibleModeRoles) }
            }
            if runMode == 6 {
                params["monthly_squad_auto_iterate"] = .bool(monthlySquadAutoIterate)
                params["monthly_squad_check_comms"] = .bool(monthlySquadCheckComms)
            }
            if runMode == 7 {
                params["deep_exploration_auto_iterate"] = .bool(deepExplorationAutoIterate)
            }
            if selectedTheme == "Mizuki" {
                params["refresh_trader_with_dice"] = .bool(refreshTraderWithDice)
            }
            if selectedTheme == "Sami" {
                if !firstFloorFoldartal.isEmpty { params["first_floor_foldartal"] = .string(firstFloorFoldartal) }
                let sfList = splitComma(startFoldartalList)
                if runMode == 4 && !sfList.isEmpty { params["start_foldartal_list"] = .array(sfList.map { .string($0) }) }
                let cpList = splitComma(expectedCollapsalParadigms)
                if runMode == 5 && !cpList.isEmpty { params["expected_collapsal_paradigms"] = .array(cpList.map { .string($0) }) }
                params["use_foldartal"] = .bool(useFoldartal)
                params["check_collapsal_paradigms"] = .bool(checkCollapsalParadigms)
                if checkCollapsalParadigms {
                    params["double_check_collapsal_paradigms"] = .bool(doubleCheckCollapsalParadigms)
                }
            }
            if selectedTheme == "Sarkaz" && runMode == 1 && !startWithSeed.isEmpty {
                params["start_with_seed"] = .string(startWithSeed)
            }
            if selectedTheme == "JieGarden" && runMode == 20001 {
                params["find_playTime_target"] = .number(Double(findPlayTimeTarget))
            }
            if selectedTheme == "BlackFlow" {
                if runMode == 0 {
                    if !blackflowStrategy.isEmpty { params["blackflow_strategy"] = .string(blackflowStrategy) }
                    if blackflowStrategy == "baby_animal" || blackflowStrategy.isEmpty {
                        params["blackflow_cultivation_target"] = .string(blackflowCultivationTarget)
                    }
                }
                if runMode == 30003 {
                    let animals = splitComma(blackflowStartAnimals)
                    if !animals.isEmpty { params["blackflow_start_animals"] = .array(animals.map { .string($0) }) }
                    if blackflowStartRewardsMask > 0 { params["blackflow_start_rewards"] = .number(Double(blackflowStartRewardsMask)) }
                    params["blackflow_start_utopia"] = .bool(blackflowStartUtopia)
                    let prio = splitComma(blackflowStartRewardPriority)
                    if blackflowStartUtopia && !prio.isEmpty {
                        params["blackflow_start_reward_priority"] = .array(prio.map { .string($0) })
                    }
                }
            }
        } else {
            params["increment_mode"] = .number(Double(incrementMode))
            if reclamationTheme == "Tales" && reclamationMode == 0 {
                params["clear_store"] = .bool(clearStore)
            }
            if reclamationTheme == "Tales" && reclamationMode == 1 {
                let tools = splitComma(toolsToCraft)
                if !tools.isEmpty { params["tools_to_craft"] = .array(tools.map { .string($0) }) }
                params["num_craft_batches"] = .number(Double(numCraftBatches))
            }
        }

        let cmd = mode == .roguelike ? "roguelike" : "reclamation"
        let typeName = mode == .roguelike ? "Roguelike" : "Reclamation"
        do {
            try await appState.client.runRoguelikeTask(command: cmd, name: mode.rawValue, type: typeName, params: params)
            appState.showToast("已启动\(mode.rawValue)（\(activeSelectedTheme)）")
            if let status = try? await appState.client.fetchTaskStatus() {
                taskStatus = status
            }
            await appState.refreshDashboard()
        } catch {
            appState.showToast("启动失败：\(error.localizedDescription)", isError: true)
        }
    }
}
