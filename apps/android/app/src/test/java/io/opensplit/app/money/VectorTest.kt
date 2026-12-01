package io.opensplit.app.money

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

/**
 * Runs the shared JSON test vectors (packages/test-vectors/vectors), the same
 * files the web (packages/core) and iOS (MoneyCore) run. If Android ever
 * disagrees with them about a cent, one of these fails.
 */
class VectorTest {
    private val dir = File(System.getProperty("vectorsDir") ?: "../../../packages/test-vectors/vectors")

    private fun load(name: String): JsonObject = Json.parseToJsonElement(File(dir, name).readText()).jsonObject

    private fun JsonObject.str(key: String) = getValue(key).jsonPrimitive.content
    private fun JsonObject.optStr(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.cases(key: String) = getValue(key).jsonArray.map { it.jsonObject }

    /** Check that `run` returns `expect`, or throws a MoneyError with code `error`. */
    private fun <T> check(name: String, expect: T?, error: String?, run: () -> T) {
        if (error != null) {
            try {
                val value = run()
                fail("$name: expected error $error, got $value")
            } catch (thrown: MoneyError) {
                assertEquals(name, error, thrown.code.code)
            }
            return
        }
        try {
            assertEquals(name, expect, run())
        } catch (thrown: MoneyError) {
            fail("$name: threw $thrown")
        }
    }

    @Test
    fun money() {
        val file = load("money.json")
        val parse = file.cases("parse")
        assertTrue(parse.isNotEmpty())
        for (c in parse) {
            check("parse: ${c.str("name")}", (c["expect"] as? JsonPrimitive)?.long, c.optStr("error")) { parseAmount(c.str("text"), c.str("currency")) }
        }
        for (c in file.cases("format")) {
            val minor = c.getValue("minor").jsonPrimitive.long
            check("format: $minor ${c.str("currency")}", c.str("expect"), null) { formatAmount(minor, c.str("currency")) }
        }
        for (c in file.cases("percentOf")) {
            check("percentOf: ${c.str("name")}", c.getValue("expect").jsonPrimitive.long, null) {
                percentOf(c.getValue("amount").jsonPrimitive.long, c.str("percent"))
            }
        }
    }

    @Test
    fun allocate() {
        val cases = load("allocate.json").cases("cases")
        assertTrue(cases.isNotEmpty())
        for (c in cases) {
            val expect = c["expect"]?.jsonArray?.map { it.jsonPrimitive.long }
            check(c.str("name"), expect, c.optStr("error")) {
                allocateInts(c.getValue("total").jsonPrimitive.long, c.getValue("weights").jsonArray.map { it.jsonPrimitive.int })
            }
        }
    }

    private data class Expected(val total: Long, val lines: List<ExpenseLine>)

    @Test
    fun expenses() {
        val cases = load("expenses.json").cases("cases")
        assertTrue(cases.isNotEmpty())
        cases.forEachIndexed { i, c ->
            val expect = c["expect"]?.jsonObject?.let { e ->
                Expected(e.getValue("total").jsonPrimitive.long, e.getValue("lines").jsonArray.map { expenseLineFrom(it) })
            }
            check(c.optStr("name") ?: "case $i", expect, c.optStr("error")) {
                val result = computeExpense(expenseInputFrom(c.getValue("input")))
                Expected(result.total, result.lines)
            }
        }
    }

    @Test
    fun itemized() {
        val cases = load("itemized.json").cases("cases")
        assertTrue(cases.isNotEmpty())
        for (c in cases) {
            check(c.str("name"), c["expect"]?.let { itemizedResultFrom(it) }, c.optStr("error")) {
                splitItemized(c.str("currency"), c.getValue("items").jsonArray.map { itemFrom(it) }, c.getValue("extras").jsonArray.map { extraFrom(it) })
            }
        }
    }

    @Test
    fun balances() {
        val file = load("balances.json")
        for (c in file.cases("net")) {
            check("net: ${c.str("name")}", c["expect"]?.jsonArray?.map { balanceFrom(it) }, c.optStr("error")) {
                netBalances(c.getValue("entries").jsonArray.map { ledgerEntryFrom(it) })
            }
        }
        for (c in file.cases("pairwise")) {
            assertEquals(
                "pairwise: ${c.str("name")}",
                c.getValue("expect").jsonArray.map { transferFrom(it) },
                pairwiseDebts(c.getValue("entries").jsonArray.map { ledgerEntryFrom(it) }),
            )
        }
        for (c in file.cases("simplify")) {
            check("simplify: ${c.str("name")}", c["expect"]?.jsonArray?.map { transferFrom(it) }, c.optStr("error")) {
                simplifyDebts(c.getValue("balances").jsonArray.map { balanceFrom(it) })
            }
        }
    }

    @Test
    fun recurrence() {
        val file = load("recurrence.json")
        for (c in file.cases("occurrence")) {
            check("occurrence: ${c.str("name")}", c.optStr("expect"), c.optStr("error")) {
                occurrence(c.str("start"), Repeat.of(c.str("repeat")), c.getValue("n").jsonPrimitive.int)
            }
        }
        for (c in file.cases("between")) {
            check("between: ${c.str("name")}", c.getValue("expect").jsonArray.map { it.jsonPrimitive.content }, null) {
                occurrencesBetween(c.str("start"), Repeat.of(c.str("repeat")), c.str("after"), c.str("until"))
            }
        }
    }

    @Test
    fun csv() {
        val file = load("csv.json")
        for (c in file.cases("field")) {
            val raw = (c["raw"] as? JsonPrimitive)?.booleanOrNull ?: false
            assertEquals("field: ${c.str("name")}", c.str("expect"), csvField(c.str("value"), raw))
        }
        for (c in file.cases("export")) {
            check("export: ${c.str("name")}", c.str("expect"), null) {
                exportCsv(c.getValue("people").jsonArray.map { it.jsonPrimitive.content }, c.getValue("rows").jsonArray.map { exportRowFrom(it) })
            }
        }
    }

    @Test
    fun everySplitBalances() {
        val people = listOf("a", "b", "c", "d")
        for (total in listOf("0.01", "1.00", "10.00", "99.99", "1000.03")) {
            val splits = listOf(
                SplitSpec.Equal(people),
                SplitSpec.Shares(people.mapIndexed { i, p -> UserShares(p, (i + 1).toString()) }),
                SplitSpec.Percent(listOf(UserPercent("a", "33.3333"), UserPercent("b", "33.3333"), UserPercent("c", "33.3334"))),
            )
            for (split in splits) {
                val result = computeExpense(ExpenseInput("USD", total, Payers.Listed(listOf(UserAmount("a", total))), split))
                assertEquals(0L, result.lines.sumOf { it.net })
                assertEquals(result.total, result.lines.sumOf { it.owed })
                assertEquals(result.total, result.lines.sumOf { it.paid })
            }
        }
    }

    @Suppress("unused")
    private fun JsonElement.asLong() = jsonPrimitive.long
}
