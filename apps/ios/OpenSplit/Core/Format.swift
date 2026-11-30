import Foundation
import MoneyCore

extension MoneyError: MoneyErrorLike {
    var codeString: String { code.rawValue }
}

enum Format {
    /// "$12.34", "¥1,234", "KWD 1.234". Uses the currency's real exponent.
    static func money(_ minor: Int64, _ currency: String) -> String {
        formatMinor(minor, currency, exponent: (try? currencyExponent(currency)) ?? 2)
    }

    /// "$5.00 and €3.00".
    static func amounts(_ list: [Amount], absolute: Bool = true) -> String {
        let parts = list.map { money(absolute ? abs($0.amount) : $0.amount, $0.currency) }
        return ListFormatter.localizedString(byJoining: parts)
    }

    /// A plain decimal for a text field: 1234 USD -> "12.34".
    static func plain(_ minor: Int64, _ currency: String) -> String {
        (try? formatAmount(minor, currency)) ?? "0"
    }

    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    /// "2026-11-28" in the user's time zone, for today.
    static func today() -> String { dayString(Date()) }

    static func dayString(_ date: Date) -> String {
        dayFormatter.timeZone = .current
        return dayFormatter.string(from: date)
    }

    static func date(from day: String) -> Date? {
        dayFormatter.timeZone = .current
        return dayFormatter.date(from: day)
    }

    /// "Nov 28" this year, "Nov 28, 2025" otherwise.
    static func shortDay(_ day: String) -> String {
        guard let date = date(from: day) else { return day }
        let sameYear = Calendar.current.isDate(date, equalTo: Date(), toGranularity: .year)
        return date.formatted(sameYear ? .dateTime.month(.abbreviated).day() : .dateTime.month(.abbreviated).day().year())
    }

    /// "5 min. ago" for a millisecond timestamp.
    static func relative(_ millis: Int64) -> String {
        let date = Date(timeIntervalSince1970: Double(millis) / 1000)
        return date.formatted(.relative(presentation: .named))
    }

    /// Text from an amount field: "12,50" and " 12.5 " both become "12.50"-style input for MoneyCore.
    static func cleanAmount(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
    }
}

struct Category: Identifiable, Hashable {
    let id: String
    let label: String
    let emoji: String
}

/// The same list as packages/core/src/categories.ts.
enum Categories {
    static let all: [Category] = [
        .init(id: "games", label: "Games", emoji: "🎮"), .init(id: "movies", label: "Movies", emoji: "🎬"),
        .init(id: "music", label: "Music", emoji: "🎵"), .init(id: "sports", label: "Sports", emoji: "⚽"),
        .init(id: "entertainment", label: "Entertainment - Other", emoji: "🎟️"),
        .init(id: "dining", label: "Dining out", emoji: "🍽️"), .init(id: "groceries", label: "Groceries", emoji: "🛒"),
        .init(id: "liquor", label: "Liquor", emoji: "🍷"), .init(id: "food", label: "Food and drink - Other", emoji: "🥡"),
        .init(id: "electronics", label: "Electronics", emoji: "💻"), .init(id: "furniture", label: "Furniture", emoji: "🛋️"),
        .init(id: "household", label: "Household supplies", emoji: "🧻"), .init(id: "maintenance", label: "Maintenance", emoji: "🔧"),
        .init(id: "mortgage", label: "Mortgage", emoji: "🏦"), .init(id: "pets", label: "Pets", emoji: "🐾"),
        .init(id: "rent", label: "Rent", emoji: "🏠"), .init(id: "services", label: "Services", emoji: "🧹"),
        .init(id: "home", label: "Home - Other", emoji: "🏡"), .init(id: "childcare", label: "Childcare", emoji: "🧸"),
        .init(id: "clothing", label: "Clothing", emoji: "👕"), .init(id: "education", label: "Education", emoji: "🎓"),
        .init(id: "gifts", label: "Gifts", emoji: "🎁"), .init(id: "insurance", label: "Insurance", emoji: "🛡️"),
        .init(id: "medical", label: "Medical expenses", emoji: "🩺"), .init(id: "taxes", label: "Taxes", emoji: "🧾"),
        .init(id: "life", label: "Life - Other", emoji: "✨"), .init(id: "bicycle", label: "Bicycle", emoji: "🚲"),
        .init(id: "bus_train", label: "Bus/train", emoji: "🚆"), .init(id: "car", label: "Car", emoji: "🚗"),
        .init(id: "fuel", label: "Gas/fuel", emoji: "⛽"), .init(id: "hotel", label: "Hotel", emoji: "🏨"),
        .init(id: "parking", label: "Parking", emoji: "🅿️"), .init(id: "plane", label: "Plane", emoji: "✈️"),
        .init(id: "taxi", label: "Taxi", emoji: "🚕"), .init(id: "transport", label: "Transportation - Other", emoji: "🧭"),
        .init(id: "cleaning", label: "Cleaning", emoji: "🧽"), .init(id: "electricity", label: "Electricity", emoji: "💡"),
        .init(id: "heat", label: "Heat/gas", emoji: "🔥"), .init(id: "trash", label: "Trash", emoji: "🗑️"),
        .init(id: "internet", label: "TV/Phone/Internet", emoji: "📶"), .init(id: "water", label: "Water", emoji: "💧"),
        .init(id: "utilities", label: "Utilities - Other", emoji: "🔌"), .init(id: "general", label: "General", emoji: "📄"),
        .init(id: "payment", label: "Payment", emoji: "💸"),
    ]

    private static let byId = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })

    static func get(_ id: String) -> Category { byId[id] ?? byId["general"]! }

    private static let hints: [(String, String)] = [
        (#"\b(dinner|lunch|breakfast|brunch|restaurant|cafe|coffee|pizza|sushi|burger|tacos?)\b"#, "dining"),
        (#"\b(groceries|grocery|supermarket|market)\b"#, "groceries"),
        (#"\b(beer|wine|drinks?|bar|pub|cocktails?)\b"#, "liquor"),
        (#"\b(rent|apartment|airbnb)\b"#, "rent"),
        (#"\b(uber|lyft|taxi|cab)\b"#, "taxi"),
        (#"\b(train|bus|metro|subway|tram)\b"#, "bus_train"),
        (#"\b(flight|plane|airline)\b"#, "plane"),
        (#"\b(hotel|hostel|motel)\b"#, "hotel"),
        (#"\b(gas|fuel|petrol)\b"#, "fuel"),
        (#"\b(parking)\b"#, "parking"),
        (#"\b(movie|movies|cinema)\b"#, "movies"),
        (#"\b(concert|tickets?|show)\b"#, "entertainment"),
        (#"\b(electric|electricity|power bill)\b"#, "electricity"),
        (#"\b(internet|wifi|phone bill)\b"#, "internet"),
        (#"\b(water bill)\b"#, "water"),
        (#"\b(gift|present)\b"#, "gifts"),
    ]

    static func guess(_ description: String) -> String {
        for (pattern, id) in hints where description.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil {
            return id
        }
        return "general"
    }
}
