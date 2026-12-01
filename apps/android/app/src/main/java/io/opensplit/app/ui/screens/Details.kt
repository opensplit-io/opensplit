package io.opensplit.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.SwapHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.opensplit.app.core.AiStatus
import io.opensplit.app.core.Api
import io.opensplit.app.core.AppSheet
import io.opensplit.app.core.AppState
import io.opensplit.app.core.Categories
import io.opensplit.app.core.Comment
import io.opensplit.app.core.CommentList
import io.opensplit.app.core.ErrorText
import io.opensplit.app.core.Expense
import io.opensplit.app.core.ExpenseList
import io.opensplit.app.core.Format
import io.opensplit.app.core.FriendDetail
import io.opensplit.app.core.InviteLink
import io.opensplit.app.core.Receipt
import io.opensplit.app.core.ReceiptList
import io.opensplit.app.core.Route
import io.opensplit.app.core.SettleDraft
import io.opensplit.app.core.Share
import io.opensplit.app.core.SplitGroup
import io.opensplit.app.core.User
import io.opensplit.app.core.lowerYou
import io.opensplit.app.ui.Avatar
import io.opensplit.app.ui.BalanceLabel
import io.opensplit.app.ui.BananaButton
import io.opensplit.app.ui.EmptyState
import io.opensplit.app.ui.ErrorNote
import io.opensplit.app.ui.GhostButton
import io.opensplit.app.ui.GroupIcon
import io.opensplit.app.ui.Hairline
import io.opensplit.app.ui.InlineField
import io.opensplit.app.ui.ListRow
import io.opensplit.app.ui.Loading
import io.opensplit.app.ui.Palette
import io.opensplit.app.ui.Panel
import io.opensplit.app.ui.QrCode
import io.opensplit.app.ui.RowSubtitle
import io.opensplit.app.ui.RowTitle
import io.opensplit.app.ui.ScreenScaffold
import io.opensplit.app.ui.Segmented
import io.opensplit.app.ui.SyncBanner
import io.opensplit.app.ui.TabularNumbers
import io.opensplit.app.ui.ToggleRow
import io.opensplit.app.ui.shareText
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** A person entered by name or email, as the API expects ({email} or {name}). */
fun personRef(text: String): JsonObject? {
    val value = text.trim()
    if (value.isEmpty()) return null
    return if ("@" in value) buildJsonObject { put("email", value) } else buildJsonObject { put("name", value) }
}

/** One line per expense, like the web list: date, category, who paid, and your part. */
@Composable
fun ExpenseRow(app: AppState, expense: Expense, group: SplitGroup? = null, people: List<User> = emptyList(), onClick: () -> Unit) {
    val me = app.me?.id ?: ""
    val mine = expense.share(me)
    fun name(id: String) = app.name(id, group, people)
    val amount = Format.money(kotlin.math.abs(expense.total), expense.currency)
    val subtitle = if (expense.isPayment) {
        val from = expense.shares.firstOrNull { it.net > 0 }?.userId ?: ""
        val to = expense.shares.firstOrNull { it.net < 0 }?.userId ?: ""
        "${name(from)} paid ${lowerYou(name(to))} $amount"
    } else if (expense.payers.size == 1) {
        "${name(expense.payers[0].userId)} paid $amount"
    } else {
        "${expense.payers.size} people paid $amount"
    }
    ListRow(
        onClick = onClick,
        leading = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(Format.shortDay(expense.date), style = MaterialTheme.typography.labelSmall, color = Palette.Muted, modifier = Modifier.width(44.dp))
                Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(Palette.CardHigh), contentAlignment = Alignment.Center) {
                    Text(if (expense.isPayment) "💸" else Categories.get(expense.category).emoji, fontSize = 20.sp)
                }
            }
        },
        trailing = {
            val net = mine?.net ?: 0
            if (net != 0L) {
                val color = if (net > 0) Palette.Owed else Palette.Owe
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        if (expense.isPayment) (if (net > 0) "you paid" else "you got") else (if (net > 0) "you lent" else "you borrowed"),
                        fontSize = 11.sp,
                        color = color,
                    )
                    Text(Format.money(kotlin.math.abs(net), expense.currency), style = MaterialTheme.typography.titleSmall.merge(TabularNumbers), color = color)
                }
            } else {
                Text(if (mine == null) "not involved" else "no balance", style = MaterialTheme.typography.bodySmall, color = Palette.Muted)
            }
        },
    ) {
        RowTitle(expense.description)
        RowSubtitle(subtitle)
    }
}

