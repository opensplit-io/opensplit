/// ISO 4217 currencies, the same table as packages/core/src/currency.ts.
public struct Currency: Sendable, Equatable, Hashable {
    /// ISO 4217 code (BTC is the one non-ISO code).
    public let code: String
    /// Number of minor-unit digits: USD 2, JPY 0, KWD 3, BTC 8.
    public let exponent: Int
    /// Short symbol for display.
    public let symbol: String
}

private let exponent0: Set<String> = [
    "BIF", "BYR", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF",
    "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
]
private let exponent3: Set<String> = ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]
private let exponentOther: [String: Int] = ["BTC": 8]

private let table: [(String, String)] = [
    ("AED", "DH"), ("AFN", "Afs"), ("ALL", "L"), ("AMD", "AMD"), ("ANG", "NAf"),
    ("AOA", "Kz"), ("ARS", "$"), ("AUD", "$"), ("AWG", "Afl."), ("AZN", "m."),
    ("BAM", "KM"), ("BBD", "$"), ("BDT", "Tk"), ("BGN", "BGN"), ("BHD", "BD"),
    ("BIF", "FBu"), ("BND", "B$"), ("BOB", "Bs."), ("BRL", "R$"), ("BTC", "฿"),
    ("BTN", "Nu."), ("BWP", "P"), ("BYN", "Br"), ("BYR", "BYR"), ("BZD", "BZ$"),
    ("CAD", "$"), ("CDF", "FC"), ("CHF", "Fr."), ("CLP", "$"), ("CMG", "CMg"),
    ("CNY", "¥"), ("COP", "$"), ("CRC", "₡"), ("CUC", "CUC$"), ("CUP", "$"),
    ("CVE", "$"), ("CZK", "Kč"), ("DJF", "Fdj"), ("DKK", "kr"), ("DOP", "$"),
    ("DZD", "DA"), ("EGP", "E£"), ("ETB", "Br"), ("EUR", "€"), ("FJD", "$"),
    ("GBP", "£"), ("GEL", "GEL"), ("GHS", "GH₵"), ("GMD", "D"), ("GNF", "FG"),
    ("GTQ", "Q"), ("GYD", "G$"), ("HKD", "$"), ("HNL", "L"), ("HRK", "HRK"),
    ("HTG", "G"), ("HUF", "Ft"), ("IDR", "Rp"), ("ILS", "₪"), ("INR", "₹"),
    ("IQD", "IQD"), ("IRR", "IRR"), ("ISK", "kr"), ("JMD", "J$"), ("JOD", "JOD"),
    ("JPY", "¥"), ("KES", "KSh"), ("KGS", "KGS"), ("KHR", "៛"), ("KMF", "CF"),
    ("KRW", "₩"), ("KWD", "KWD"), ("KYD", "CI$"), ("KZT", "₸"), ("LAK", "₭"),
    ("LBP", "ل.ل"), ("LKR", "Rs."), ("LTL", "Lt"), ("LYD", "LD"), ("MAD", "MAD"),
    ("MDL", "MDL"), ("MGA", "Ar"), ("MKD", "ден"), ("MMK", "K"), ("MNT", "₮"),
    ("MOP", "MOP$"), ("MRU", "MU"), ("MUR", "₨"), ("MVR", "MVR"), ("MWK", "K"),
    ("MXN", "$"), ("MYR", "RM"), ("MZN", "MT"), ("NAD", "$"), ("NGN", "₦"),
    ("NIO", "C$"), ("NOK", "kr"), ("NPR", "Rs."), ("NZD", "$"), ("OMR", "OMR"),
    ("PAB", "B/."), ("PEN", "S/."), ("PGK", "K"), ("PHP", "₱"), ("PKR", "Rs"),
    ("PLN", "zł"), ("PYG", "₲"), ("QAR", "QR"), ("RON", "RON"), ("RSD", "RSD"),
    ("RUB", "₽"), ("RWF", "FRw"), ("SAR", "SR"), ("SBD", "SI$"), ("SCR", "SR"),
    ("SDG", "SDG"), ("SEK", "kr"), ("SGD", "$"), ("SLE", "Le"), ("SLL", "SLL"),
    ("SRD", "$"), ("STD", "Db"), ("STN", "nDb"), ("SYP", "£S"), ("SZL", "E"),
    ("THB", "฿"), ("TJS", "TJS"), ("TMT", "T"), ("TND", "DT"), ("TOP", "T$"),
    ("TRY", "TL"), ("TTD", "TT$"), ("TWD", "NT$"), ("TZS", "TZS"), ("UAH", "₴"),
    ("UGX", "USh"), ("USD", "$"), ("UYU", "$"), ("UZS", "UZS"), ("VEF", "Bs"),
    ("VND", "₫"), ("VUV", "Vt"), ("WST", "WS$"), ("XAF", "CFA"), ("XCD", "EC$"),
    ("XCG", "Cg"), ("XOF", "CFA"), ("XPF", "F"), ("YER", "YER"), ("ZAR", "R"),
    ("ZMW", "ZMW"), ("ZWG", "ZWG"), ("ZWL", "Z$"),
]

private func exponentFor(_ code: String) -> Int {
    if let e = exponentOther[code] { return e }
    if exponent0.contains(code) { return 0 }
    if exponent3.contains(code) { return 3 }
    return 2
}

public let currencies: [Currency] = table.map { Currency(code: $0.0, exponent: exponentFor($0.0), symbol: $0.1) }

private let byCode: [String: Currency] = Dictionary(uniqueKeysWithValues: currencies.map { ($0.code, $0) })

public func isCurrency(_ code: String) -> Bool { byCode[code] != nil }

public func getCurrency(_ code: String) throws -> Currency {
    guard let currency = byCode[code] else { throw MoneyError(.unknownCurrency, code) }
    return currency
}

public func currencyExponent(_ code: String) throws -> Int { try getCurrency(code).exponent }
