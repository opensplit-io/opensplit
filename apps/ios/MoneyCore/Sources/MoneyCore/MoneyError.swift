/// Stable error codes, the same strings as packages/core/src/errors.ts. The
/// shared test vectors refer to them by name.
public enum ErrorCode: String, Sendable, Codable {
    case badAmount = "bad_amount"
    case tooManyDecimals = "too_many_decimals"
    case unknownCurrency = "unknown_currency"
    case unsafeInteger = "unsafe_integer"
    case negativeAmount = "negative_amount"
    case noParticipants = "no_participants"
    case duplicateUser = "duplicate_user"
    case sumMismatch = "sum_mismatch"
    case percentTotal = "percent_total"
    case zeroWeights = "zero_weights"
    case adjustmentExceedsTotal = "adjustment_exceeds_total"
    case negativeShare = "negative_share"
    case unassignedItem = "unassigned_item"
    case paidMismatch = "paid_mismatch"
    case unbalanced = "unbalanced"
    case badDate = "bad_date"
}

public struct MoneyError: Error, Equatable, Sendable, CustomStringConvertible {
    public let code: ErrorCode
    public let detail: String?

    public init(_ code: ErrorCode, _ detail: String? = nil) {
        self.code = code
        self.detail = detail
    }

    public var description: String {
        detail.map { "\(code.rawValue): \($0)" } ?? code.rawValue
    }
}
