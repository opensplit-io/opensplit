package io.opensplit.app.ui.screens

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.opensplit.app.core.Api
import io.opensplit.app.core.AppState
import io.opensplit.app.core.ApiError
import io.opensplit.app.core.Categories
import io.opensplit.app.core.ErrorText
import io.opensplit.app.core.ErrorText.FormField
import io.opensplit.app.core.Expense
import io.opensplit.app.core.Format
import io.opensplit.app.core.InviteInfo
import io.opensplit.app.core.PaymentLinks
import io.opensplit.app.core.SettleDraft
import io.opensplit.app.core.SplitGroup
import io.opensplit.app.core.Tab
import io.opensplit.app.core.User
import io.opensplit.app.core.lowerYou
import io.opensplit.app.core.newClientId
import io.opensplit.app.money.ExpenseInput
import io.opensplit.app.money.ExpenseResult
import io.opensplit.app.money.Payers
import io.opensplit.app.money.SplitSpec
import io.opensplit.app.money.UserAdjustment
import io.opensplit.app.money.UserAmount
import io.opensplit.app.money.UserPercent
import io.opensplit.app.money.UserShares
import io.opensplit.app.money.computeExpense
import io.opensplit.app.money.expenseInputFrom
import io.opensplit.app.money.formatAmount
import io.opensplit.app.money.parseAmount
import io.opensplit.app.money.parseDecimal
import io.opensplit.app.money.toJson
import io.opensplit.app.ui.AmountEntry
import io.opensplit.app.ui.Avatar
import io.opensplit.app.ui.BananaButton
import io.opensplit.app.ui.BananaSwitch
import io.opensplit.app.ui.CurrencyDialog
import io.opensplit.app.ui.DateRow
import io.opensplit.app.ui.EmptyState
import io.opensplit.app.ui.ErrorNote
import io.opensplit.app.ui.GhostButton
import io.opensplit.app.ui.Hairline
import io.opensplit.app.ui.InlineField
import io.opensplit.app.ui.ListRow
import io.opensplit.app.ui.Loading
import io.opensplit.app.ui.MenuPicker
import io.opensplit.app.ui.NumberBox
import io.opensplit.app.ui.Palette
import io.opensplit.app.ui.Panel
import io.opensplit.app.ui.RowSubtitle
import io.opensplit.app.ui.RowTitle
import io.opensplit.app.ui.Segmented
import io.opensplit.app.ui.SheetScaffold
import io.opensplit.app.ui.TabularNumbers
import io.opensplit.app.ui.groupIcon
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate

enum class SplitKind(val wire: String, val label: String, val short: String, val hint: String) {
    EQUAL("equal", "Equally", "=", "Everyone switched on pays the same. Leftover cents go to the first people."),
    EXACT("exact", "Exact amounts", "1.23", "Type what each person owes. The amounts must add up to the total."),
    PERCENT("percent", "Percentages", "%", "The percentages must add up to 100%."),
    SHARES("shares", "Shares", "Shares", "For example 2 shares for a couple and 1 for a single person."),
    ADJUSTMENT("adjustment", "Adjustments", "+/−", "Type what each person pays on top. The rest is split equally."),
}

private val repeats = listOf("once" to "Does not repeat", "weekly" to "Every week", "fortnightly" to "Every 2 weeks", "monthly" to "Every month", "yearly" to "Every year")

/**
 * Add or edit an expense. The split preview is computed on the phone with the
 * same money math as the server, the web and iOS.
 */
