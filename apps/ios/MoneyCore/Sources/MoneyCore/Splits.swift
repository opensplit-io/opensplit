/// Splitting one expense, ported from packages/core/src/splits.ts. The JSON
/// shapes match the TypeScript types, so an expense input from the API
/// decodes straight into these types.

public typealias UserId = String

public struct ItemClaim: Codable, Equatable, Sendable {
    public var user: UserId
    /// Share of the item, decimal string. Default "1". Use units for "3 beers".
    public var weight: String?
    public init(user: UserId, weight: String? = nil) {
        self.user = user
        self.weight = weight
    }
}

public struct Item: Codable, Equatable, Sendable {
    public var name: String?
    /// Line price, decimal string in the expense currency.
    public var amount: String
    public var claims: [ItemClaim]
    public init(name: String? = nil, amount: String, claims: [ItemClaim]) {
        self.name = name
        self.amount = amount
        self.claims = claims
    }
}

public enum ExtraKind: String, Codable, Sendable, CaseIterable {
    case tax, tip, service, discount, other
}

public struct Extra: Codable, Equatable, Sendable {
    public var kind: ExtraKind
    /// Fixed amount (decimal string). Discounts are given as positive numbers.
    public var amount: String?
    /// Percent of the item subtotal, decimal string ("8.875").
    public var percent: String?
    public init(kind: ExtraKind, amount: String? = nil, percent: String? = nil) {
        self.kind = kind
        self.amount = amount
        self.percent = percent
    }
}

public struct UserAmount: Codable, Equatable, Sendable {
    public var user: UserId
    public var amount: String
    public init(user: UserId, amount: String) {
        self.user = user
        self.amount = amount
    }
}

public struct UserPercent: Codable, Equatable, Sendable {
    public var user: UserId
    public var percent: String
    public init(user: UserId, percent: String) {
        self.user = user
        self.percent = percent
    }
}

public struct UserShares: Codable, Equatable, Sendable {
    public var user: UserId
    public var shares: String
    public init(user: UserId, shares: String) {
        self.user = user
        self.shares = shares
    }
}

public struct UserAdjustment: Codable, Equatable, Sendable {
    public var user: UserId
    public var adjustment: String
    public init(user: UserId, adjustment: String) {
        self.user = user
        self.adjustment = adjustment
    }
}

public enum SplitSpec: Codable, Equatable, Sendable {
    case equal(participants: [UserId])
    case exact(shares: [UserAmount])
    case percent(shares: [UserPercent])
    case shares(shares: [UserShares])
    case adjustment(shares: [UserAdjustment])
    case reimbursement(participants: [UserId])
    case itemized(items: [Item], extras: [Extra]?)

    public var kind: String {
        switch self {
        case .equal: "equal"
        case .exact: "exact"
        case .percent: "percent"
        case .shares: "shares"
        case .adjustment: "adjustment"
        case .reimbursement: "reimbursement"
        case .itemized: "itemized"
        }
    }

    private enum CodingKeys: String, CodingKey { case kind, participants, shares, items, extras }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        switch kind {
        case "equal": self = .equal(participants: try c.decode([UserId].self, forKey: .participants))
        case "reimbursement": self = .reimbursement(participants: try c.decode([UserId].self, forKey: .participants))
        case "exact": self = .exact(shares: try c.decode([UserAmount].self, forKey: .shares))
        case "percent": self = .percent(shares: try c.decode([UserPercent].self, forKey: .shares))
        case "shares": self = .shares(shares: try c.decode([UserShares].self, forKey: .shares))
        case "adjustment": self = .adjustment(shares: try c.decode([UserAdjustment].self, forKey: .shares))
        case "itemized":
            self = .itemized(items: try c.decode([Item].self, forKey: .items), extras: try c.decodeIfPresent([Extra].self, forKey: .extras))
        default:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown split kind \(kind)")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        switch self {
        case .equal(let p), .reimbursement(let p): try c.encode(p, forKey: .participants)
        case .exact(let s): try c.encode(s, forKey: .shares)
        case .percent(let s): try c.encode(s, forKey: .shares)
        case .shares(let s): try c.encode(s, forKey: .shares)
        case .adjustment(let s): try c.encode(s, forKey: .shares)
        case .itemized(let items, let extras):
            try c.encode(items, forKey: .items)
            try c.encodeIfPresent(extras, forKey: .extras)
        }
    }
}

