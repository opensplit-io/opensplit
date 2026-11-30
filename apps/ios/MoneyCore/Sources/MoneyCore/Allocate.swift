/// Split `total` minor units in proportion to `weights`, so the parts are
/// integers that add up to exactly `total`.
///
/// Largest remainder: every part gets floor(total * w / W); the units left
/// over go one each to the parts with the largest remainder, ties to the
/// earlier index. A negative total is split as its absolute value, then
/// negated. Same rule as packages/core/src/allocate.ts.
public func allocate(_ total: Minor, _ weights: [Int128]) throws -> [Minor] {
    try assertMinor(total, "total")
    if weights.isEmpty { throw MoneyError(.noParticipants) }
    var weightSum: Int128 = 0
    for weight in weights {
        if weight < 0 { throw MoneyError(.negativeAmount, "weight below zero") }
        let (sum, overflow) = weightSum.addingReportingOverflow(weight)
        if overflow { throw MoneyError(.unsafeInteger, "weights") }
        weightSum = sum
    }
    if weightSum == 0 { throw MoneyError(.zeroWeights) }

    let negative = total < 0
    let absolute = Int128(total.magnitude)
    var parts: [Int128] = []
    var remainders: [Int128] = []
    var given: Int128 = 0
    for weight in weights {
        let product = try multiply(absolute, weight)
        let part = product / weightSum
        parts.append(part)
        remainders.append(product % weightSum)
        given += part
    }

    let left = Int(absolute - given)
    let order = weights.indices.sorted { i, j in
        remainders[i] != remainders[j] ? remainders[i] > remainders[j] : i < j
    }
    for k in 0..<left { parts[order[k]] += 1 }
    return try parts.map { try toSafe(negative ? -$0 : $0) }
}

/// `allocate` with plain integer weights.
public func allocateInts(_ total: Minor, _ weights: [Int]) throws -> [Minor] {
    try allocate(total, weights.map { Int128($0) })
}
