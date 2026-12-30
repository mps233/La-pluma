import LaPlumaCore
import SwiftUI

struct CombatSettingsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var config: CombatUserConfig
    var onChanged: () -> Void
    @State private var showAdvanced = false

    private var unifiedSupportBinding: Binding<CombatSupportUsage> {
        Binding(
            get: { config.advancedParams.copilot.supportUsageEnum },
            set: { newMode in
                config.advancedParams.copilot.supportUsageEnum = newMode
                config.advancedParams.copilot.allowOneMissingOperator = (newMode != .none)
            }
        )
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("作战模式", selection: $config.advancedParams.copilot.raidMode) {
                        ForEach(CombatRaidMode.allCases) { r in
                            Text(r.fullLabel).tag(r)
                        }
                    }

                    Picker("助战策略", selection: unifiedSupportBinding) {
                        ForEach(CombatSupportUsage.allCases) { u in
                            Text(u.label).tag(u)
                        }
                    }

                    if config.advancedParams.copilot.supportUsageEnum != .none {
                        LabeledContent("指定助战干员") {
                            TextField("留空自动匹配缺失干员", text: $config.advancedParams.copilot.supportName)
                                .multilineTextAlignment(.trailing)
                                .autocorrectionDisabled()
                        }
                    }

                    Toggle("忽略等级/技能要求", isOn: $config.advancedParams.copilot.ignoreRequirements)
                    Toggle("理智不足时使用理智药", isOn: $config.advancedParams.copilot.useSanityPotion)
                    Toggle("按信赖值填充空位", isOn: $config.advancedParams.copilot.addTrust)
                } header: {
                    Text("常用设置")
                } footer: {
                    Text("开启助战策略后，作业集预检与 MAA 编队将同步允许缺 1 名干员时自动借助战补位；忽略练度时仍会校验精英化阶段。")
                }

                Section {
                    DisclosureGroup("高级选项", isExpanded: $showAdvanced) {
                        Stepper(value: $config.advancedParams.copilot.loopTimesInt, in: 1...30) {
                            LabeledContent("单关循环次数", value: "\(config.advancedParams.copilot.loopTimesInt) 次")
                                .monospacedDigit()
                        }

                        Picker("作业集执行方式", selection: $config.setExecutionMode) {
                            ForEach(CopilotSetExecutionMode.allCases) { m in
                                Text(m.label).tag(m)
                            }
                        }

                        Picker("编队策略", selection: $config.copilotFormationMode) {
                            ForEach(CombatFormationMode.allCases) { m in
                                Text(m.label).tag(m)
                            }
                        }

                        Picker("编队槽位", selection: $config.advancedParams.copilot.formationIndex) {
                            Text("当前编队").tag("")
                            ForEach(["1", "2", "3", "4"], id: \.self) { idx in
                                Text("编队 \(idx)").tag(idx)
                            }
                        }

                        LabeledContent("追加干员") {
                            TextField("干员名:技能，逗号分隔", text: $config.advancedParams.copilot.userAdditional)
                                .multilineTextAlignment(.trailing)
                                .autocorrectionDisabled()
                        }
                    }
                } footer: {
                    Text("设置会自动同步到服务器。")
                }
            }
            .tint(Color.accentColor)
            .scrollIndicators(.never)
            .scrollEdgeEffectStyle(.soft, for: .all)
            .navigationTitle("执行设置")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") {
                        dismiss()
                    }
                }
            }
            .onChange(of: config) { _, _ in
                onChanged()
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}
