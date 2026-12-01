package io.opensplit.app.money

import java.math.BigInteger

/*
 * Money math for the Android app, ported from packages/core (TypeScript) and
 * apps/ios/MoneyCore (Swift). Every function gives the same result as the web
 * and iOS for the shared JSON test vectors in packages/test-vectors.
 *
 * Amounts are integer minor units (cents for USD, yen for JPY, fils for KWD),
 * kept inside JavaScript's safe integer range so every client can exchange
 * every value exactly. Products that could overflow a Long use BigInteger.
 */

/** Stable error codes, the same strings as packages/core/src/errors.ts. */
enum class ErrorCode(val code: String) {
    BAD_AMOUNT("bad_amount"),
    TOO_MANY_DECIMALS("too_many_decimals"),
    UNKNOWN_CURRENCY("unknown_currency"),
    UNSAFE_INTEGER("unsafe_integer"),
    NEGATIVE_AMOUNT("negative_amount"),
    NO_PARTICIPANTS("no_participants"),
    DUPLICATE_USER("duplicate_user"),
    SUM_MISMATCH("sum_mismatch"),
    PERCENT_TOTAL("percent_total"),
    ZERO_WEIGHTS("zero_weights"),
    ADJUSTMENT_EXCEEDS_TOTAL("adjustment_exceeds_total"),
    NEGATIVE_SHARE("negative_share"),
    UNASSIGNED_ITEM("unassigned_item"),
    PAID_MISMATCH("paid_mismatch"),
    UNBALANCED("unbalanced"),
    BAD_DATE("bad_date"),
}

class MoneyError(val code: ErrorCode, val detail: String? = null) :
    Exception(if (detail == null) code.code else "${code.code}: $detail")

typealias Minor = Long
typealias UserId = String

/** Number.MAX_SAFE_INTEGER. */
const val MAX_SAFE_MINOR: Minor = 9_007_199_254_740_991L
private val MAX_SAFE_BIG: BigInteger = BigInteger.valueOf(MAX_SAFE_MINOR)

internal fun assertMinor(value: Minor, what: String = "amount") {
    if (value > MAX_SAFE_MINOR || value < -MAX_SAFE_MINOR) {
        throw MoneyError(ErrorCode.BAD_AMOUNT, "$what must be a safe integer, got $value")
    }
}

internal fun toSafe(value: BigInteger): Minor {
    if (value > MAX_SAFE_BIG || value < MAX_SAFE_BIG.negate()) throw MoneyError(ErrorCode.UNSAFE_INTEGER, value.toString())
    return value.toLong()
}

/** JavaScript's String.prototype.trim() for the inputs we see. */
internal fun jsTrim(text: String): String = text.trim()

// ---------------------------------------------------------------- currencies

/** An ISO 4217 currency (BTC is the one non-ISO code). */
data class Currency(val code: String, val exponent: Int, val symbol: String)

private val exponent0 = setOf(
    "BIF", "BYR", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF",
    "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
)
private val exponent3 = setOf("BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND")
private val exponentOther = mapOf("BTC" to 8)