@Composable
fun ExpenseFormSheet(app: AppState, startGroupId: String?, friendId: String?, existing: Expense?, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    val fixedGroup = startGroupId != null || friendId != null || existing != null
    val meId = app.me?.id ?: ""

    var groupId by remember { mutableStateOf(startGroupId) }
    var group by remember { mutableStateOf<SplitGroup?>(null) }
    val friendIds = remember { mutableStateListOf<String>().apply { friendId?.let { add(it) } } }
    var description by remember { mutableStateOf("") }
    var amount by remember { mutableStateOf("") }
    var currency by remember { mutableStateOf(app.me?.defaultCurrency ?: "USD") }
    var date by remember { mutableStateOf(LocalDate.now()) }
    var category by remember { mutableStateOf("general") }
    var categoryTouched by remember { mutableStateOf(false) }
    var notes by remember { mutableStateOf("") }
    var repeatKind by remember { mutableStateOf("once") }
    var splitKind by remember { mutableStateOf(SplitKind.EQUAL) }
    /** For "equally": who is out. Everyone else is in. */
    val excluded = remember { mutableStateListOf<String>() }
    /** "kind:userId" -> text, for the other split kinds. */
    val values = remember { mutableStateMapOf<String, String>() }
    /** A user id, or "multiple". */
    var payer by remember { mutableStateOf(meId) }
    val payerAmounts = remember { mutableStateMapOf<String, String>() }
    /** The split of an expense made on the web or from a receipt: kept as it is. */
    var lockedInput by remember { mutableStateOf<ExpenseInput?>(null) }
    var saving by remember { mutableStateOf(false) }
    /** True after the first Save that failed: from then on, field errors show live. */
    var attempted by remember { mutableStateOf(false) }
    /** An error the server sent back, kept until the next Save. */
    var serverError by remember { mutableStateOf<Pair<FormField?, String>?>(null) }
    /** Where to scroll after a failed Save; null is the top of the form. */
    var revealTarget by remember { mutableStateOf<FormField?>(null) }
    /** Goes up by one on each failed Save: runs the scroll, the shake and the haptic. */
    var shakeCount by remember { mutableIntStateOf(0) }
    val mainRequester = remember { BringIntoViewRequester() }
    val peopleRequester = remember { BringIntoViewRequester() }
    val payerRequester = remember { BringIntoViewRequester() }
    val splitRequester = remember { BringIntoViewRequester() }
    val topRequester = remember { BringIntoViewRequester() }
    val haptics = LocalHapticFeedback.current
    val clientId = remember { newClientId() }
    var ready by remember { mutableStateOf(false) }
    var pickCategory by remember { mutableStateOf(false) }

    val people: List<User> = run {
        val g = group
        if (g != null) {
            val inExpense = existing?.shares?.map { it.userId }?.toSet() ?: emptySet()
            g.members.map { it.user } + g.formerMembers.filter { it.id in inExpense }.map { it.user }
        } else {
            val me = app.me
            if (me == null) emptyList()
            else listOf(me.asUser()) + friendIds.sorted().map { id -> app.friends.firstOrNull { it.id == id }?.user ?: User(id, app.name(id)) }
        }
    }

    fun name(id: String) = if (id == meId) "You" else (people.firstOrNull { it.id == id }?.name ?: app.name(id))

    fun value(id: String): String = Format.cleanAmount(values["${splitKind.wire}:$id"] ?: "").ifEmpty { "0" }

    fun buildInput(): ExpenseInput {
        lockedInput?.let { return it }
        val total = Format.cleanAmount(amount)
        val ids = people.map { it.id }
        val split: SplitSpec = when (splitKind) {
            SplitKind.EQUAL -> SplitSpec.Equal(ids.filter { it !in excluded })
            SplitKind.EXACT -> SplitSpec.Exact(ids.filter { runCatching { parseAmount(value(it), currency) }.getOrNull() != 0L }.map { UserAmount(it, value(it)) })
            SplitKind.PERCENT -> SplitSpec.Percent(ids.filter { runCatching { parseDecimal(value(it)).signum() }.getOrNull() != 0 }.map { UserPercent(it, value(it)) })
            SplitKind.SHARES -> SplitSpec.Shares(ids.filter { runCatching { parseDecimal(value(it)).signum() }.getOrNull() != 0 }.map { UserShares(it, value(it)) })
            SplitKind.ADJUSTMENT -> SplitSpec.Adjustment(ids.map { UserAdjustment(it, value(it)) })
        }
        val payers: Payers = if (payer == "multiple") {
            Payers.Listed(ids.mapNotNull { id -> Format.cleanAmount(payerAmounts[id] ?: "").takeIf { it.isNotEmpty() }?.let { UserAmount(id, it) } })
        } else {
            Payers.Listed(listOf(UserAmount(payer, total)))
        }
        return ExpenseInput(currency, total.ifEmpty { null }, payers, split)
    }

    val preview: Result<ExpenseResult> = runCatching { computeExpense(buildInput()) }

    /** What is wrong with the form now: by field, plus anything that belongs to no field. */
    fun checkForm(): Pair<Map<FormField, String>, String?> {
        val fields = mutableMapOf<FormField, String>()
        var top: String? = null
        if (description.isBlank()) fields[FormField.DESCRIPTION] = "Enter a description."
        if (group == null && groupId == null && friendIds.isEmpty() && existing == null) {
            fields[FormField.PEOPLE] = "Choose a group, or the friends in this expense."
        }
        preview.exceptionOrNull()?.let { e ->
            var field = ErrorText.fieldFor(e)
            // A split made elsewhere has no amount, payer or split rows to point at.
            if (lockedInput != null && field != FormField.PEOPLE) field = null
            if (field != null) {
                if (field !in fields) fields[field] = ErrorText.message(e)
            } else {
                top = ErrorText.message(e)
            }
        }
        return fields to top
    }

    /** Scroll to the field with the error, shake it, and buzz. */
    fun fail(field: FormField?) {
        attempted = true
        revealTarget = field
        shakeCount++
        haptics.performHapticFeedback(HapticFeedbackType.Reject)
    }

    LaunchedEffect(shakeCount) {
        if (shakeCount == 0) return@LaunchedEffect
        val requester = when (revealTarget) {
            FormField.DESCRIPTION, FormField.AMOUNT -> mainRequester
            FormField.PEOPLE -> peopleRequester
            FormField.PAYER -> payerRequester
            FormField.SPLIT -> splitRequester
            null -> topRequester
        }
        requester.bringIntoView()
    }

    // Field errors show after a failed Save, then update as the person types.
    val live = if (attempted) checkForm() else emptyMap<FormField, String>() to null
    val errors = live.first.toMutableMap()
    serverError?.let { (field, message) -> if (field != null && field !in errors) errors[field] = message }
    val topError = serverError?.takeIf { it.first == null }?.second ?: live.second

    fun prefill(e: Expense) {
        description = e.description
        category = e.category
        categoryTouched = true
        notes = e.notes ?: ""
        repeatKind = e.repeatKind ?: "once"
        date = Format.date(e.date) ?: LocalDate.now()
        currency = e.currency
        if (e.groupId == null) {
            friendIds.clear()
            friendIds.addAll(e.shares.map { it.userId }.filter { it != meId }.distinct())
        }
        val input = e.input?.let { runCatching { expenseInputFrom(it) }.getOrNull() } ?: return
        currency = input.currency
        amount = input.total ?: Format.plain(kotlin.math.abs(e.total), e.currency)
        when (val p = input.payers) {
            Payers.OwnShare -> {
                payer = "multiple"
                e.shares.filter { it.paid != 0L }.forEach { payerAmounts[it.userId] = Format.plain(kotlin.math.abs(it.paid), e.currency) }
            }
            is Payers.Listed -> if (p.list.size == 1) payer = p.list[0].user else {
                payer = "multiple"
                p.list.forEach { payerAmounts[it.user] = it.amount }
            }
        }
        when (val s = input.split) {
            is SplitSpec.Equal -> {
                splitKind = SplitKind.EQUAL
                excluded.clear()
                excluded.addAll(e.shares.map { it.userId }.filter { it !in s.participants })
            }
            is SplitSpec.Exact -> { splitKind = SplitKind.EXACT; s.shares.forEach { values["exact:${it.user}"] = it.amount } }
            is SplitSpec.Percent -> { splitKind = SplitKind.PERCENT; s.shares.forEach { values["percent:${it.user}"] = it.percent } }
            is SplitSpec.Shares -> { splitKind = SplitKind.SHARES; s.shares.forEach { values["shares:${it.user}"] = it.shares } }
            is SplitSpec.Adjustment -> { splitKind = SplitKind.ADJUSTMENT; s.shares.forEach { values["adjustment:${it.user}"] = it.adjustment } }
            is SplitSpec.Reimbursement, is SplitSpec.Itemized -> lockedInput = input
        }
        if (input.payers == Payers.OwnShare) lockedInput = input
    }

    LaunchedEffect(Unit) {
        existing?.let { prefill(it) }
        ready = true
    }

    LaunchedEffect(groupId) {
        val id = groupId
        if (id == null) {
            group = null
            return@LaunchedEffect
        }
        group = Api.cached<SplitGroup>("/api/groups/$id")
        runCatching { Api.get<SplitGroup>("/api/groups/$id") }.getOrNull()?.let { group = it }
        if (existing == null) group?.defaultCurrency?.let { currency = it }
    }

    fun save() {
        serverError = null
        val (fields, top) = checkForm()
        val first = listOf(FormField.DESCRIPTION, FormField.AMOUNT, FormField.PEOPLE, FormField.PAYER, FormField.SPLIT).firstOrNull { it in fields }
        if (first != null || top != null) {
            fail(first)
            return
        }
        val input = try {
            buildInput().also { computeExpense(it) }
        } catch (e: Throwable) {
            fail(ErrorText.fieldFor(e))
            return
        }
        saving = true
        scope.launch {
            val body = HashMap<String, JsonElement>()
            body["description"] = JsonPrimitive(description.trim())
            body["date"] = JsonPrimitive(Format.dayString(date))
            body["category"] = JsonPrimitive(category)
            body["notes"] = if (notes.isBlank()) JsonNull else JsonPrimitive(notes.trim())
            body["repeat"] = JsonPrimitive(repeatKind)
            try {
                if (existing != null) {
                    body["version"] = JsonPrimitive(existing.version)
                    if (lockedInput == null) body["input"] = input.toJson()
                    Api.sendUnit("PATCH", "/api/expenses/${existing.id}", JsonObject(body))
                    app.show("Expense updated")
                } else {
                    body["groupId"] = groupId?.let { JsonPrimitive(it) } ?: JsonNull
                    body["input"] = input.toJson()
                    try {
                        Api.sendUnit("POST", "/api/expenses", JsonObject(body + ("id" to JsonPrimitive(clientId))))
                        app.show("Added “${description.trim()}”")
                    } catch (offline: ApiError) {
                        if (!offline.isOffline) throw offline
                        // No connection: keep it on the phone and send it later.
                        app.outbox.enqueue(clientId, "/api/expenses", JsonObject(body), description.trim())
                        app.show("Saved on this device. It syncs when you are back online.")
                    }
                }
                onClose()
                app.refresh()
            } catch (e: Throwable) {
                if ((e as? ApiError)?.code == "version_conflict") app.refresh()
                val field = ErrorText.fieldFor(e)
                serverError = field to ErrorText.message(e)
                fail(field)
            } finally {
                saving = false
            }
        }
    }

    SheetScaffold(
        title = if (existing == null) "Add expense" else "Edit expense",
        onClose = onClose,
        confirm = "Save",
        confirmEnabled = ready && !saving,
        busy = saving,
        onConfirm = ::save,
    ) {
        Box(Modifier.bringIntoViewRequester(topRequester)) { ErrorNote(topError) }

        Panel(
            modifier = Modifier.bringIntoViewRequester(mainRequester),
            error = errors[FormField.DESCRIPTION] ?: errors[FormField.AMOUNT],
            shake = shakeCount,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.padding(start = 12.dp).size(44.dp).clip(RoundedCornerShape(13.dp)).background(Palette.CardHigh).clickable { pickCategory = true },
                    contentAlignment = Alignment.Center,
                ) { Text(Categories.get(category).emoji, style = MaterialTheme.typography.titleLarge) }
                InlineField(description, {
                    description = it
                    if (!categoryTouched) category = Categories.guess(it)
                }, "Description", style = MaterialTheme.typography.titleMedium)
            }
            Hairline()
            if (lockedInput == null) {
                AmountEntry(amount, { amount = it }, currency, { currency = it })
            } else {
                ListRow(trailing = { Text(Format.money(kotlin.math.abs(existing?.total ?: 0), currency), style = MaterialTheme.typography.titleMedium.merge(TabularNumbers)) }) { RowTitle("Amount") }
            }
        }

        // With: a group, or friends.
        val peopleModifier = Modifier.bringIntoViewRequester(peopleRequester)
        if (!fixedGroup) {
            Panel(
                modifier = peopleModifier,
                title = "With",
                footer = if (groupId == null && friendIds.isEmpty()) "Choose a group, or the friends in this expense." else null,
                error = errors[FormField.PEOPLE],
                shake = shakeCount,
            ) {
                MenuPicker("Group", groupId, listOf<String?>(null) + app.groups.map { it.id }, { id -> id?.let { g -> app.groups.firstOrNull { it.id == g }?.name } ?: "No group" }, { groupId = it })
                if (groupId == null) {
                    app.friends.forEach { f ->
                        Hairline(60.dp)
                        val on = f.id in friendIds
                        ListRow(
                            onClick = { if (on) friendIds.remove(f.id) else friendIds.add(f.id) },
                            leading = { Avatar(f.name, f.id, 30.dp) },
                            trailing = { if (on) Icon(Icons.Rounded.Check, null, tint = Palette.Banana) },
                        ) { RowTitle(f.name) }
                    }
                }
            }
        } else if (group != null) {
            Panel(modifier = peopleModifier, error = errors[FormField.PEOPLE], shake = shakeCount) {
                ListRow(leading = { Icon(groupIcon(group!!.type), null, tint = Palette.Banana) }) { RowSubtitle("Group"); RowTitle(group!!.name) }
            }
        } else if (friendIds.isNotEmpty()) {
            Panel(modifier = peopleModifier, error = errors[FormField.PEOPLE], shake = shakeCount) {
                ListRow { RowSubtitle("With"); RowTitle(friendIds.joinToString(", ") { name(it) }) }
            }
        }

        if (lockedInput == null) {
            // Paid by
            Panel(
                modifier = Modifier.bringIntoViewRequester(payerRequester),
                title = "Paid by",
                error = errors[FormField.PAYER],
                shake = shakeCount,
            ) {
                MenuPicker("Paid by", payer, people.map { it.id } + "multiple", { if (it == "multiple") "More than one person" else name(it) }, { payer = it })
                if (payer == "multiple") {
                    people.forEach { p ->
                        Hairline()
                        ListRow(trailing = { NumberBox(payerAmounts[p.id] ?: "", { payerAmounts[p.id] = it }) }) { RowTitle(name(p.id)) }
                    }
                }
            }
            // Split
            Panel(
                modifier = Modifier.bringIntoViewRequester(splitRequester),
                title = "Split ${splitKind.label.lowercase()}",
                footer = splitKind.hint,
                error = errors[FormField.SPLIT],
                shake = shakeCount,
            ) {
                Box(Modifier.padding(12.dp)) {
                    Segmented(SplitKind.entries, splitKind, { it.short }, { splitKind = it })
                }
                people.forEach { p ->
                    Hairline(60.dp)
                    ListRow(
                        leading = { Avatar(p.name, p.id, 30.dp) },
                        trailing = {
                            if (splitKind == SplitKind.EQUAL) {
                                BananaSwitch(p.id !in excluded, { on -> if (on) excluded.remove(p.id) else excluded.add(p.id) })
                            } else {
                                NumberBox(
                                    values["${splitKind.wire}:${p.id}"] ?: "",
                                    { values["${splitKind.wire}:${p.id}"] = it },
                                    placeholder = if (splitKind == SplitKind.SHARES) "0" else "0.00",
                                    width = 96.dp,
                                    suffix = if (splitKind == SplitKind.PERCENT) "%" else null,
                                )
                            }
                        },
                    ) { RowTitle(name(p.id)) }
                }
            }
        } else {
            Text(
                "This split was made on the web or from a receipt. Change the details here; change the split on opensplit.io.",
                style = MaterialTheme.typography.bodySmall,
                color = Palette.Muted,
                modifier = Modifier.padding(horizontal = 16.dp),
            )
        }

        // Who owes what: live, from the same money math as the server.
        if (Format.cleanAmount(amount).isNotEmpty() || lockedInput != null) {
            Panel(title = "Who owes what") {
                preview.fold(
                    onSuccess = { result ->
                        result.lines.forEachIndexed { i, line ->
                            if (i > 0) Hairline()
                            ListRow(trailing = {
                                Text(
                                    if (line.net == 0L) "settled" else (if (line.net > 0) "+" else "−") + Format.money(kotlin.math.abs(line.net), currency),
                                    style = MaterialTheme.typography.titleSmall.merge(TabularNumbers),
                                    color = when {
                                        line.net > 0 -> Palette.Owed
                                        line.net < 0 -> Palette.Owe
                                        else -> Palette.Muted
                                    },
                                )
                            }) { RowTitle(name(line.user)) }
                        }
                    },
                    onFailure = {
                        // After a failed Save, the field itself shows this error.
                        if (!(attempted && ErrorText.fieldFor(it) != null)) ListRow { RowSubtitle(ErrorText.message(it), maxLines = 3) }
                    },
                )
            }
        }

        Panel(title = "Details") {
            DateRow("Date", date) { date = it }
            Hairline()
            ListRow(onClick = { pickCategory = true }, trailing = { Text("${Categories.get(category).emoji} ${Categories.get(category).label}", color = Palette.Banana) }) { RowTitle("Category") }
            Hairline()
            MenuPicker("Repeat", repeatKind, repeats.map { it.first }, { k -> repeats.first { it.first == k }.second }, { repeatKind = it })
            Hairline()
            InlineField(notes, { notes = it }, "Notes", singleLine = false)
        }
    }

    if (pickCategory) {
        CategoryDialog(onDismiss = { pickCategory = false }) {
            category = it
            categoryTouched = true
            pickCategory = false
        }
    }
}

