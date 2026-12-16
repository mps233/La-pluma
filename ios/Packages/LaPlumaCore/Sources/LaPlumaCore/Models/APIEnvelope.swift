import Foundation

public struct APIErrorInfo: Codable, Sendable, Equatable {
    public let code: String?
    public let message: String?
    public let retryable: Bool?

    public init(code: String? = nil, message: String? = nil, retryable: Bool? = nil) {
        self.code = code
        self.message = message
        self.retryable = retryable
    }
}

public struct APIEnvelope<T: Decodable & Sendable>: Decodable, Sendable {
    public let success: Bool
    public let data: T?
    public let message: String?
    public let error: String?
    public let errorInfo: APIErrorInfo?

    public var resolvedErrorMessage: String {
        if let msg = message, !msg.isEmpty { return msg }
        if let msg = errorInfo?.message, !msg.isEmpty { return msg }
        if let err = error, !err.isEmpty { return err }
        return "请求失败"
    }
}

public struct EmptyPayload: Codable, Sendable, Equatable {
    public init() {}
}

public enum LaPlumaError: LocalizedError, Sendable, Equatable {
    case invalidServerURL(String)
    case unauthorized(String)
    case serverError(statusCode: Int, message: String)
    case networkError(String)
    case decodingError(String)
    case missingTaskFlow

    public var errorDescription: String? {
        switch self {
        case .invalidServerURL(let raw):
            return "无效的服务器地址：\(raw)"
        case .unauthorized(let msg):
            return msg.isEmpty ? "请先登录 La Pluma" : msg
        case .serverError(_, let msg):
            return msg
        case .networkError(let msg):
            return msg
        case .decodingError(let msg):
            return "数据解析失败：\(msg)"
        case .missingTaskFlow:
            return "还没有配置今日流程，请先到自动化页保存任务流"
        }
    }
}

/// Lightweight JSON value wrapper for forwarding opaque user configs (such as `taskFlow`).
public enum JSONValue: Codable, Sendable, Equatable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case array([JSONValue])
    case object([String: JSONValue])
    case null

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let boolVal = try? container.decode(Bool.self) {
            self = .bool(boolVal)
        } else if let numVal = try? container.decode(Double.self) {
            self = .number(numVal)
        } else if let strVal = try? container.decode(String.self) {
            self = .string(strVal)
        } else if let arrVal = try? container.decode([JSONValue].self) {
            self = .array(arrVal)
        } else if let objVal = try? container.decode([String: JSONValue].self) {
            self = .object(objVal)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let s): try container.encode(s)
        case .number(let n): try container.encode(n)
        case .bool(let b): try container.encode(b)
        case .array(let a): try container.encode(a)
        case .object(let o): try container.encode(o)
        case .null: try container.encodeNil()
        }
    }
}
