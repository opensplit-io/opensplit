package io.opensplit.app.money

import java.math.BigInteger

/*
 * Splitting one expense, ported from packages/core/src/splits.ts and
 * apps/ios/MoneyCore/Splits.swift. The shapes match the TypeScript types;
 * MoneyJson.kt reads and writes the same JSON the API uses.
 */

data class ItemClaim(val user: UserId, /** Share of the item, decimal string. Default "1". */ val weight: String? = null)

data class Item(val name: String? = null, /** Line price, decimal string. */ val amount: String, val claims: List<ItemClaim>)

enum class ExtraKind(val wire: String) {
    TAX("tax"), TIP("tip"), SERVICE("service"), DISCOUNT("discount"), OTHER("other");

    companion object {
        fun of(wire: String): ExtraKind = entries.firstOrNull { it.wire == wire } ?: throw MoneyError(ErrorCode.BAD_AMOUNT, "extra kind $wire")
    }
}

/** A tax, tip, service charge or discount: a fixed amount or a percent of the item subtotal. */
data class Extra(val kind: ExtraKind, val amount: String? = null, val percent: String? = null)

data class UserAmount(val user: UserId, val amount: String)
data class UserPercent(val user: UserId, val percent: String)
data class UserShares(val user: UserId, val shares: String)
data class UserAdjustment(val user: UserId, val adjustment: String)

sealed interface SplitSpec {
    val kind: String

    data class Equal(val participants: List<UserId>) : SplitSpec { override val kind = "equal" }
    data class Exact(val shares: List<UserAmount>) : SplitSpec { override val kind = "exact" }
    data class Percent(val shares: List<UserPercent>) : SplitSpec { override val kind = "percent" }
    data class Shares(val shares: List<UserShares>) : SplitSpec { override val kind = "shares" }
    data class Adjustment(val shares: List<UserAdjustment>) : SplitSpec { override val kind = "adjustment" }
    data class Reimbursement(val participants: List<UserId>) : SplitSpec { override val kind = "reimbursement" }
    data class Itemized(val items: List<Item>, val extras: List<Extra>?) : SplitSpec { override val kind = "itemized" }
}

/** Who paid. [OwnShare] means each person paid exactly what they owe. */
sealed interface Payers {
    data object OwnShare : Payers
    data class Listed(val list: List<UserAmount>) : Payers
}

data class ExpenseInput(
    val currency: String,
    /** Decimal string. Optional for itemized splits (then it is the item total). */
    val total: String?,
    val payers: Payers,
    val split: SplitSpec,
)

data class ExpenseLine(
    val user: UserId,
    /** What this person paid, minor units. Negative for a reimbursement receiver. */
    val paid: Minor,
    /** This person's share, minor units. Negative in a reimbursement. */
    val owed: Minor,
    /** paid - owed. Positive: is owed money. Negative: owes money. */
    val net: Minor,
)

data class ExpenseResult(
    val currency: String,
    /** Signed total: negative for a reimbursement. */
    val total: Minor,
    /** Split order first, then payers not in the split. All-zero lines are left out. */
    val lines: List<ExpenseLine>,
)

data class ExtraShare(val kind: ExtraKind, val amount: Minor)
data class ItemizedBreakdown(val user: UserId, val items: Minor, val extras: List<ExtraShare>, val total: Minor)
data class ItemizedResult(val subtotal: Minor, val total: Minor, val people: List<ItemizedBreakdown>)

private data class Owed(val user: UserId, val owed: Minor)

internal fun assertUnique(users: List<UserId>) {
    val seen = HashSet<UserId>()
    for (user in users) if (!seen.add(user)) throw MoneyError(ErrorCode.DUPLICATE_USER, user)
}

private fun nonNegative(minor: Minor, what: String): Minor {
    if (minor < 0) throw MoneyError(ErrorCode.NEGATIVE_AMOUNT, what)
    return minor
}

private fun equalShares(total: Minor, participants: List<UserId>): List<Owed> {
    if (participants.isEmpty()) throw MoneyError(ErrorCode.NO_PARTICIPANTS)
    assertUnique(participants)
    val parts = allocateInts(total, participants.map { 1 })
    return participants.mapIndexed { i, user -> Owed(user, parts[i]) }
}

