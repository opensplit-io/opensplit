import Foundation

/// An amount in the currency's minor unit (cents for USD, yen for JPY, fils
/// for KWD). Kept within JavaScript's safe integer range, so the web and the
/// apps can exchange every value exactly.
public typealias Minor = Int64

/// Number.MAX_SAFE_INTEGER.
public let maxSafeMinor: Minor = 9_007_199_254_740_991

func assertMinor(_ value: Minor, _ what: String = "amount") throws {
    if value > maxSafeMinor || value < -maxSafeMinor {
        throw MoneyError(.badAmount, "\(what) must be a safe integer, got \(value)")
    }
}

func toSafe(_ value: Int128) throws -> Minor {
    let max = Int128(maxSafeMinor)
    if value > max || value < -max { throw MoneyError(.unsafeInteger, String(value)) }
    return Minor(value)
}

func multiply(_ a: Int128, _ b: Int128) throws -> Int128 {
    let (product, overflow) = a.multipliedReportingOverflow(by: b)
    if overflow { throw MoneyError(.unsafeInteger, "\(a) * \(b)") }
    return product
}

/// JavaScript's String.prototype.trim() for the inputs we see.
func jsTrim(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

private func isDigits(_ text: Substring) -> Bool {
    !text.isEmpty && text.utf8.allSatisfy { $0 >= 48 && $0 <= 57 }
}

/// "12.34" -> ("12", "34"); "12" -> ("12", ""); "5.", ".5", "1,0" -> nil.
private func decimalParts(_ text: Substring) -> (whole: Substring, fraction: Substring)? {
    if let dot = text.firstIndex(of: ".") {
        let whole = text[..<dot]
        let fraction = text[text.index(after: dot)...]
        guard isDigits(whole), isDigits(fraction) else { return nil }
        return (whole, fraction)
    }
    guard isDigits(text) else { return nil }
    return (text, "")
}

/// Parse a plain decimal string ("12.34", "-3.5", "1000") into minor units.
/// No thousands separators and no symbols. More decimals than the currency
/// allows is an error, never a silent round.
public func parseAmount(_ text: String, _ currency: String) throws -> Minor {
    let exponent = try currencyExponent(currency)
    var body = Substring(jsTrim(text))
    var negative = false
    if body.first == "-" {
        negative = true
        body = body.dropFirst()
    }
    guard let (whole, fraction) = decimalParts(body) else { throw MoneyError(.badAmount, text) }
    if fraction.count > exponent {
        throw MoneyError(.tooManyDecimals, "\(text) has more than \(exponent) decimals for \(currency)")
    }
    let digits = String(whole) + String(fraction) + String(repeating: "0", count: exponent - fraction.count)
    guard let value = Int128(digits) else { throw MoneyError(.unsafeInteger, text) }
    return try toSafe(negative ? -value : value)
}

/// Format minor units as a plain decimal string ("12.34", "-0.05", "1234" for JPY).
public func formatAmount(_ minor: Minor, _ currency: String) throws -> String {
    try assertMinor(minor)
    let exponent = try currencyExponent(currency)
    let negative = minor < 0
    let digits = String(minor.magnitude)
    if exponent == 0 { return (negative ? "-" : "") + digits }
    let padded = String(repeating: "0", count: max(0, exponent + 1 - digits.count)) + digits
    let split = padded.index(padded.endIndex, offsetBy: -exponent)
    return "\(negative ? "-" : "")\(padded[..<split]).\(padded[split...])"
}

/// Decimals used for percentages and share weights ("33.3333" -> 333333).
public let decimalScale = 4
let scaleFactor: Int128 = 10_000
/// 100% at decimalScale.
public let hundredPercent: Int128 = 100 * 10_000

/// Parse a non-negative decimal ("1.5", "33.3333") into an integer at decimalScale.
public func parseDecimal(_ text: String) throws -> Int128 {
    let trimmed = jsTrim(text)
    if trimmed.hasPrefix("-") { throw MoneyError(.negativeAmount, text) }
    guard let (whole, fraction) = decimalParts(Substring(trimmed)) else { throw MoneyError(.badAmount, text) }
    if fraction.count > decimalScale {
        throw MoneyError(.tooManyDecimals, "\(text) has more than \(decimalScale) decimals")
    }
    let digits = String(whole) + String(fraction) + String(repeating: "0", count: decimalScale - fraction.count)
    guard let value = Int128(digits) else { throw MoneyError(.unsafeInteger, text) }
    return value
}

/// `percent`% of `amount`, rounded half away from zero ("tax 8.875%").
public func percentOf(_ amount: Minor, _ percent: String) throws -> Minor {
    try assertMinor(amount)
    let product = try multiply(Int128(amount), parseDecimal(percent))
    let quotient = product / hundredPercent
    let remainder = product % hundredPercent
    if remainder.magnitude * 2 >= hundredPercent.magnitude {
        return try toSafe(quotient + (product < 0 ? -1 : 1))
    }
    return try toSafe(quotient)
}
