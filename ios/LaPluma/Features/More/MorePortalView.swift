import LaPlumaCore
import SwiftUI

struct MorePortalView: View {
    @Environment(AppState.self) private var appState
    @State private var navPath = NavigationPath()

    var body: some View {
        NavigationStack(path: $navPath) {
            ScrollView {
                VStack(spacing: 14) {
                    LazyVGrid(
                        columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)],
                        spacing: 12
                    ) {
                        bentoTile(
                            dest: .roguelike,
                            title: "集成战略",
                            subtitle: "肉鸽与生息演算",
                            icon: PrtsGlyph.roguelike.assetName,
                            tint: .purple
                        )
                        bentoTile(
                            dest: .training,
                            title: "干员养成",
                            subtitle: "精二规划与自动专精",
                            icon: PrtsGlyph.training.assetName,
                            tint: .accentColor
                        )
                        bentoTile(
                            dest: .statistics,
                            title: "数据统计",
                            subtitle: "理智趋势与掉落汇总",
                            icon: PrtsGlyph.statistics.assetName,
                            tint: .blue
                        )
                        bentoTile(
                            dest: .logs,
                            title: "运行日志",
                            subtitle: "实时流与历史档案",
                            icon: PrtsGlyph.logs.assetName,
                            tint: .green
                        )
                        bentoTile(
                            dest: .tools,
                            title: "小工具",
                            subtitle: "识别与扩展脚本",
                            icon: PrtsGlyph.tools.assetName,
                            tint: .orange
                        )
                        bentoTile(
                            dest: .security,
                            title: "账号安全",
                            subtitle: "设备会话与 PAT",
                            icon: PrtsGlyph.shieldCheck.assetName,
                            tint: .red
                        )
                    }

                    LaPlumaSectionCard(
                        icon: "paintbrush.fill",
                        title: "外观与连接",
                        subtitle: appState.serverURLString,
                        tint: .accentColor
                    ) {
                        LaPlumaBadge(
                            text: "v\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0") (\(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"))",
                            tint: .accentColor
                        )
                    } bodyContent: {
                        VStack(spacing: 12) {
                            Picker("外观模式", selection: Bindable(appState).themePreference) {
                                ForEach(AppThemePreference.allCases) { pref in
                                    Text(pref.label).tag(pref)
                                }
                            }
                            .pickerStyle(.segmented)

                            Button {
                                Task { await appState.logout() }
                            } label: {
                                Label("退出登录并切换服务器", systemImage: "rectangle.portrait.and.arrow.right")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 30)
                            }
                            .buttonStyle(.glass)
                            .tint(.red)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .scrollEdgeEffectStyle(.soft, for: .all)
            .background { LaPlumaBackdrop() }
            .navigationTitle("更多")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: MoreDestination.self) { dest in
                switch dest {
                case .training: TrainingView()
                case .logs: LogsView()
                case .statistics: StatisticsView()
                case .roguelike: RoguelikeView()
                case .tools: CustomToolsView()
                case .security: AccountSecurityView()
                }
            }
            .onAppear { consumePendingDestination() }
            .onChange(of: appState.pendingMoreDestination) { _, _ in
                consumePendingDestination()
            }
        }
    }

    private func consumePendingDestination() {
        if let pending = appState.pendingMoreDestination {
            appState.pendingMoreDestination = nil
            navPath.append(pending)
        }
    }

    private func bentoTile(
        dest: MoreDestination,
        title: String,
        subtitle: String,
        icon: String,
        tint: Color
    ) -> some View {
        NavigationLink(value: dest) {
            LaPlumaCard(cornerRadius: 18, padding: 14) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        LaPlumaGlyphView(icon, size: icon.hasPrefix("prts-") ? 19 : 16, weight: .semibold)
                            .foregroundStyle(tint)
                            .frame(width: 34, height: 34)
                            .background(tint.opacity(0.16), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.tertiary)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title)
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(.primary)
                        Text(subtitle)
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
            }
        }
        .buttonStyle(.plain)
    }
}