/**
 * Itemized split (receipt split): each item is split between its claims by
 * weight; each extra is split in proportion to each person's item subtotal,
 * one extra at a time. People appear in order of first claim.
 */
fun splitItemized(currency: String, items: List<Item>, extras: List<Extra> = emptyList()): ItemizedResult {
    if (items.isEmpty()) throw MoneyError(ErrorCode.NO_PARTICIPANTS, "no items")
    val order = ArrayList<UserId>()
    val itemTotals = HashMap<UserId, Minor>()
    var subtotal = 0L
    items.forEachIndexed { index, item ->
        val amount = nonNegative(parseAmount(item.amount, currency), "item $index")
        if (item.claims.isEmpty()) throw MoneyError(ErrorCode.UNASSIGNED_ITEM, item.name ?: "item $index")
        assertUnique(item.claims.map { it.user })
        val parts = allocate(amount, item.claims.map { parseDecimal(it.weight ?: "1") })
        item.claims.forEachIndexed { i, claim ->
            if (claim.user !in itemTotals) {
                itemTotals[claim.user] = 0L
                order.add(claim.user)
            }
            itemTotals[claim.user] = itemTotals.getValue(claim.user) + parts[i]
        }
        subtotal += amount
    }
    val itemsOf = order.map { itemTotals.getValue(it) }
    val extrasOf = order.map { ArrayList<ExtraShare>() }
    val totals = itemsOf.toMutableList()
    var total = subtotal
    for (extra in extras) {
        var value: Minor = when {
            extra.amount != null -> nonNegative(parseAmount(extra.amount, currency), extra.kind.wire)
            extra.percent != null -> percentOf(subtotal, extra.percent)
            else -> throw MoneyError(ErrorCode.BAD_AMOUNT, "${extra.kind.wire} needs an amount or a percent")
        }
        if (extra.kind == ExtraKind.DISCOUNT) value = -value
        val parts = allocate(value, itemsOf.map { BigInteger.valueOf(it) })
        for (i in order.indices) {
            extrasOf[i].add(ExtraShare(extra.kind, parts[i]))
            totals[i] += parts[i]
        }
        total += value
    }
    val people = order.mapIndexed { i, user -> ItemizedBreakdown(user, itemsOf[i], extrasOf[i], totals[i]) }
    for (person in people) if (person.total < 0) throw MoneyError(ErrorCode.NEGATIVE_SHARE, person.user)
    return ItemizedResult(subtotal, total, people)
}

private fun owedFor(input: ExpenseInput, total: Minor?): Pair<Minor, List<Owed>> {
    val currency = input.currency
    fun need(): Minor = total ?: throw MoneyError(ErrorCode.BAD_AMOUNT, "total is required")
    return when (val split = input.split) {
        is SplitSpec.Equal -> need().let { it to equalShares(it, split.participants) }
        is SplitSpec.Reimbursement -> need().let { it to equalShares(it, split.participants) }
        is SplitSpec.Exact -> {
            val t = need()
            if (split.shares.isEmpty()) throw MoneyError(ErrorCode.NO_PARTICIPANTS)
            assertUnique(split.shares.map { it.user })
            val owed = split.shares.map { Owed(it.user, nonNegative(parseAmount(it.amount, currency), it.user)) }
            val sum = owed.sumOf { it.owed }
            if (sum != t) throw MoneyError(ErrorCode.SUM_MISMATCH, "shares add up to $sum, total is $t")
            t to owed
        }
        is SplitSpec.Percent -> {
            val t = need()
            if (split.shares.isEmpty()) throw MoneyError(ErrorCode.NO_PARTICIPANTS)
            assertUnique(split.shares.map { it.user })
            val weights = split.shares.map { parseDecimal(it.percent) }
            if (weights.fold(BigInteger.ZERO, BigInteger::add) != BigInteger.valueOf(1_000_000L)) {
                throw MoneyError(ErrorCode.PERCENT_TOTAL, "percentages must add up to 100")
            }
            val parts = allocate(t, weights)
            t to split.shares.mapIndexed { i, s -> Owed(s.user, parts[i]) }
        }
        is SplitSpec.Shares -> {
            val t = need()
            if (split.shares.isEmpty()) throw MoneyError(ErrorCode.NO_PARTICIPANTS)
            assertUnique(split.shares.map { it.user })
            val parts = allocate(t, split.shares.map { parseDecimal(it.shares) })
            t to split.shares.mapIndexed { i, s -> Owed(s.user, parts[i]) }
        }
        is SplitSpec.Adjustment -> {
            val t = need()
            if (split.shares.isEmpty()) throw MoneyError(ErrorCode.NO_PARTICIPANTS)
            assertUnique(split.shares.map { it.user })
            val adjustments = split.shares.map { nonNegative(parseAmount(it.adjustment, currency), it.user) }
            val adjusted = adjustments.sum()
            if (adjusted > t) throw MoneyError(ErrorCode.ADJUSTMENT_EXCEEDS_TOTAL)
            val rest = allocateInts(t - adjusted, split.shares.map { 1 })
            t to split.shares.mapIndexed { i, s -> Owed(s.user, adjustments[i] + rest[i]) }
        }
        is SplitSpec.Itemized -> {
            val result = splitItemized(currency, split.items, split.extras ?: emptyList())
            if (total != null && total != result.total) {
                throw MoneyError(ErrorCode.SUM_MISMATCH, "items add up to ${result.total}, total is $total")
            }
            result.total to result.people.map { Owed(it.user, it.total) }
        }
    }
}

