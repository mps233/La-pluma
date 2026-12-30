import SwiftUI

struct AccountConnectionSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section("连接信息") {
                    LabeledContent("服务器", value: appState.serverURLString)
                    LabeledContent("状态", value: appState.serviceOnline ? "在线" : "离线")
                    if let user = appState.currentUser {
                        LabeledContent("账号", value: "\(user.displayName) (@\(user.username))")
                    }
                }

                Section("外观") {
                    Picker("主题模式", selection: Bindable(appState).themePreference) {
                        ForEach(AppThemePreference.allCases) { pref in
                            Label(pref.label, systemImage: pref.iconName).tag(pref)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                Section {
                    Button(role: .destructive) {
                        Task {
                            await appState.logout()
                            dismiss()
                        }
                    } label: {
                        HStack {
                            Spacer()
                            Text("退出登录并切换服务器")
                            Spacer()
                        }
                    }
                }
            }
            .navigationTitle("连接与账号")
            .laPlumaInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .laPlumaSheetDismiss) {
                    Button("完成") { dismiss() }
                }
            }
        }
    }
}