private val table = listOf(
    "AED" to "DH", "AFN" to "Afs", "ALL" to "L", "AMD" to "AMD", "ANG" to "NAf",
    "AOA" to "Kz", "ARS" to "$", "AUD" to "$", "AWG" to "Afl.", "AZN" to "m.",
    "BAM" to "KM", "BBD" to "$", "BDT" to "Tk", "BGN" to "BGN", "BHD" to "BD",
    "BIF" to "FBu", "BND" to "B$", "BOB" to "Bs.", "BRL" to "R$", "BTC" to "฿",
    "BTN" to "Nu.", "BWP" to "P", "BYN" to "Br", "BYR" to "BYR", "BZD" to "BZ$",
    "CAD" to "$", "CDF" to "FC", "CHF" to "Fr.", "CLP" to "$", "CMG" to "CMg",
    "CNY" to "¥", "COP" to "$", "CRC" to "₡", "CUC" to "CUC$", "CUP" to "$",
    "CVE" to "$", "CZK" to "Kč", "DJF" to "Fdj", "DKK" to "kr", "DOP" to "$",
    "DZD" to "DA", "EGP" to "E£", "ETB" to "Br", "EUR" to "€", "FJD" to "$",
    "GBP" to "£", "GEL" to "GEL", "GHS" to "GH₵", "GMD" to "D", "GNF" to "FG",
    "GTQ" to "Q", "GYD" to "G$", "HKD" to "$", "HNL" to "L", "HRK" to "HRK",
    "HTG" to "G", "HUF" to "Ft", "IDR" to "Rp", "ILS" to "₪", "INR" to "₹",
    "IQD" to "IQD", "IRR" to "IRR", "ISK" to "kr", "JMD" to "J$", "JOD" to "JOD",
    "JPY" to "¥", "KES" to "KSh", "KGS" to "KGS", "KHR" to "៛", "KMF" to "CF",
    "KRW" to "₩", "KWD" to "KWD", "KYD" to "CI$", "KZT" to "₸", "LAK" to "₭",
    "LBP" to "ل.ل", "LKR" to "Rs.", "LTL" to "Lt", "LYD" to "LD", "MAD" to "MAD",
    "MDL" to "MDL", "MGA" to "Ar", "MKD" to "ден", "MMK" to "K", "MNT" to "₮",
    "MOP" to "MOP$", "MRU" to "MU", "MUR" to "₨", "MVR" to "MVR", "MWK" to "K",
    "MXN" to "$", "MYR" to "RM", "MZN" to "MT", "NAD" to "$", "NGN" to "₦",
    "NIO" to "C$", "NOK" to "kr", "NPR" to "Rs.", "NZD" to "$", "OMR" to "OMR",
    "PAB" to "B/.", "PEN" to "S/.", "PGK" to "K", "PHP" to "₱", "PKR" to "Rs",
    "PLN" to "zł", "PYG" to "₲", "QAR" to "QR", "RON" to "RON", "RSD" to "RSD",
    "RUB" to "₽", "RWF" to "FRw", "SAR" to "SR", "SBD" to "SI$", "SCR" to "SR",
    "SDG" to "SDG", "SEK" to "kr", "SGD" to "$", "SLE" to "Le", "SLL" to "SLL",
    "SRD" to "$", "STD" to "Db", "STN" to "nDb", "SYP" to "£S", "SZL" to "E",
    "THB" to "฿", "TJS" to "TJS", "TMT" to "T", "TND" to "DT", "TOP" to "T$",
    "TRY" to "TL", "TTD" to "TT$", "TWD" to "NT$", "TZS" to "TZS", "UAH" to "₴",
    "UGX" to "USh", "USD" to "$", "UYU" to "$", "UZS" to "UZS", "VEF" to "Bs",
    "VND" to "₫", "VUV" to "Vt", "WST" to "WS$", "XAF" to "CFA", "XCD" to "EC$",
    "XCG" to "Cg", "XOF" to "CFA", "XPF" to "F", "YER" to "YER", "ZAR" to "R",
    "ZMW" to "ZMW", "ZWG" to "ZWG", "ZWL" to "Z$",
)

private fun exponentFor(code: String): Int = exponentOther[code] ?: when (code) {
    in exponent0 -> 0
    in exponent3 -> 3
    else -> 2
}

val currencies: List<Currency> = table.map { (code, symbol) -> Currency(code, exponentFor(code), symbol) }
private val byCode: Map<String, Currency> = currencies.associateBy { it.code }

fun isCurrency(code: String): Boolean = code in byCode
fun getCurrency(code: String): Currency = byCode[code] ?: throw MoneyError(ErrorCode.UNKNOWN_CURRENCY, code)
fun currencyExponent(code: String): Int = getCurrency(code).exponent

// ---------------------------------------------------------------- amounts

private fun isDigits(text: String): Boolean = text.isNotEmpty() && text.all { it in '0'..'9' }

/** "12.34" -> ("12", "34"); "12" -> ("12", ""); "5.", ".5", "1,0" -> null. */
private fun decimalParts(text: String): Pair<String, String>? {
    val dot = text.indexOf('.')
    if (dot >= 0) {
        val whole = text.substring(0, dot)
        val fraction = text.substring(dot + 1)
        if (!isDigits(whole) || !isDigits(fraction)) return null
        return whole to fraction
    }
    if (!isDigits(text)) return null
    return text to ""
}

/**
 * Parse a plain decimal string ("12.34", "-3.5", "1000") into minor units. No
 * thousands separators and no symbols. More decimals than the currency allows
 * is an error, never a silent round.
 */
fun parseAmount(text: String, currency: String): Minor {
    val exponent = currencyExponent(currency)
    var body = jsTrim(text)
    var negative = false
    if (body.startsWith("-")) {
        negative = true
        body = body.substring(1)
    }
    val (whole, fraction) = decimalParts(body) ?: throw MoneyError(ErrorCode.BAD_AMOUNT, text)
    if (fraction.length > exponent) {
        throw MoneyError(ErrorCode.TOO_MANY_DECIMALS, "$text has more than $exponent decimals for $currency")
    }
    val value = BigInteger(whole + fraction + "0".repeat(exponent - fraction.length))
    return toSafe(if (negative) value.negate() else value)
}