@Composable
private fun CategoryDialog(onDismiss: () -> Unit, onPick: (String) -> Unit) {
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Palette.CardHigh,
        title = { Text("Category") },
        confirmButton = { androidx.compose.material3.TextButton(onClick = onDismiss) { Text("Close", color = Palette.Banana) } },
        text = {
            androidx.compose.foundation.lazy.LazyColumn(Modifier.heightIn(max = 440.dp)) {
                items(Categories.all.filter { it.id != "payment" }.size) { i ->
                    val c = Categories.all.filter { it.id != "payment" }[i]
                    Row(
                        Modifier.fillMaxWidth().clickable { onPick(c.id) }.padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(c.emoji, style = MaterialTheme.typography.titleLarge)
                        Text(c.label)
                    }
                }
            }
        },
    )
}

// ---------------------------------------------------------------- Settle up

/**
 * Record a payment. When you pay, buttons open Venmo, PayPal and the others
 * with the amount filled in; OpenSplit never moves money itself.
 */
@Composable
fun SettleUpSheet(app: AppState, draft: SettleDraft, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val meId = app.me?.id ?: ""
    var group by remember { mutableStateOf<SplitGroup?>(null) }
    var from by remember { mutableStateOf(draft.from ?: meId) }
    var to by remember { mutableStateOf(draft.to ?: "") }
    var amount by remember { mutableStateOf("") }
    var currency by remember { mutableStateOf(draft.currency ?: app.me?.defaultCurrency ?: "USD") }
    var date by remember { mutableStateOf(LocalDate.now()) }
    var saving by remember { mutableStateOf(false) }
    /** True after the first Record that failed: from then on, field errors show live. */
    var attempted by remember { mutableStateOf(false) }
    /** An error the server sent back: (true when it is about the payment panel, message). */
    var serverError by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    var revealPanel by remember { mutableStateOf(true) }
    var shakeCount by remember { mutableIntStateOf(0) }
    val panelRequester = remember { BringIntoViewRequester() }
    val topRequester = remember { BringIntoViewRequester() }
    val haptics = LocalHapticFeedback.current
    val clientId = remember { newClientId() }

    val people: List<User> = group?.members?.map { it.user } ?: (listOfNotNull(app.me?.asUser()) + app.friends.map { it.user })
    fun name(id: String) = if (id == meId) "You" else (people.firstOrNull { it.id == id }?.name ?: app.name(id))

    LaunchedEffect(Unit) {
        draft.groupId?.let { id ->
            group = Api.cached<SplitGroup>("/api/groups/$id")
            runCatching { Api.get<SplitGroup>("/api/groups/$id") }.getOrNull()?.let { group = it }
        }
        if (draft.currency == null) group?.defaultCurrency?.let { currency = it }
        if (to.isEmpty()) to = people.firstOrNull { it.id != from }?.id ?: ""
        draft.amount?.let { amount = Format.plain(it, currency) }
    }

    /** The amount as the API wants it ("12.50"), or null when it is not valid. */
    val cleanAmount: String? = runCatching {
        val minor = parseAmount(Format.cleanAmount(amount), currency)
        if (minor > 0) formatAmount(minor, currency) else null
    }.getOrNull()

    val links = if (from == meId && cleanAmount != null) {
        people.firstOrNull { it.id == to }?.let { PaymentLinks.links(it.paymentHandles, cleanAmount, currency, "OpenSplit settle up") } ?: emptyList()
    } else emptyList()

    /** What is wrong with the payment now, or null. */
    fun checkForm(): String? = when {
        to.isEmpty() || from == to -> "Choose two different people."
        cleanAmount == null -> ErrorText.message("bad_amount")
        else -> null
    }

    fun fail(onPanel: Boolean) {
        attempted = true
        revealPanel = onPanel
        shakeCount++
        haptics.performHapticFeedback(HapticFeedbackType.Reject)
    }

    LaunchedEffect(shakeCount) {
        if (shakeCount == 0) return@LaunchedEffect
        (if (revealPanel) panelRequester else topRequester).bringIntoView()
    }

    val panelError = (if (attempted) checkForm() else null) ?: serverError?.takeIf { it.first }?.second
    val topError = serverError?.takeIf { !it.first }?.second

    fun save() {
        serverError = null
        if (checkForm() != null) {
            fail(onPanel = true)
            return
        }
        val value = cleanAmount ?: return
        saving = true
        scope.launch {
            val body = buildJsonObject {
                put("groupId", draft.groupId?.let { JsonPrimitive(it) } ?: JsonNull)
                put("from", from)
                put("to", to)
                put("amount", value)
                put("currency", currency)
                put("date", Format.dayString(date))
            }
            try {
                try {
                    Api.sendUnit("POST", "/api/payments", JsonObject(body + ("id" to JsonPrimitive(clientId))))
                    app.show("Recorded: ${name(from)} paid ${lowerYou(name(to))} ${Format.money(parseAmount(value, currency), currency)}")
                } catch (offline: ApiError) {
                    if (!offline.isOffline) throw offline
                    app.outbox.enqueue(clientId, "/api/payments", body, "$value $currency")
                    app.show("Saved on this device. It syncs when you are back online.")
                }
                onClose()
                app.refresh()
            } catch (e: Throwable) {
                val onPanel = ErrorText.code(e) == "duplicate_user" || ErrorText.fieldFor(e) == FormField.AMOUNT
                serverError = onPanel to ErrorText.message(e)
                fail(onPanel)
            } finally {
                saving = false
            }
        }
    }

    SheetScaffold(
        title = "Settle up",
        onClose = onClose,
        confirm = "Record",
        confirmEnabled = !saving,
        busy = saving,
        onConfirm = ::save,
    ) {
        Box(Modifier.bringIntoViewRequester(topRequester)) { ErrorNote(topError) }
        val suggested = group?.debts?.filter { it.from == meId || it.to == meId } ?: emptyList()
        if (suggested.isNotEmpty()) {
            Panel(title = "Suggested") {
                suggested.forEachIndexed { i, d ->
                    if (i > 0) Hairline()
                    ListRow(
                        onClick = {
                            from = d.from
                            to = d.to
                            currency = d.currency
                            amount = Format.plain(d.amount, d.currency)
                        },
                        trailing = { Text(Format.money(d.amount, d.currency), style = MaterialTheme.typography.titleSmall.merge(TabularNumbers)) },
                    ) { RowTitle("${name(d.from)} pays ${lowerYou(name(d.to))}") }
                }
            }
        }

        // The payment, as a picture: who → who.
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Avatar(name(from), from, 56.dp)
                Text(name(from), style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 6.dp))
            }
            Text("→", style = MaterialTheme.typography.headlineMedium, color = Palette.Banana)
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Avatar(name(to), to, 56.dp)
                Text(if (to.isEmpty()) "?" else name(to), style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 6.dp))
            }
        }

        Panel(modifier = Modifier.bringIntoViewRequester(panelRequester), error = panelError, shake = shakeCount) {
            MenuPicker("Who paid", from, people.map { it.id }, ::name, { from = it })
            Hairline()
            MenuPicker("Who got the money", to, people.map { it.id }, ::name, { to = it })
            Hairline()
            AmountEntry(amount, { amount = it }, currency, { currency = it })
            Hairline()
            DateRow("Date", date) { date = it }
        }

        if (links.isNotEmpty()) {
            Panel(title = "Pay in an app", footer = "Then come back and record the payment here.") {
                links.forEachIndexed { i, link ->
                    if (i > 0) Hairline()
                    ListRow(
                        onClick = {
                            val opened = link.appUrl?.let { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it))) }.isSuccess } ?: false
                            if (!opened) {
                                try {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link.webUrl)))
                                } catch (_: ActivityNotFoundException) {
                                    app.show("No app can open ${link.label}.")
                                }
                            }
                        },
                        leading = { Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, tint = Palette.Banana) },
                    ) { RowTitle("Pay with ${link.label}", color = Palette.Banana) }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- New group, add friends, join

