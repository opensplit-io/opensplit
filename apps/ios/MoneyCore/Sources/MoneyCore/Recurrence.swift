/// Repeating expenses, ported from packages/core/src/recurrence.ts. Dates are
/// calendar days ("YYYY-MM-DD") with no time zone: the day the person picked.

public enum Repeat: String, Codable, Sendable, CaseIterable {
    case once, weekly, fortnightly, monthly, yearly
}

public typealias CalendarDate = String

struct Ymd: Equatable {
    var y: Int
    var m: Int
    var d: Int
}

private func isLeap(_ y: Int) -> Bool { (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 }

func daysInMonth(_ y: Int, _ m: Int) -> Int {
    switch m {
    case 2: isLeap(y) ? 29 : 28
    case 4, 6, 9, 11: 30
    default: 31
    }
}

func parseDate(_ text: CalendarDate) throws -> Ymd {
    let bytes = Array(text.utf8)
    func digits(_ range: Range<Int>) -> Int? {
        var value = 0
        for i in range {
            let b = bytes[i]
            guard b >= 48, b <= 57 else { return nil }
            value = value * 10 + Int(b - 48)
        }
        return value
    }
    guard bytes.count == 10, bytes[4] == 45, bytes[7] == 45,
          let y = digits(0..<4), let m = digits(5..<7), let d = digits(8..<10)
    else { throw MoneyError(.badDate, text) }
    if m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m) { throw MoneyError(.badDate, text) }
    return Ymd(y: y, m: m, d: d)
}

func formatDate(_ date: Ymd) -> CalendarDate {
    func pad(_ n: Int, _ width: Int) -> String {
        let s = String(n)
        return String(repeating: "0", count: max(0, width - s.count)) + s
    }
    return "\(pad(date.y, 4))-\(pad(date.m, 2))-\(pad(date.d, 2))"
}

/// Days since 1970-01-01 (Howard Hinnant's civil calendar algorithms).
private func daysFromCivil(_ date: Ymd) -> Int {
    let y = date.m <= 2 ? date.y - 1 : date.y
    let era = (y >= 0 ? y : y - 399) / 400
    let yoe = y - era * 400
    let mp = (date.m + 9) % 12
    let doy = (153 * mp + 2) / 5 + date.d - 1
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146_097 + doe - 719_468
}

private func civilFromDays(_ days: Int) -> Ymd {
    let z = days + 719_468
    let era = (z >= 0 ? z : z - 146_096) / 146_097
    let doe = z - era * 146_097
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    let mp = (5 * doy + 2) / 153
    let d = doy - (153 * mp + 2) / 5 + 1
    let m = mp < 10 ? mp + 3 : mp - 9
    return Ymd(y: yoe + era * 400 + (m <= 2 ? 1 : 0), m: m, d: d)
}

private func addDays(_ date: Ymd, _ days: Int) -> Ymd { civilFromDays(daysFromCivil(date) + days) }

/// The n-th occurrence of a repeating expense (n = 0 is the start date).
/// Monthly and yearly repeats stay on the start day and clamp to the last day
/// of shorter months: Jan 31 -> Feb 28 (or 29) -> Mar 31.
public func occurrence(_ start: CalendarDate, _ repeatKind: Repeat, _ n: Int) throws -> CalendarDate {
    if n < 0 { throw MoneyError(.badDate, "occurrence \(n)") }
    let s = try parseDate(start)
    if n == 0 { return formatDate(s) }
    switch repeatKind {
    case .once:
        throw MoneyError(.badDate, "a one-time expense has no next date")
    case .weekly:
        return formatDate(addDays(s, 7 * n))
    case .fortnightly:
        return formatDate(addDays(s, 14 * n))
    case .monthly:
        let index = s.m - 1 + n
        let y = s.y + index / 12
        let m = index % 12 + 1
        return formatDate(Ymd(y: y, m: m, d: min(s.d, daysInMonth(y, m))))
    case .yearly:
        let y = s.y + n
        return formatDate(Ymd(y: y, m: s.m, d: min(s.d, daysInMonth(y, s.m))))
    }
}

/// All occurrences after `after` (exclusive) up to and including `until`.
public func occurrencesBetween(_ start: CalendarDate, _ repeatKind: Repeat, after: CalendarDate, until: CalendarDate, limit: Int = 1000) throws -> [CalendarDate] {
    _ = try parseDate(after)
    _ = try parseDate(until)
    var out: [CalendarDate] = []
    if repeatKind == .once {
        if start > after && start <= until { out.append(start) }
        return out
    }
    for n in 0..<limit {
        let date = try occurrence(start, repeatKind, n)
        if date > until { break }
        if date > after { out.append(date) }
    }
    return out
}
