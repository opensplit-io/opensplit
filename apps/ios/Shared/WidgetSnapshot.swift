import Foundation

/// What the home screen widget shows. The app writes it to the shared App
/// Group after every refresh; the widget only reads it (no network, no token).
struct WidgetSnapshot: Codable {
    struct Line: Codable, Hashable {
        let currency: String
        let exponent: Int
        let owe: Int64
        let owed: Int64
    }

    let lines: [Line]
    let updatedAt: Date

    private static let key = "balanceSnapshot"

    static func load() -> WidgetSnapshot? {
        guard let data = UserDefaults(suiteName: Brand.appGroup)?.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
    }

    func save() {
        guard let data = try? JSONEncoder().encode(self) else { return }
        UserDefaults(suiteName: Brand.appGroup)?.set(data, forKey: Self.key)
    }

    static func clear() {
        UserDefaults(suiteName: Brand.appGroup)?.removeObject(forKey: key)
    }
}

/// Minor units as a localized currency string, with an explicit exponent.
func formatMinor(_ minor: Int64, _ currency: String, exponent: Int) -> String {
    let formatter = NumberFormatter()
    formatter.numberStyle = .currency
    formatter.currencyCode = currency
    formatter.minimumFractionDigits = exponent
    formatter.maximumFractionDigits = exponent
    let value = Decimal(minor) / pow(Decimal(10), exponent)
    return formatter.string(from: value as NSDecimalNumber) ?? "\(currency) \(value)"
}
