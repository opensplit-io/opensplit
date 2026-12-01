package io.opensplit.app.money

import java.math.BigInteger

/*
 * Balances and debts, ported from packages/core/src/balances.ts. Kotlin's
 * String order is UTF-16 code units, the same as JavaScript's default sort,
 * so sorted output matches the web.
 */

/** One currency's net balance per user. Positive: is owed. Negative: owes. */
data class Balance(val user: UserId, val currency: String, val net: Minor)

/** A suggested or recorded transfer: `from` pays `to`. */
data class Transfer(val from: UserId, val to: UserId, val currency: String, val amount: Minor)

data class LedgerEntry(val currency: String, val lines: List<ExpenseLine>)

/** Sum lines into net balances per (user, currency), sorted by currency then user. Zero balances are left out. */
fun netBalances(entries: List<LedgerEntry>): List<Balance> {
    val totals = HashMap<String, HashMap<UserId, Minor>>()
    for (entry in entries) {
        val byUser = totals.getOrPut(entry.currency) { HashMap() }
        for (line in entry.lines) byUser[line.user] = (byUser[line.user] ?: 0L) + line.net
    }
    val result = ArrayList<Balance>()
    for (currency in totals.keys.sorted()) {
        val byUser = totals.getValue(currency)
        var check = 0L
        for (user in byUser.keys.sorted()) {
            val net = byUser.getValue(user)
            check += net
            if (net > MAX_SAFE_MINOR || net < -MAX_SAFE_MINOR) throw MoneyError(ErrorCode.UNSAFE_INTEGER, "$user $currency")
            if (net != 0L) result.add(Balance(user, currency, net))
        }
        if (check != 0L) throw MoneyError(ErrorCode.UNBALANCED, "$currency nets to $check")
    }
    return result
}

/** Largest-remainder split of a non-negative integer by integer weights. */
private fun splitByWeights(total: Minor, weights: List<Minor>): List<Minor> {
    val sum = BigInteger.valueOf(weights.sum())
    val big = BigInteger.valueOf(total)
    val parts = ArrayList<Minor>()
    val remainders = ArrayList<BigInteger>()
    var given = 0L
    for (w in weights) {
        val product = big.multiply(BigInteger.valueOf(w))
        val part = product.divide(sum).toLong()
        parts.add(part)
        remainders.add(product.rem(sum))
        given += part
    }
    val order = weights.indices.sortedWith { i, j ->
        val c = remainders[j].compareTo(remainders[i])
        if (c != 0) c else i.compareTo(j)
    }
    var k = 0
    while (k < total - given) {
        parts[order[k]] += 1
        k += 1
    }
    return parts
}

private data class PairKey(val currency: String, val a: UserId, val b: UserId)

/**
 * Pairwise debts without simplifying: in each expense, every person who owes
 * owes the payers in proportion to what each payer is owed. One transfer per
 * (from, to, currency), sorted.
 */
fun pairwiseDebts(entries: List<LedgerEntry>): List<Transfer> {
    val pairs = LinkedHashMap<PairKey, Minor>()
    fun add(currency: String, from: UserId, to: UserId, amount: Minor) {
        if (amount == 0L || from == to) return
        val forward = from < to
        val key = if (forward) PairKey(currency, from, to) else PairKey(currency, to, from)
        pairs[key] = (pairs[key] ?: 0L) + if (forward) amount else -amount
    }
    for (entry in entries) {
        val creditors = entry.lines.filter { it.net > 0 }
        val debtors = entry.lines.filter { it.net < 0 }
        if (creditors.sumOf { it.net } == 0L) continue
        for (debtor in debtors) {
            val parts = splitByWeights(-debtor.net, creditors.map { it.net })
            creditors.forEachIndexed { i, creditor -> add(entry.currency, debtor.user, creditor.user, parts[i]) }
        }
    }
    val result = pairs.mapNotNull { (key, amount) ->
        when {
            amount > 0 -> Transfer(key.a, key.b, key.currency, amount)
            amount < 0 -> Transfer(key.b, key.a, key.currency, -amount)
            else -> null
        }
    }
    return result.sortedWith(compareBy<Transfer> { it.currency }.thenBy { it.from }.thenBy { it.to })
}

/**
 * Simplify debts, one currency at a time: repeatedly pair the person who owes
 * the most with the person who is owed the most (ties by user id). At most
 * n - 1 transfers per currency; nobody's net balance changes.
 */
fun simplifyDebts(balances: List<Balance>): List<Transfer> {
    val byCurrency = LinkedHashMap<String, MutableList<Balance>>()
    for (b in balances) if (b.net != 0L) byCurrency.getOrPut(b.currency) { ArrayList() }.add(b)
    val transfers = ArrayList<Transfer>()
    for (currency in byCurrency.keys.sorted()) {
        val list = byCurrency.getValue(currency)
        val sum = list.sumOf { it.net }
        if (sum != 0L) throw MoneyError(ErrorCode.UNBALANCED, "$currency nets to $sum")
        val debtors = list.filter { it.net < 0 }.map { Person(it.user, -it.net) }
        val creditors = list.filter { it.net > 0 }.map { Person(it.user, it.net) }
        while (true) {
            val d = pick(debtors) ?: break
            val c = pick(creditors) ?: break
            val amount = minOf(d.left, c.left)
            transfers.add(Transfer(d.user, c.user, currency, amount))
            d.left -= amount
            c.left -= amount
        }
    }
    return transfers
}

private class Person(val user: UserId, var left: Minor)

private fun pick(people: List<Person>): Person? {
    var best: Person? = null
    for (p in people) {
        if (p.left == 0L) continue
        val b = best
        if (b == null || p.left > b.left || (p.left == b.left && p.user < b.user)) best = p
    }
    return best
}
