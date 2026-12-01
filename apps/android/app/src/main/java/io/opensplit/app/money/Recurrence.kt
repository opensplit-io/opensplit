package io.opensplit.app.money

/*
 * Repeating expenses, ported from packages/core/src/recurrence.ts. Dates are
 * calendar days ("YYYY-MM-DD") with no time zone: the day the person picked.
 */

enum class Repeat(val wire: String) {
    ONCE("once"), WEEKLY("weekly"), FORTNIGHTLY("fortnightly"), MONTHLY("monthly"), YEARLY("yearly");

    companion object {
        fun of(wire: String): Repeat = entries.firstOrNull { it.wire == wire } ?: throw MoneyError(ErrorCode.BAD_DATE, "repeat $wire")
    }
}

internal data class Ymd(val y: Int, val m: Int, val d: Int)

private fun isLeap(y: Int) = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0

internal fun daysInMonth(y: Int, m: Int): Int = when (m) {
    2 -> if (isLeap(y)) 29 else 28
    4, 6, 9, 11 -> 30
    else -> 31
}

internal fun parseDate(text: String): Ymd {
    val bytes = text.toByteArray(Charsets.UTF_8)
    fun digits(range: IntRange): Int? {
        var value = 0
        for (i in range) {
            val b = bytes[i].toInt()
            if (b < 48 || b > 57) return null
            value = value * 10 + (b - 48)
        }
        return value
    }
    if (bytes.size != 10 || bytes[4].toInt() != 45 || bytes[7].toInt() != 45) throw MoneyError(ErrorCode.BAD_DATE, text)
    val y = digits(0..3) ?: throw MoneyError(ErrorCode.BAD_DATE, text)
    val m = digits(5..6) ?: throw MoneyError(ErrorCode.BAD_DATE, text)
    val d = digits(8..9) ?: throw MoneyError(ErrorCode.BAD_DATE, text)
    if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) throw MoneyError(ErrorCode.BAD_DATE, text)
    return Ymd(y, m, d)
}

internal fun formatDate(date: Ymd): String =
    date.y.toString().padStart(4, '0') + "-" + date.m.toString().padStart(2, '0') + "-" + date.d.toString().padStart(2, '0')

/** Days since 1970-01-01 (Howard Hinnant's civil calendar algorithms). */
private fun daysFromCivil(date: Ymd): Int {
    val y = if (date.m <= 2) date.y - 1 else date.y
    val era = (if (y >= 0) y else y - 399) / 400
    val yoe = y - era * 400
    val mp = (date.m + 9) % 12
    val doy = (153 * mp + 2) / 5 + date.d - 1
    val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146_097 + doe - 719_468
}

private fun civilFromDays(days: Int): Ymd {
    val z = days + 719_468
    val era = (if (z >= 0) z else z - 146_096) / 146_097
    val doe = z - era * 146_097
    val yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
    val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    val mp = (5 * doy + 2) / 153
    val d = doy - (153 * mp + 2) / 5 + 1
    val m = if (mp < 10) mp + 3 else mp - 9
    return Ymd(yoe + era * 400 + (if (m <= 2) 1 else 0), m, d)
}

private fun addDays(date: Ymd, days: Int): Ymd = civilFromDays(daysFromCivil(date) + days)

/**
 * The n-th occurrence of a repeating expense (n = 0 is the start date).
 * Monthly and yearly repeats stay on the start day and clamp to the last day of
 * shorter months: Jan 31 -> Feb 28 (or 29) -> Mar 31.
 */
fun occurrence(start: String, repeat: Repeat, n: Int): String {
    if (n < 0) throw MoneyError(ErrorCode.BAD_DATE, "occurrence $n")
    val s = parseDate(start)
    if (n == 0) return formatDate(s)
    return when (repeat) {
        Repeat.ONCE -> throw MoneyError(ErrorCode.BAD_DATE, "a one-time expense has no next date")
        Repeat.WEEKLY -> formatDate(addDays(s, 7 * n))
        Repeat.FORTNIGHTLY -> formatDate(addDays(s, 14 * n))
        Repeat.MONTHLY -> {
            val index = s.m - 1 + n
            val y = s.y + index / 12
            val m = index % 12 + 1
            formatDate(Ymd(y, m, minOf(s.d, daysInMonth(y, m))))
        }
        Repeat.YEARLY -> {
            val y = s.y + n
            formatDate(Ymd(y, s.m, minOf(s.d, daysInMonth(y, s.m))))
        }
    }
}

/** All occurrences after `after` (exclusive) up to and including `until`. */
fun occurrencesBetween(start: String, repeat: Repeat, after: String, until: String, limit: Int = 1000): List<String> {
    parseDate(after)
    parseDate(until)
    val out = ArrayList<String>()
    if (repeat == Repeat.ONCE) {
        if (start > after && start <= until) out.add(start)
        return out
    }
    for (n in 0 until limit) {
        val date = occurrence(start, repeat, n)
        if (date > until) break
        if (date > after) out.add(date)
    }
    return out
}
