#if os(macOS)
import Foundation

enum MacConnectionMode: String, CaseIterable, Identifiable, Sendable {
    case local
    case remote

    var id: String { rawValue }

    var label: String {
        switch self {
        case .local: "本机内嵌服务"
        case .remote: "远程服务器"
        }
    }
}
#endif