@Composable
fun NewGroupSheet(app: AppState, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("other") }
    val people = remember { mutableStateListOf("", "") }
    var currency by remember { mutableStateOf("") }
    var pickCurrency by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun create() {
        saving = true
        error = null
        scope.launch {
            try {
                val body = buildJsonObject {
                    put("name", name.trim())
                    put("type", type)
                    put("members", JsonArray(people.mapNotNull { personRef(it) }))
                    if (currency.isNotEmpty()) put("defaultCurrency", currency)
                }
                val group = Api.send<SplitGroup>("POST", "/api/groups", body)
                app.show("Created “${group.name}”")
                app.selectedTab = Tab.GROUPS
                onClose()
                app.refresh()
            } catch (e: Throwable) {
                error = ErrorText.message(e)
            } finally {
                saving = false
            }
        }
    }

    SheetScaffold(title = "New group", onClose = onClose, confirm = "Create", confirmEnabled = !saving && name.isNotBlank(), busy = saving, onConfirm = ::create) {
        Panel {
            InlineField(name, { name = it }, "Group name", style = MaterialTheme.typography.titleMedium)
            Hairline()
            Box(Modifier.padding(12.dp)) {
                Segmented(listOf("home", "trip", "couple", "other"), type, { it.replaceFirstChar { c -> c.uppercase() } }, { type = it })
            }
        }
        Panel(title = "People", footer = "With an email, people get an invite and can sign up to see the group. Without one, you can still track their part.") {
            people.forEachIndexed { i, value ->
                if (i > 0) Hairline()
                InlineField(value, { people[i] = it }, "Name or email")
            }
            Hairline()
            ListRow(onClick = { people.add("") }, leading = { Icon(Icons.Rounded.Add, null, tint = Palette.Banana) }) { RowTitle("Add a person", color = Palette.Banana) }
        }
        Panel {
            ListRow(onClick = { pickCurrency = true }, trailing = { Text(currency.ifEmpty { "Your default" }, color = Palette.Banana) }) { RowTitle("Default currency") }
        }
        ErrorNote(error)
    }
    if (pickCurrency) CurrencyDialog(onDismiss = { pickCurrency = false }, onPick = { currency = it; pickCurrency = false }, allowNone = "Your default")
}