/** Minor units as a plain decimal string ("12.34", "-0.05", "1234" for JPY). */
fun formatAmount(minor: Minor, currency: String): String {
    assertMinor(minor)
    val exponent = currencyExponent(currency)
    val negative = minor < 0
    val digits = kotlin.math.abs(minor).toString()
    if (exponent == 0) return (if (negative) "-" else "") + digits
    val padded = "0".repeat(maxOf(0, exponent + 1 - digits.length)) + digits
    val split = padded.length - exponent
    return (if (negative) "-" else "") + padded.substring(0, split) + "." + padded.substring(split)
}

/** Decimals used for percentages and share weights ("33.3333" -> 333333). */
const val DECIMAL_SCALE = 4
private val HUNDRED_PERCENT: BigInteger = BigInteger.valueOf(100L * 10_000L)

/** Parse a non-negative decimal ("1.5", "33.3333") into an integer at DECIMAL_SCALE. */
fun parseDecimal(text: String): BigInteger {
    val trimmed = jsTrim(text)
    if (trimmed.startsWith("-")) throw MoneyError(ErrorCode.NEGATIVE_AMOUNT, text)
    val (whole, fraction) = decimalParts(trimmed) ?: throw MoneyError(ErrorCode.BAD_AMOUNT, text)
    if (fraction.length > DECIMAL_SCALE) {
        throw MoneyError(ErrorCode.TOO_MANY_DECIMALS, "$text has more than $DECIMAL_SCALE decimals")
    }
    return BigInteger(whole + fraction + "0".repeat(DECIMAL_SCALE - fraction.length))
}

/** `percent`% of `amount`, rounded half away from zero ("tax 8.875%"). */
fun percentOf(amount: Minor, percent: String): Minor {
    assertMinor(amount)
    val product = BigInteger.valueOf(amount).multiply(parseDecimal(percent))
    val quotient = product.divide(HUNDRED_PERCENT)
    val remainder = product.rem(HUNDRED_PERCENT)
    if (remainder.abs().shiftLeft(1) >= HUNDRED_PERCENT) {
        return toSafe(quotient.add(if (product.signum() < 0) BigInteger.ONE.negate() else BigInteger.ONE))
    }
    return toSafe(quotient)
}

/**
 * Split `total` minor units in proportion to `weights`, so the parts are
 * integers that add up to exactly `total`.
 *
 * Largest remainder: every part gets floor(total * w / W); the units left over
 * go one each to the parts with the largest remainder, ties to the earlier
 * index. A negative total is split as its absolute value, then negated.
 */
fun allocate(total: Minor, weights: List<BigInteger>): List<Minor> {
    assertMinor(total, "total")
    if (weights.isEmpty()) throw MoneyError(ErrorCode.NO_PARTICIPANTS)
    var weightSum = BigInteger.ZERO
    for (weight in weights) {
        if (weight.signum() < 0) throw MoneyError(ErrorCode.NEGATIVE_AMOUNT, "weight below zero")
        weightSum = weightSum.add(weight)
    }
    if (weightSum.signum() == 0) throw MoneyError(ErrorCode.ZERO_WEIGHTS)
    val negative = total < 0
    val absolute = BigInteger.valueOf(total).abs()
    val parts = ArrayList<BigInteger>(weights.size)
    val remainders = ArrayList<BigInteger>(weights.size)
    var given = BigInteger.ZERO
    for (weight in weights) {
        val product = absolute.multiply(weight)
        val (part, remainder) = product.divideAndRemainder(weightSum).let { it[0] to it[1] }
        parts.add(part)
        remainders.add(remainder)
        given = given.add(part)
    }
    val left = absolute.subtract(given).toInt()
    val order = weights.indices.sortedWith { i, j ->
        val c = remainders[j].compareTo(remainders[i])
        if (c != 0) c else i.compareTo(j)
    }
    for (k in 0 until left) parts[order[k]] = parts[order[k]].add(BigInteger.ONE)
    return parts.map { toSafe(if (negative) it.negate() else it) }
}

/** [allocate] with plain integer weights. */
fun allocateInts(total: Minor, weights: List<Int>): List<Minor> = allocate(total, weights.map { BigInteger.valueOf(it.toLong()) })