/**
 * Turn an expense form into paid / owed / net lines. Every result satisfies
 * sum(paid) = sum(owed) = total, and sum(net) = 0.
 */
fun computeExpense(input: ExpenseInput): ExpenseResult {
    val currency = input.currency
    val given = input.total?.let { parseAmount(it, currency) }
    if (given != null && given <= 0) throw MoneyError(ErrorCode.BAD_AMOUNT, "total must be above zero")
    val (total, owed) = owedFor(input, given)
    if (total <= 0) throw MoneyError(ErrorCode.BAD_AMOUNT, "total must be above zero")
    val paid: List<Pair<UserId, Minor>> = when (val payers = input.payers) {
        Payers.OwnShare -> owed.map { it.user to it.owed }
        is Payers.Listed -> {
            if (payers.list.isEmpty()) throw MoneyError(ErrorCode.PAID_MISMATCH, "no payer")
            assertUnique(payers.list.map { it.user })
            val list = payers.list.map { it.user to nonNegative(parseAmount(it.amount, currency), it.user) }
            val sum = list.sumOf { it.second }
            if (sum != total) throw MoneyError(ErrorCode.PAID_MISMATCH, "payers add up to $sum, total is $total")
            list
        }
    }
    val sign = if (input.split is SplitSpec.Reimbursement) -1L else 1L
    val order = ArrayList<UserId>()
    val paidOf = HashMap<UserId, Minor>()
    val owedOf = HashMap<UserId, Minor>()
    for (o in owed) {
        if (o.user !in owedOf && o.user !in paidOf) order.add(o.user)
        paidOf[o.user] = 0L
        owedOf[o.user] = o.owed * sign
    }
    for ((user, amount) in paid) {
        if (user !in owedOf && user !in paidOf) {
            order.add(user)
            owedOf[user] = 0L
        }
        paidOf[user] = amount * sign
    }
    val lines = order.mapNotNull { user ->
        val p = paidOf[user] ?: 0L
        val o = owedOf[user] ?: 0L
        if (p == 0L && o == 0L) null else ExpenseLine(user, p, o, p - o)
    }
    return ExpenseResult(currency, total * sign, lines)
}

/** A recorded payment ("A paid B X") as expense lines. */
fun paymentLines(from: UserId, to: UserId, amount: Minor): List<ExpenseLine> {
    if (from == to) throw MoneyError(ErrorCode.DUPLICATE_USER, from)
    if (amount <= 0 || amount > MAX_SAFE_MINOR) throw MoneyError(ErrorCode.BAD_AMOUNT, "payment must be above zero")
    return listOf(ExpenseLine(from, amount, 0, amount), ExpenseLine(to, 0, amount, -amount))
}
