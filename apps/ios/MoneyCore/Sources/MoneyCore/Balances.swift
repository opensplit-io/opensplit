/// Balances and debts, ported from packages/core/src/balances.ts.

/// One currency's net balance per user. Positive: is owed. Negative: owes.
public struct Balance: Codable, Equatable, Sendable {
    public var user: UserId
    public var currency: String
    public var net: Minor
    public init(user: UserId, currency: String, net: Minor) {
        self.user = user
        self.currency = currency
        self.net = net
    }
}

/// A suggested or recorded transfer: `from` pays `to`.
public struct Transfer: Codable, Equatable, Sendable {
    public var from: UserId
    public var to: UserId
    public var currency: String
    public var amount: Minor
}

public struct LedgerEntry: Codable, Equatable, Sendable {
    public var currency: String
    public var lines: [ExpenseLine]
    public init(currency: String, lines: [ExpenseLine]) {
        self.currency = currency
        self.lines = lines
    }
}

/// JavaScript's default string order (UTF-16 code units), so sorted output
/// is the same as the web's.
func jsLess(_ a: String, _ b: String) -> Bool {
    a.utf16.lexicographicallyPrecedes(b.utf16)
}

/// Sum expense and payment lines into net balances per (user, currency),
/// sorted by currency then user id. Zero balances are left out.
public func netBalances(_ entries: [LedgerEntry]) throws -> [Balance] {
    var totals: [String: [UserId: Minor]] = [:]
    for entry in entries {
        for line in entry.lines {
            totals[entry.currency, default: [:]][line.user, default: 0] += line.net
        }
    }
    var result: [Balance] = []
    for currency in totals.keys.sorted(by: jsLess) {
        let byUser = totals[currency]!
        var check: Minor = 0
        for user in byUser.keys.sorted(by: jsLess) {
            let net = byUser[user]!
            check += net
            if net > maxSafeMinor || net < -maxSafeMinor { throw MoneyError(.unsafeInteger, "\(user) \(currency)") }
            if net != 0 { result.append(Balance(user: user, currency: currency, net: net)) }
        }
        if check != 0 { throw MoneyError(.unbalanced, "\(currency) nets to \(check)") }
    }
    return result
}

private struct PairKey: Hashable {
    let currency: String
    let a: UserId
    let b: UserId
}

/// Largest-remainder split of a non-negative integer by integer weights.
private func splitByWeights(_ total: Minor, _ weights: [Minor]) -> [Minor] {
    let sum = Int128(weights.reduce(0, +))
    let big = Int128(total)
    var parts: [Minor] = []
    var remainders: [Int128] = []
    var given: Minor = 0
    for w in weights {
        let product = big * Int128(w)
        let part = Minor(product / sum)
        parts.append(part)
        remainders.append(product % sum)
        given += part
    }
    let order = weights.indices.sorted { i, j in
        remainders[i] == remainders[j] ? i < j : remainders[i] > remainders[j]
    }
    var k: Minor = 0
    while k < total - given {
        parts[order[Int(k)]] += 1
        k += 1
    }
    return parts
}

/// Pairwise debts without simplifying: in each expense, every person who owes
/// owes the payers in proportion to what each payer is owed. One transfer per
/// (from, to, currency), sorted. This is what a group shows with "simplify
/// debts" off.
public func pairwiseDebts(_ entries: [LedgerEntry]) -> [Transfer] {
    var keys: [PairKey] = []
    var pairs: [PairKey: Minor] = [:]
    func add(_ currency: String, _ from: UserId, _ to: UserId, _ amount: Minor) {
        if amount == 0 || from == to { return }
        let (a, b, sign): (UserId, UserId, Minor) = jsLess(from, to) ? (from, to, 1) : (to, from, -1)
        let key = PairKey(currency: currency, a: a, b: b)
        if pairs[key] == nil {
            keys.append(key)
            pairs[key] = 0
        }
        pairs[key]! += sign * amount
    }

    for entry in entries {
        let creditors = entry.lines.filter { $0.net > 0 }
        let debtors = entry.lines.filter { $0.net < 0 }
        let credit = creditors.reduce(0) { $0 + $1.net }
        if credit == 0 { continue }
        for debtor in debtors {
            let parts = splitByWeights(-debtor.net, creditors.map(\.net))
            for (i, creditor) in creditors.enumerated() {
                add(entry.currency, debtor.user, creditor.user, parts[i])
            }
        }
    }

    var result: [Transfer] = []
    for key in keys {
        let amount = pairs[key]!
        if amount == 0 { continue }
        if amount > 0 {
            result.append(Transfer(from: key.a, to: key.b, currency: key.currency, amount: amount))
        } else {
            result.append(Transfer(from: key.b, to: key.a, currency: key.currency, amount: -amount))
        }
    }
    return sortTransfers(result)
}

/// Simplify debts, one currency at a time: repeatedly pair the person who owes
/// the most with the person who is owed the most (ties by user id). At most
/// n - 1 transfers per currency; nobody's net balance changes.
public func simplifyDebts(_ balances: [Balance]) throws -> [Transfer] {
    var currencyOrder: [String] = []
    var byCurrency: [String: [Balance]] = [:]
    for b in balances where b.net != 0 {
        if byCurrency[b.currency] == nil { currencyOrder.append(b.currency) }
        byCurrency[b.currency, default: []].append(b)
    }

    var transfers: [Transfer] = []
    for currency in byCurrency.keys.sorted(by: jsLess) {
        let list = byCurrency[currency]!
        let sum = list.reduce(0) { $0 + $1.net }
        if sum != 0 { throw MoneyError(.unbalanced, "\(currency) nets to \(sum)") }

        var debtors = list.filter { $0.net < 0 }.map { (user: $0.user, left: -$0.net) }
        var creditors = list.filter { $0.net > 0 }.map { (user: $0.user, left: $0.net) }
        func pick(_ people: [(user: UserId, left: Minor)]) -> Int? {
            var best: Int?
            for (i, p) in people.enumerated() where p.left != 0 {
                guard let b = best else {
                    best = i
                    continue
                }
                if p.left > people[b].left || (p.left == people[b].left && jsLess(p.user, people[b].user)) { best = i }
            }
            return best
        }
        while let d = pick(debtors), let c = pick(creditors) {
            let amount = min(debtors[d].left, creditors[c].left)
            transfers.append(Transfer(from: debtors[d].user, to: creditors[c].user, currency: currency, amount: amount))
            debtors[d].left -= amount
            creditors[c].left -= amount
        }
    }
    return transfers
}

private func sortTransfers(_ transfers: [Transfer]) -> [Transfer] {
    transfers.sorted { x, y in
        if x.currency != y.currency { return jsLess(x.currency, y.currency) }
        if x.from != y.from { return jsLess(x.from, y.from) }
        if x.to != y.to { return jsLess(x.to, y.to) }
        return false
    }
}
