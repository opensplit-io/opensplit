package io.opensplit.app.money

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put

/*
 * The JSON shapes of packages/core's types: an expense's `input` from the API,
 * the body the app sends, and the shared test vectors.
 */

private fun JsonElement.obj(): JsonObject = jsonObject
private fun JsonObject.str(key: String): String = getValue(key).jsonPrimitive.content
private fun JsonObject.optStr(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
private fun JsonObject.list(key: String): List<JsonElement> = this[key]?.jsonArray ?: emptyList()

fun expenseInputFrom(json: JsonElement): ExpenseInput {
    val o = json.obj()
    val payersJson = o.getValue("payers")
    val payers = if (payersJson is JsonPrimitive && payersJson.content == "own_share") {
        Payers.OwnShare
    } else {
        Payers.Listed(payersJson.jsonArray.map { UserAmount(it.obj().str("user"), it.obj().str("amount")) })
    }
    return ExpenseInput(o.str("currency"), o.optStr("total"), payers, splitFrom(o.getValue("split")))
}

fun splitFrom(json: JsonElement): SplitSpec {
    val o = json.obj()
    fun ids() = o.list("participants").map { it.jsonPrimitive.content }
    fun shares() = o.list("shares").map { it.obj() }
    return when (val kind = o.str("kind")) {
        "equal" -> SplitSpec.Equal(ids())
        "reimbursement" -> SplitSpec.Reimbursement(ids())
        "exact" -> SplitSpec.Exact(shares().map { UserAmount(it.str("user"), it.str("amount")) })
        "percent" -> SplitSpec.Percent(shares().map { UserPercent(it.str("user"), it.str("percent")) })
        "shares" -> SplitSpec.Shares(shares().map { UserShares(it.str("user"), it.str("shares")) })
        "adjustment" -> SplitSpec.Adjustment(shares().map { UserAdjustment(it.str("user"), it.str("adjustment")) })
        "itemized" -> SplitSpec.Itemized(
            o.list("items").map { itemFrom(it) },
            o["extras"]?.takeIf { it !is JsonNull }?.jsonArray?.map { extraFrom(it) },
        )
        else -> throw IllegalArgumentException("unknown split kind $kind")
    }
}

fun itemFrom(json: JsonElement): Item {
    val o = json.obj()
    return Item(
        o.optStr("name"),
        o.str("amount"),
        o.list("claims").map { ItemClaim(it.obj().str("user"), it.obj().optStr("weight")) },
    )
}

fun extraFrom(json: JsonElement): Extra {
    val o = json.obj()
    return Extra(ExtraKind.of(o.str("kind")), o.optStr("amount"), o.optStr("percent"))
}

fun ExpenseInput.toJson(): JsonObject = buildJsonObject {
    put("currency", currency)
    if (total != null) put("total", total)
    put("payers", when (val p = payers) {
        Payers.OwnShare -> JsonPrimitive("own_share")
        is Payers.Listed -> buildJsonArray { p.list.forEach { add(buildJsonObject { put("user", it.user); put("amount", it.amount) }) } }
    })
    put("split", split.toJson())
}

fun SplitSpec.toJson(): JsonObject = buildJsonObject {
    put("kind", kind)
    fun users(list: List<String>) = JsonArray(list.map { JsonPrimitive(it) })
    when (val s = this@toJson) {
        is SplitSpec.Equal -> put("participants", users(s.participants))
        is SplitSpec.Reimbursement -> put("participants", users(s.participants))
        is SplitSpec.Exact -> put("shares", JsonArray(s.shares.map { buildJsonObject { put("user", it.user); put("amount", it.amount) } }))
        is SplitSpec.Percent -> put("shares", JsonArray(s.shares.map { buildJsonObject { put("user", it.user); put("percent", it.percent) } }))
        is SplitSpec.Shares -> put("shares", JsonArray(s.shares.map { buildJsonObject { put("user", it.user); put("shares", it.shares) } }))
        is SplitSpec.Adjustment -> put("shares", JsonArray(s.shares.map { buildJsonObject { put("user", it.user); put("adjustment", it.adjustment) } }))
        is SplitSpec.Itemized -> {
            put("items", JsonArray(s.items.map { item ->
                buildJsonObject {
                    if (item.name != null) put("name", item.name)
                    put("amount", item.amount)
                    put("claims", JsonArray(item.claims.map { c -> buildJsonObject { put("user", c.user); if (c.weight != null) put("weight", c.weight) } }))
                }
            }))
            s.extras?.let { extras ->
                put("extras", JsonArray(extras.map { e ->
                    buildJsonObject {
                        put("kind", e.kind.wire)
                        if (e.amount != null) put("amount", e.amount)
                        if (e.percent != null) put("percent", e.percent)
                    }
                }))
            }
        }
    }
}

fun expenseLineFrom(json: JsonElement): ExpenseLine {
    val o = json.obj()
    return ExpenseLine(o.str("user"), o.getValue("paid").jsonPrimitive.long, o.getValue("owed").jsonPrimitive.long, o.getValue("net").jsonPrimitive.long)
}

fun ledgerEntryFrom(json: JsonElement): LedgerEntry {
    val o = json.obj()
    return LedgerEntry(o.str("currency"), o.list("lines").map { expenseLineFrom(it) })
}

fun balanceFrom(json: JsonElement): Balance {
    val o = json.obj()
    return Balance(o.str("user"), o.str("currency"), o.getValue("net").jsonPrimitive.long)
}

fun transferFrom(json: JsonElement): Transfer {
    val o = json.obj()
    return Transfer(o.str("from"), o.str("to"), o.str("currency"), o.getValue("amount").jsonPrimitive.long)
}

fun itemizedResultFrom(json: JsonElement): ItemizedResult {
    val o = json.obj()
    return ItemizedResult(
        o.getValue("subtotal").jsonPrimitive.long,
        o.getValue("total").jsonPrimitive.long,
        o.list("people").map { p ->
            val po = p.obj()
            ItemizedBreakdown(
                po.str("user"),
                po.getValue("items").jsonPrimitive.long,
                po.list("extras").map { ExtraShare(ExtraKind.of(it.obj().str("kind")), it.obj().getValue("amount").jsonPrimitive.long) },
                po.getValue("total").jsonPrimitive.long,
            )
        },
    )
}

fun exportRowFrom(json: JsonElement): ExportRow {
    val o = json.obj()
    return ExportRow(
        o.str("date"), o.str("description"), o.str("category"), o.str("currency"),
        o.getValue("cost").jsonPrimitive.long, o.list("nets").map { it.jsonPrimitive.long },
    )
}