@Composable
fun AddFriendSheet(app: AppState, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    val people = remember { mutableStateListOf("") }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun add() {
        saving = true
        error = null
        scope.launch {
            try {
                Api.sendUnit("POST", "/api/friends", buildJsonObject { put("people", JsonArray(people.mapNotNull { personRef(it) })) })
                app.show("Friends added")
                app.selectedTab = Tab.FRIENDS
                onClose()
                app.refresh()
            } catch (e: Throwable) {
                error = ErrorText.message(e)
            } finally {
                saving = false
            }
        }
    }

    SheetScaffold(title = "Add friends", onClose = onClose, confirm = "Add", confirmEnabled = !saving && people.any { it.isNotBlank() }, busy = saving, onConfirm = ::add) {
        Panel(footer = "People with an email get an invite. Everyone can be part of expenses right away.") {
            people.forEachIndexed { i, value ->
                if (i > 0) Hairline()
                InlineField(value, { people[i] = it }, "Name or email")
            }
            Hairline()
            ListRow(onClick = { people.add("") }, leading = { Icon(Icons.Rounded.Add, null, tint = Palette.Banana) }) { RowTitle("Add another", color = Palette.Banana) }
        }
        ErrorNote(error)
    }
}

/** Opened from an invite link: https://opensplit.io/invite/<token>. */
@Composable
fun JoinGroupSheet(app: AppState, token: String, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var info by remember { mutableStateOf<InviteInfo?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var joining by remember { mutableStateOf(false) }

    LaunchedEffect(token) {
        try {
            info = Api.get<InviteInfo>("/api/invites/$token")
        } catch (e: Throwable) {
            error = ErrorText.message(e)
        }
    }

    SheetScaffold(title = "Invite", onClose = onClose) {
        val i = info
        when {
            i != null -> Column(Modifier.fillMaxWidth().padding(top = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(88.dp).clip(CircleShape).background(Palette.Banana.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Groups, null, tint = Palette.Banana, modifier = Modifier.size(44.dp))
                }
                Text("Join “${i.group.name}”", style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
                Text("${i.inviter.name} invited you. ${i.group.memberCount} people are in this group.", color = Palette.Muted, textAlign = TextAlign.Center)
                BananaButton("Join the group", {
                    joining = true
                    scope.launch {
                        try {
                            val g = Api.send<SplitGroup>("POST", "/api/invites/$token/accept")
                            app.show("You joined “${g.name}”")
                            app.selectedTab = Tab.GROUPS
                            onClose()
                            app.refresh()
                        } catch (e: Throwable) {
                            error = ErrorText.message(e)
                            info = null
                        } finally {
                            joining = false
                        }
                    }
                }, Modifier.fillMaxWidth().padding(top = 12.dp), busy = joining)
            }
            error != null -> EmptyState(Icons.Rounded.Groups, "Invite not valid", error!!)
            else -> Loading()
        }
    }
}