// ---------------------------------------------------------------- Group

@Composable
fun GroupDetailScreen(app: AppState, groupId: String) {
    val scope = rememberCoroutineScope()
    val groupPath = "/api/groups/$groupId"
    val expensesPath = "/api/groups/$groupId/expenses?limit=200"
    var group by remember { mutableStateOf(Api.cached<SplitGroup>(groupPath)) }
    var expenses by remember { mutableStateOf(Api.cached<ExpenseList>(expensesPath)?.expenses ?: emptyList()) }
    var receipts by remember { mutableStateOf<List<Receipt>>(emptyList()) }
    var tab by remember { mutableStateOf("Expenses") }
    var error by remember { mutableStateOf<String?>(null) }
    var startingReceipt by remember { mutableStateOf(false) }

    suspend fun load() {
        try {
            coroutineScope {
                val g = async { Api.get<SplitGroup>(groupPath) }
                val e = async { Api.get<ExpenseList>(expensesPath) }
                val r = async { runCatching { Api.get<ReceiptList>("/api/receipts?groupId=$groupId") }.getOrNull() }
                group = g.await()
                expenses = e.await().expenses
                receipts = r.await()?.receipts ?: emptyList()
            }
            error = null
        } catch (e: Throwable) {
            if (group == null) error = ErrorText.message(e)
        }
    }

    LaunchedEffect(app.revision) { load() }

    ScreenScaffold(
        title = group?.name ?: "Group",
        large = false,
        onBack = { app.pop() },
        fab = { AddExpenseFab { app.sheet = AppSheet.AddExpense(groupId, null) } },
        onRefresh = { load() },
    ) {
        item { SyncBanner(app) }
        val g = group
        if (g == null) {
            item { if (error != null) EmptyState(Icons.Rounded.ReceiptLong, "Could not open this group", error!!) else Loading() }
            return@ScreenScaffold
        }
        item {
            val mine = g.members.firstOrNull { it.id == app.me?.id }?.balance ?: emptyList()
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    GroupIcon(g.type, 56.dp)
                    Column(Modifier.weight(1f)) {
                        Text(g.name, style = MaterialTheme.typography.titleLarge)
                        Text("${g.members.size} people", style = MaterialTheme.typography.bodySmall, color = Palette.Muted)
                    }
                    BalanceLabel(mine, "you are owed", "you owe")
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    BananaButton("Settle up", { app.sheet = AppSheet.SettleUp(SettleDraft(groupId = g.id)) }, icon = Icons.Rounded.SwapHoriz, compact = true)
                    GhostButton("Split a receipt", {
                        startingReceipt = true
                        scope.launch {
                            try {
                                val receipt = Api.send<Receipt>("POST", "/api/receipts", buildJsonObject { put("groupId", groupId) })
                                app.sheet = AppSheet.ReceiptSplit(receipt.id)
                            } catch (e: Throwable) {
                                app.show(ErrorText.message(e))
                            } finally {
                                startingReceipt = false
                            }
                        }
                    }, icon = Icons.Rounded.ReceiptLong, compact = true, enabled = !startingReceipt)
                }
            }
        }
        if (receipts.isNotEmpty()) {
            item {
                Panel(title = "Receipts being split") {
                    receipts.forEachIndexed { i, r ->
                        if (i > 0) Hairline()
                        ListRow(
                            onClick = { app.sheet = AppSheet.ReceiptSplit(r.id) },
                            leading = { Icon(Icons.Rounded.ReceiptLong, null, tint = Palette.Banana) },
                            trailing = { Text("Open", color = Palette.Banana, fontWeight = FontWeight.SemiBold) },
                        ) {
                            RowTitle(r.merchant ?: "Receipt")
                            RowSubtitle(if (r.items.isEmpty()) "no items yet" else if (r.unclaimed > 0) "${Format.money(r.unclaimed, r.currency)} not claimed" else "ready to save")
                        }
                    }
                }
            }
        }
        item { Segmented(listOf("Expenses", "Balances", "Settings"), tab, { it }, { tab = it }) }
        when (tab) {
            "Balances" -> item { GroupBalances(app, g) }
            "Settings" -> item { GroupSettings(app, g) { scope.launch { load() } } }
            else -> item {
                if (expenses.isEmpty()) {
                    EmptyState(Icons.Rounded.Add, "No expenses yet", "Add the first one with the yellow button.")
                } else {
                    Panel {
                        expenses.forEachIndexed { i, e ->
                            if (i > 0) Hairline(112.dp)
                            ExpenseRow(app, e, g) { app.push(Route.Expense(e.id)) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun GroupBalances(app: AppState, g: SplitGroup) {
    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
        Panel(title = "Balances") {
            g.members.forEachIndexed { i, m ->
                if (i > 0) Hairline(64.dp)
                ListRow(leading = { Avatar(m.name, m.id, 36.dp) }, trailing = { BalanceLabel(m.balance, "gets back", "owes") }) {
                    RowTitle(if (m.id == app.me?.id) "You" else m.name)
                }
            }
        }
        Panel(title = if (g.simplifyDebts) "Suggested payments (simplified)" else "Suggested payments") {
            if (g.debts.isEmpty()) ListRow { RowSubtitle("Everyone is settled up.") }
            g.debts.forEachIndexed { i, d ->
                if (i > 0) Hairline()
                ListRow(
                    onClick = { app.sheet = AppSheet.SettleUp(SettleDraft(g.id, d.from, d.to, d.amount, d.currency)) },
                    trailing = { Text(Format.money(d.amount, d.currency), style = MaterialTheme.typography.titleSmall.merge(TabularNumbers)) },
                ) {
                    RowTitle("${app.name(d.from, g)} pays ${lowerYou(app.name(d.to, g))}")
                }
            }
        }
    }
}

@Composable
private fun GroupSettings(app: AppState, g: SplitGroup, reload: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember(g.id) { mutableStateOf(g.name) }
    var whiteboard by remember(g.id) { mutableStateOf(g.whiteboard ?: "") }
    var person by remember { mutableStateOf("") }
    var inviteUrl by remember { mutableStateOf<String?>(null) }
    var sharing by remember { mutableStateOf<Boolean?>(null) }
    var myCredits by remember { mutableStateOf(0) }
    var confirmLeave by remember { mutableStateOf(false) }

    LaunchedEffect(g.id) {
        val status = runCatching { Api.get<AiStatus>("/api/ai/status?groupId=${g.id}") }.getOrNull()
        sharing = status?.sharing
        myCredits = status?.credits ?: 0
    }

    fun patch(fields: JsonObject) {
        scope.launch {
            try {
                Api.sendUnit("PATCH", "/api/groups/${g.id}", fields)
                reload()
                app.refresh()
                app.show("Saved")
            } catch (e: Throwable) {
                app.show(ErrorText.message(e))
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
        Panel(title = "Group") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                InlineField(name, { name = it }, "Name", modifier = Modifier.weight(1f))
                if (name.trim() != g.name && name.isNotBlank()) {
                    TextButton(onClick = { patch(buildJsonObject { put("name", name.trim()) }) }) { Text("Save", color = Palette.Banana) }
                }
            }
            Hairline()
            ToggleRow("Simplify debts", g.simplifyDebts, { on -> patch(buildJsonObject { put("simplifyDebts", on) }) }, "Fewer payments; nobody's balance changes.")
        }
        // Shown to anyone with credits, and to anyone already sharing (so they can turn it off).
        sharing?.takeIf { it || myCredits > 0 }?.let { on ->
            Panel(footer = "When someone here is out of credits, their receipt scans use yours. One credit per receipt. You have $myCredits.") {
                ToggleRow("Share my receipt credits", on, { next ->
                    sharing = next
                    scope.launch {
                        runCatching { Api.sendUnit("PUT", "/api/ai/sponsor/${g.id}", buildJsonObject { put("enabled", next) }) }
                            .onFailure { sharing = !next; app.show(ErrorText.message(it)) }
                    }
                })
            }
        }
        Panel(title = "Whiteboard", footer = "Notes for everyone in the group: wifi passwords, house rules, trip plans.") {
            InlineField(whiteboard, { whiteboard = it }, "Write something for the group", singleLine = false)
            if (whiteboard != (g.whiteboard ?: "")) {
                Hairline()
                ListRow(onClick = {
                    patch(buildJsonObject { if (whiteboard.isBlank()) put("whiteboard", JsonNull) else put("whiteboard", whiteboard) })
                }) { RowTitle("Save whiteboard", color = Palette.Banana) }
            }
        }
        Panel(title = "People") {
            g.members.forEachIndexed { i, m ->
                if (i > 0) Hairline(64.dp)
                ListRow(leading = { Avatar(m.name, m.id, 32.dp) }) {
                    RowTitle(if (m.id == app.me?.id) "You" else m.name)
                    if (m.isPlaceholder) RowSubtitle("not signed up yet")
                }
            }
            Hairline()
            Row(verticalAlignment = Alignment.CenterVertically) {
                InlineField(person, { person = it }, "Name or email", modifier = Modifier.weight(1f))
                TextButton(enabled = person.isNotBlank(), onClick = {
                    val ref = personRef(person) ?: return@TextButton
                    scope.launch {
                        try {
                            Api.sendUnit("POST", "/api/groups/${g.id}/members", buildJsonObject { put("people", JsonArray(listOf(ref))) })
                            person = ""
                            reload()
                        } catch (e: Throwable) {
                            app.show(ErrorText.message(e))
                        }
                    }
                }) { Text("Add", color = Palette.Banana) }
            }
            Hairline()
            ListRow(onClick = {
                scope.launch {
                    try {
                        inviteUrl = Api.send<InviteLink>("POST", "/api/groups/${g.id}/invite").url
                    } catch (e: Throwable) {
                        app.show(ErrorText.message(e))
                    }
                }
            }, leading = { Icon(Icons.Rounded.Link, null, tint = Palette.Banana) }) { RowTitle("Invite with a link", color = Palette.Banana) }
            inviteUrl?.let { url ->
                Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    QrCode(url, 180.dp)
                    BananaButton("Share the invite link", { context.shareText(url, "Join ${g.name} on OpenSplit") }, icon = Icons.Rounded.Share, compact = true)
                }
            }
        }
        Panel(footer = "You can leave when your balance in this group is zero.") {
            ListRow(onClick = { confirmLeave = true }) { RowTitle("Leave group", color = Palette.Danger) }
        }
    }

    if (confirmLeave) {
        AlertDialog(
            onDismissRequest = { confirmLeave = false },
            containerColor = Palette.CardHigh,
            title = { Text("Leave ${g.name}?") },
            confirmButton = {
                TextButton(onClick = {
                    confirmLeave = false
                    val me = app.me?.id ?: return@TextButton
                    scope.launch {
                        try {
                            Api.sendUnit("DELETE", "/api/groups/${g.id}/members/$me")
                            app.refresh()
                            app.show("You left ${g.name}")
                            app.pop()
                        } catch (e: Throwable) {
                            app.show(ErrorText.message(e))
                        }
                    }
                }) { Text("Leave", color = Palette.Danger) }
            },
            dismissButton = { TextButton(onClick = { confirmLeave = false }) { Text("Cancel", color = Palette.Muted) } },
        )
    }
}

// ---------------------------------------------------------------- Friend

@Composable
fun FriendDetailScreen(app: AppState, friendId: String) {
    val scope = rememberCoroutineScope()
    val path = "/api/friends/$friendId?limit=200"
    var detail by remember { mutableStateOf(Api.cached<FriendDetail>(path)) }
    var error by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        try {
            detail = Api.get<FriendDetail>(path)
            error = null
        } catch (e: Throwable) {
            if (detail == null) error = ErrorText.message(e)
        }
    }

    LaunchedEffect(app.revision) { load() }

    /** Pre-fill settle up: the person who owes pays the other. */
    fun draft(d: FriendDetail): SettleDraft {
        val me = app.me?.id
        val open = d.balance.firstOrNull { it.amount != 0L } ?: return SettleDraft(from = me, to = friendId)
        return if (open.amount > 0) SettleDraft(from = friendId, to = me, amount = open.amount, currency = open.currency)
        else SettleDraft(from = me, to = friendId, amount = -open.amount, currency = open.currency)
    }

    ScreenScaffold(
        title = detail?.friend?.firstName ?: "Friend",
        large = false,
        onBack = { app.pop() },
        fab = { AddExpenseFab { app.sheet = AppSheet.AddExpense(null, friendId) } },
        onRefresh = { load() },
    ) {
        item { SyncBanner(app) }
        val d = detail
        if (d == null) {
            item { if (error != null) EmptyState(Icons.Rounded.ReceiptLong, "Could not open this friend", error!!) else Loading() }
            return@ScreenScaffold
        }
        item {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Avatar(d.friend.name, d.friend.id, 60.dp)
                    Column(Modifier.weight(1f)) {
                        Text(d.friend.name, style = MaterialTheme.typography.titleLarge)
                        d.friend.email?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Palette.Muted) }
                    }
                    BalanceLabel(d.balance)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    BananaButton("Settle up", { app.sheet = AppSheet.SettleUp(draft(d)) }, icon = Icons.Rounded.SwapHoriz, compact = true)
                    if (d.balance.any { it.amount > 0 }) {
                        GhostButton("Remind", {
                            scope.launch {
                                runCatching { Api.sendUnit("POST", "/api/friends/$friendId/remind") }
                                    .onSuccess { app.show("Reminder sent") }
                                    .onFailure { app.show(ErrorText.message(it)) }
                            }
                        }, icon = Icons.Rounded.NotificationsActive, compact = true)
                    }
                }
            }
        }
        item {
            Panel(title = "Expenses") {
                if (d.expenses.isEmpty()) ListRow { RowSubtitle("No shared expenses yet.") }
                d.expenses.forEachIndexed { i, e ->
                    if (i > 0) Hairline(112.dp)
                    ExpenseRow(app, e, null, listOf(d.friend)) { app.push(Route.Expense(e.id)) }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- Expense

@Composable
fun ExpenseDetailScreen(app: AppState, expenseId: String) {
    val scope = rememberCoroutineScope()
    var expense by remember { mutableStateOf<Expense?>(null) }
    var group by remember { mutableStateOf<SplitGroup?>(null) }
    var comments by remember { mutableStateOf<List<Comment>>(emptyList()) }
    var newComment by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmDelete by remember { mutableStateOf(false) }

    suspend fun load() {
        try {
            val loaded = Api.get<Expense>("/api/expenses/$expenseId")
            expense = loaded
            if (loaded.groupId != null && group == null) group = runCatching { Api.get<SplitGroup>("/api/groups/${loaded.groupId}") }.getOrNull()
            comments = runCatching { Api.get<CommentList>("/api/expenses/$expenseId/comments").comments }.getOrDefault(emptyList())
            error = null
        } catch (e: Throwable) {
            if (expense == null) error = ErrorText.message(e)
        }
    }

    LaunchedEffect(app.revision) { load() }

    fun name(id: String) = app.name(id, group)

    fun line(share: Share, e: Expense): String {
        val who = name(share.userId)
        val paid = Format.money(kotlin.math.abs(share.paid), e.currency)
        val owed = Format.money(kotlin.math.abs(share.owed), e.currency)
        val owes = if (who == "You") "owe" else "owes"
        if (e.isPayment) return if (share.paid != 0L) "$who paid $paid" else "$who received $owed"
        if (share.paid != 0L && share.owed != 0L) return "$who paid $paid and $owes $owed"
        if (share.paid != 0L) return "$who paid $paid"
        return "$who $owes $owed"
    }

    val e = expense
    ScreenScaffold(
        title = if (e?.isPayment == true) "Payment" else "Expense",
        large = false,
        onBack = { app.pop() },
        actions = {
            if (e != null && e.deletedAt == null) {
                if (!e.isPayment) IconButton(onClick = { app.sheet = AppSheet.EditExpense(e) }) { Icon(Icons.Rounded.Edit, "Edit") }
                IconButton(onClick = { confirmDelete = true }) { Icon(Icons.Rounded.Delete, "Delete") }
            }
        },
        onRefresh = { load() },
    ) {
        if (e == null) {
            item { if (error != null) EmptyState(Icons.Rounded.ReceiptLong, "Could not open this expense", error!!) else Loading() }
            return@ScreenScaffold
        }
        item {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(72.dp).clip(RoundedCornerShape(22.dp)).background(Palette.CardHigh), contentAlignment = Alignment.Center) {
                    Text(if (e.isPayment) "💸" else Categories.get(e.category).emoji, fontSize = 36.sp)
                }
                Text(e.description, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
                Text(Format.money(kotlin.math.abs(e.total), e.currency), style = MaterialTheme.typography.displaySmall.merge(TabularNumbers), fontWeight = FontWeight.Bold)
                Text("${Format.shortDay(e.date)} · added by ${lowerYou(name(e.createdBy))}", style = MaterialTheme.typography.bodySmall, color = Palette.Muted)
                if (e.repeatKind != null && e.repeatKind != "once") {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(Icons.Rounded.Repeat, null, tint = Palette.Banana, modifier = Modifier.size(16.dp))
                        Text("Repeats ${e.repeatKind}", style = MaterialTheme.typography.bodySmall, color = Palette.Banana)
                    }
                }
            }
        }
        if (e.deletedAt != null) {
            item {
                Panel {
                    ListRow { RowTitle("This expense was deleted.", color = Palette.Danger) }
                    Hairline()
                    ListRow(onClick = {
                        scope.launch {
                            runCatching { Api.sendUnit("POST", "/api/expenses/$expenseId/restore") }
                                .onSuccess { app.show("Restored"); app.refresh() }
                                .onFailure { app.show(ErrorText.message(it)) }
                        }
                    }) { RowTitle("Restore it", color = Palette.Banana) }
                }
            }
        }
        item {
            Panel(title = "Who paid and who owes") {
                e.shares.forEachIndexed { i, s ->
                    if (i > 0) Hairline(60.dp)
                    ListRow(leading = { Avatar(name(s.userId), s.userId, 32.dp) }) { RowTitle(line(s, e), maxLines = 2) }
                }
            }
        }
        val items = e.items
        if (!items.isNullOrEmpty()) {
            item {
                Panel(title = "Items") {
                    items.forEachIndexed { i, it ->
                        if (i > 0) Hairline()
                        ListRow(trailing = { Text(Format.money(it.amount, e.currency), style = MaterialTheme.typography.bodyLarge.merge(TabularNumbers)) }) {
                            RowTitle(it.name)
                            RowSubtitle(it.claims.joinToString(", ") { c -> name(c.user) })
                        }
                    }
                }
            }
        }
        if (!e.notes.isNullOrBlank()) {
            item { Panel(title = "Notes") { Text(e.notes, modifier = Modifier.padding(16.dp)) } }
        }
        item {
            Panel(title = "Comments") {
                comments.forEachIndexed { i, c ->
                    if (i > 0) Hairline()
                    ListRow(leading = { Avatar(c.user?.name ?: "?", c.user?.id ?: "", 30.dp) }) {
                        Text(c.user?.name ?: "Someone", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                        Text(c.body, style = MaterialTheme.typography.bodyMedium)
                        RowSubtitle(Format.relative(c.createdAt))
                    }
                }
                if (comments.isNotEmpty()) Hairline()
                Row(verticalAlignment = Alignment.CenterVertically) {
                    InlineField(newComment, { newComment = it }, "Add a comment", singleLine = false, modifier = Modifier.weight(1f))
                    IconButton(enabled = newComment.isNotBlank(), onClick = {
                        val body = newComment.trim()
                        scope.launch {
                            try {
                                Api.sendUnit("POST", "/api/expenses/$expenseId/comments", buildJsonObject { put("body", body) })
                                newComment = ""
                                load()
                            } catch (err: Throwable) {
                                app.show(ErrorText.message(err))
                            }
                        }
                    }) { Icon(Icons.Rounded.Send, "Send", tint = if (newComment.isNotBlank()) Palette.Banana else Palette.Muted) }
                }
            }
        }
    }

    if (confirmDelete && e != null) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            containerColor = Palette.CardHigh,
            title = { Text("Delete this ${if (e.isPayment) "payment" else "expense"}?") },
            text = { Text("Everyone’s balance changes back. You can restore it later.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    scope.launch {
                        try {
                            Api.sendUnit("DELETE", "/api/expenses/$expenseId")
                            app.show("Deleted")
                            app.refresh()
                            app.pop()
                        } catch (err: Throwable) {
                            app.show(ErrorText.message(err))
                        }
                    }
                }) { Text("Delete", color = Palette.Danger) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("Cancel", color = Palette.Muted) } },
        )
    }
}