/// Who paid. `ownShare` means each person paid exactly what they owe.
public enum Payers: Codable, Equatable, Sendable {
    case ownShare
    case list([UserAmount])

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let text = try? c.decode(String.self), text == "own_share" {
            self = .ownShare
        } else {
            self = .list(try c.decode([UserAmount].self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .ownShare: try c.encode("own_share")
        case .list(let list): try c.encode(list)
        }
    }
}

public struct ExpenseInput: Codable, Equatable, Sendable {
    public var currency: String
    /// Decimal string. Optional for itemized splits (then it is the item total).
    public var total: String?
    public var payers: Payers
    public var split: SplitSpec
    public init(currency: String, total: String?, payers: Payers, split: SplitSpec) {
        self.currency = currency
        self.total = total
        self.payers = payers
        self.split = split
    }
}

public struct ExpenseLine: Codable, Equatable, Sendable {
    public var user: UserId
    /// What this person paid, minor units. Negative for a reimbursement receiver.
    public var paid: Minor
    /// This person's share, minor units. Negative in a reimbursement.
    public var owed: Minor
    /// paid - owed. Positive: is owed money. Negative: owes money.
    public var net: Minor
    public init(user: UserId, paid: Minor, owed: Minor, net: Minor) {
        self.user = user
        self.paid = paid
        self.owed = owed
        self.net = net
    }
}

public struct ExpenseResult: Equatable, Sendable {
    public var currency: String
    /// Signed total: negative for a reimbursement.
    public var total: Minor
    /// Split order first, then payers not in the split. All-zero lines are left out.
    public var lines: [ExpenseLine]
}

public struct ExtraShare: Codable, Equatable, Sendable {
    public var kind: ExtraKind
    public var amount: Minor
}

public struct ItemizedBreakdown: Codable, Equatable, Sendable {
    public var user: UserId
    public var items: Minor
    public var extras: [ExtraShare]
    public var total: Minor
}

public struct ItemizedResult: Codable, Equatable, Sendable {
    public var subtotal: Minor
    public var total: Minor
    public var people: [ItemizedBreakdown]
}

private struct Owed {
    let user: UserId
    let owed: Minor
}

func assertUnique(_ users: [UserId]) throws {
    var seen = Set<UserId>()
    for user in users {
        if seen.contains(user) { throw MoneyError(.duplicateUser, user) }
        seen.insert(user)
    }
}

private func nonNegative(_ minor: Minor, _ what: String) throws -> Minor {
    if minor < 0 { throw MoneyError(.negativeAmount, what) }
    return minor
}

private func equalShares(_ total: Minor, _ participants: [UserId]) throws -> [Owed] {
    if participants.isEmpty { throw MoneyError(.noParticipants) }
    try assertUnique(participants)
    let parts = try allocateInts(total, participants.map { _ in 1 })
    return participants.enumerated().map { Owed(user: $0.element, owed: parts[$0.offset]) }
}

/// Itemized split (receipt split): each item is split between its claims by
/// weight; each extra (tax, tip, service, discount) is split in proportion to
/// each person's item subtotal, one extra at a time. People appear in order of
/// first claim.
public func splitItemized(_ currency: String, _ items: [Item], _ extras: [Extra] = []) throws -> ItemizedResult {
    if items.isEmpty { throw MoneyError(.noParticipants, "no items") }
    var order: [UserId] = []
    var itemTotals: [UserId: Minor] = [:]
    var subtotal: Minor = 0

    for (index, item) in items.enumerated() {
        let amount = try nonNegative(parseAmount(item.amount, currency), "item \(index)")
        if item.claims.isEmpty { throw MoneyError(.unassignedItem, item.name ?? "item \(index)") }
        try assertUnique(item.claims.map(\.user))
        let weights = try item.claims.map { try parseDecimal($0.weight ?? "1") }
        let parts = try allocate(amount, weights)
        for (i, claim) in item.claims.enumerated() {
            if itemTotals[claim.user] == nil {
                itemTotals[claim.user] = 0
                order.append(claim.user)
            }
            itemTotals[claim.user]! += parts[i]
        }
        subtotal += amount
    }

    var people = order.map { ItemizedBreakdown(user: $0, items: itemTotals[$0]!, extras: [], total: itemTotals[$0]!) }
    var total = subtotal

    for extra in extras {
        var value: Minor
        if let amount = extra.amount {
            value = try nonNegative(parseAmount(amount, currency), extra.kind.rawValue)
        } else if let percent = extra.percent {
            value = try percentOf(subtotal, percent)
        } else {
            throw MoneyError(.badAmount, "\(extra.kind.rawValue) needs an amount or a percent")
        }
        if extra.kind == .discount { value = -value }
        let parts = try allocate(value, people.map { Int128($0.items) })
        for i in people.indices {
            people[i].extras.append(ExtraShare(kind: extra.kind, amount: parts[i]))
            people[i].total += parts[i]
        }
        total += value
    }

    for person in people where person.total < 0 { throw MoneyError(.negativeShare, person.user) }
    return ItemizedResult(subtotal: subtotal, total: total, people: people)
}

private func owedFor(_ input: ExpenseInput, _ total: Minor?) throws -> (total: Minor, owed: [Owed]) {
    let currency = input.currency
    func need() throws -> Minor {
        guard let total else { throw MoneyError(.badAmount, "total is required") }
        return total
    }

    switch input.split {
    case .equal(let participants), .reimbursement(let participants):
        let t = try need()
        return (t, try equalShares(t, participants))

    case .exact(let shares):
        let t = try need()
        if shares.isEmpty { throw MoneyError(.noParticipants) }
        try assertUnique(shares.map(\.user))
        let owed = try shares.map { Owed(user: $0.user, owed: try nonNegative(parseAmount($0.amount, currency), $0.user)) }
        let sum = owed.reduce(0) { $0 + $1.owed }
        if sum != t { throw MoneyError(.sumMismatch, "shares add up to \(sum), total is \(t)") }
        return (t, owed)

    case .percent(let shares):
        let t = try need()
        if shares.isEmpty { throw MoneyError(.noParticipants) }
        try assertUnique(shares.map(\.user))
        let weights = try shares.map { try parseDecimal($0.percent) }
        if weights.reduce(0, +) != hundredPercent { throw MoneyError(.percentTotal, "percentages must add up to 100") }
        let parts = try allocate(t, weights)
        return (t, shares.enumerated().map { Owed(user: $0.element.user, owed: parts[$0.offset]) })

    case .shares(let shares):
        let t = try need()
        if shares.isEmpty { throw MoneyError(.noParticipants) }
        try assertUnique(shares.map(\.user))
        let parts = try allocate(t, shares.map { try parseDecimal($0.shares) })
        return (t, shares.enumerated().map { Owed(user: $0.element.user, owed: parts[$0.offset]) })

    case .adjustment(let shares):
        let t = try need()
        if shares.isEmpty { throw MoneyError(.noParticipants) }
        try assertUnique(shares.map(\.user))
        let adjustments = try shares.map { try nonNegative(parseAmount($0.adjustment, currency), $0.user) }
        let adjusted = adjustments.reduce(0, +)
        if adjusted > t { throw MoneyError(.adjustmentExceedsTotal) }
        let rest = try allocateInts(t - adjusted, shares.map { _ in 1 })
        return (t, shares.enumerated().map { Owed(user: $0.element.user, owed: adjustments[$0.offset] + rest[$0.offset]) })

    case .itemized(let items, let extras):
        let result = try splitItemized(currency, items, extras ?? [])
        if let total, total != result.total {
            throw MoneyError(.sumMismatch, "items add up to \(result.total), total is \(total)")
        }
        return (result.total, result.people.map { Owed(user: $0.user, owed: $0.total) })
    }
}

/// Turn an expense form into paid / owed / net lines. Every result satisfies
/// sum(paid) = sum(owed) = total, and sum(net) = 0.
public func computeExpense(_ input: ExpenseInput) throws -> ExpenseResult {
    let currency = input.currency
    let given = try input.total.map { try parseAmount($0, currency) }
    if let given, given <= 0 { throw MoneyError(.badAmount, "total must be above zero") }

    let (total, owed) = try owedFor(input, given)
    if total <= 0 { throw MoneyError(.badAmount, "total must be above zero") }

    var paid: [(user: UserId, paid: Minor)]
    switch input.payers {
    case .ownShare:
        paid = owed.map { ($0.user, $0.owed) }
    case .list(let payers):
        if payers.isEmpty { throw MoneyError(.paidMismatch, "no payer") }
        try assertUnique(payers.map(\.user))
        paid = try payers.map { ($0.user, try nonNegative(parseAmount($0.amount, currency), $0.user)) }
        let sum = paid.reduce(0) { $0 + $1.paid }
        if sum != total { throw MoneyError(.paidMismatch, "payers add up to \(sum), total is \(total)") }
    }

    let sign: Minor
    if case .reimbursement = input.split { sign = -1 } else { sign = 1 }
    var order: [UserId] = []
    var lines: [UserId: (paid: Minor, owed: Minor)] = [:]
    for o in owed {
        if lines[o.user] == nil { order.append(o.user) }
        lines[o.user] = (0, o.owed * sign)
    }
    for p in paid {
        if lines[p.user] == nil {
            order.append(p.user)
            lines[p.user] = (0, 0)
        }
        lines[p.user]!.paid = p.paid * sign
    }

    let result: [ExpenseLine] = order.compactMap { user in
        let line = lines[user]!
        if line.paid == 0 && line.owed == 0 { return nil }
        return ExpenseLine(user: user, paid: line.paid, owed: line.owed, net: line.paid - line.owed)
    }
    return ExpenseResult(currency: currency, total: total * sign, lines: result)
}

/// A recorded payment ("A paid B X") as expense lines.
public func paymentLines(from: UserId, to: UserId, amount: Minor) throws -> [ExpenseLine] {
    if from == to { throw MoneyError(.duplicateUser, from) }
    if amount <= 0 || amount > maxSafeMinor { throw MoneyError(.badAmount, "payment must be above zero") }
    return [
        ExpenseLine(user: from, paid: amount, owed: 0, net: amount),
        ExpenseLine(user: to, paid: 0, owed: amount, net: -amount),
    ]
}
