package io.opensplit.app.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.People
import androidx.compose.material.icons.rounded.PersonAdd
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExtendedFloatingActionButton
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.opensplit.app.BuildConfig
import io.opensplit.app.core.ActivityItem
import io.opensplit.app.core.ActivityLine
import io.opensplit.app.core.ActivityText
import io.opensplit.app.core.AiStatus
import io.opensplit.app.core.Api
import io.opensplit.app.core.AppSheet
import io.opensplit.app.core.AppState
import io.opensplit.app.core.Balances
import io.opensplit.app.core.ErrorText
import io.opensplit.app.core.Format
import io.opensplit.app.core.Friend
import io.opensplit.app.core.GroupSummary
import io.opensplit.app.core.Me
import io.opensplit.app.core.PaymentHandles
import io.opensplit.app.core.Route
import io.opensplit.app.core.AppJson
import io.opensplit.app.money.currencies
import io.opensplit.app.ui.Avatar
import io.opensplit.app.ui.BalanceLabel
import io.opensplit.app.ui.BananaButton
import io.opensplit.app.ui.CurrencyDialog
import io.opensplit.app.ui.EmptyState
import io.opensplit.app.ui.GhostButton
import io.opensplit.app.ui.GroupIcon
import io.opensplit.app.ui.Hairline
import io.opensplit.app.ui.InlineField
import io.opensplit.app.ui.ListRow
import io.opensplit.app.ui.Palette
import io.opensplit.app.ui.Panel
import io.opensplit.app.ui.PanelList
import io.opensplit.app.ui.RowSubtitle
import io.opensplit.app.ui.RowTitle
import io.opensplit.app.ui.ScreenScaffold
import io.opensplit.app.ui.SyncBanner
import io.opensplit.app.ui.TabularNumbers
import io.opensplit.app.ui.findActivity
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Composable
fun AddExpenseFab(onClick: () -> Unit) {
    ExtendedFloatingActionButton(
        onClick = onClick,
        containerColor = Palette.Banana,
        contentColor = Palette.OnBanana,
        shape = CircleShape,
        icon = { Icon(Icons.Rounded.Add, contentDescription = null) },
        text = { Text("Add expense", fontWeight = FontWeight.SemiBold) },
    )
}

// ---------------------------------------------------------------- Home

@Composable
fun HomeScreen(app: AppState) {
    ScreenScaffold(
        title = "Home",
        fab = { AddExpenseFab { app.sheet = AppSheet.AddExpense(null, null) } },
        onRefresh = { app.refresh() },
    ) {
        item { SyncBanner(app) }
        app.balances?.let { item { TotalsHero(it) } }
        item {
            Panel(title = "Groups") {
                if (app.groups.isEmpty()) {
                    ListRow(onClick = { app.sheet = AppSheet.NewGroup }) { RowTitle("Start a group", color = Palette.Banana) }
                }
                app.groups.forEachIndexed { i, group ->
                    if (i > 0) Hairline(68.dp)
                    GroupRow(group) { app.push(Route.Group(group.id)) }
                }
            }
        }
        item {
            val open = app.friends.filter { f -> f.balance.any { it.amount != 0L } }
            Panel(title = "Friends") {
                if (open.isEmpty()) ListRow { RowSubtitle("You are settled up with all your friends.") }
                open.forEachIndexed { i, friend ->
                    if (i > 0) Hairline(68.dp)
                    FriendRow(friend) { app.push(Route.Friend(friend.id)) }
                }
            }
        }
    }
}

/** The balance at the top of Home, on the banana glow. */
@Composable
fun TotalsHero(balances: Balances) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(26.dp))
            .background(Brush.verticalGradient(listOf(Color(0xFF17150C), Color(0xFF0E0E10))))
            .border(1.dp, Palette.Banana.copy(alpha = 0.18f), RoundedCornerShape(26.dp))
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (balances.totals.isEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Icons.Rounded.CheckCircle, null, tint = Palette.Owed)
                Text("You are all settled up.", style = MaterialTheme.typography.titleMedium, color = Palette.Owed)
            }
        }
        balances.totals.forEach { total ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f)) {
                    Text("You owe", style = MaterialTheme.typography.labelMedium, color = Palette.Muted)
                    Text(Format.money(total.owe, total.currency), style = MaterialTheme.typography.headlineSmall.merge(TabularNumbers), fontWeight = FontWeight.Bold, color = if (total.owe > 0) Palette.Owe else Palette.Muted)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("You are owed", style = MaterialTheme.typography.labelMedium, color = Palette.Muted)
                    Text(Format.money(total.owed, total.currency), style = MaterialTheme.typography.headlineSmall.merge(TabularNumbers), fontWeight = FontWeight.Bold, color = if (total.owed > 0) Palette.Owed else Palette.Muted)
                }
            }
        }
        balances.converted?.let { c ->
            Text(
                if (c.net >= 0) "All currencies together: you are owed about ${Format.money(c.net, c.currency)}."
                else "All currencies together: you owe about ${Format.money(-c.net, c.currency)}.",
                style = MaterialTheme.typography.bodySmall,
                color = Palette.Muted,
            )
        }
    }
}

@Composable
fun GroupRow(group: GroupSummary, onClick: () -> Unit) {
    ListRow(onClick = onClick, leading = { GroupIcon(group.type) }, trailing = { BalanceLabel(group.balance, "you are owed", "you owe") }) {
        RowTitle(group.name)
    }
}

@Composable
fun FriendRow(friend: Friend, onClick: () -> Unit) {
    ListRow(onClick = onClick, leading = { Avatar(friend.name, friend.id) }, trailing = { BalanceLabel(friend.balance) }) {
        RowTitle(friend.name)
        if (friend.isPlaceholder) RowSubtitle("not signed up yet")
    }
}

// ---------------------------------------------------------------- Groups

@Composable
fun GroupsScreen(app: AppState) {
    ScreenScaffold(
        title = "Groups",
        actions = { IconButton(onClick = { app.sheet = AppSheet.NewGroup }) { Icon(Icons.Rounded.Add, contentDescription = "New group") } },
        fab = { AddExpenseFab { app.sheet = AppSheet.AddExpense(null, null) } },
        onRefresh = { app.refresh() },
    ) {
        item { SyncBanner(app) }
        if (app.groups.isEmpty()) {
            item {
                EmptyState(Icons.Rounded.Groups, "No groups yet", "Make a group for your home, a trip, or anything you share.") {
                    BananaButton("New group", { app.sheet = AppSheet.NewGroup }, icon = Icons.Rounded.Add)
                }
            }
        } else {
            item { PanelList(app.groups, inset = 68.dp) { g -> GroupRow(g) { app.push(Route.Group(g.id)) } } }
        }
    }
}

// ---------------------------------------------------------------- Friends

@Composable
fun FriendsScreen(app: AppState) {
    ScreenScaffold(
        title = "Friends",
        actions = { IconButton(onClick = { app.sheet = AppSheet.AddFriend }) { Icon(Icons.Rounded.PersonAdd, contentDescription = "Add friends") } },
        fab = { AddExpenseFab { app.sheet = AppSheet.AddExpense(null, null) } },
        onRefresh = { app.refresh() },
    ) {
        item { SyncBanner(app) }
        if (app.friends.isEmpty()) {
            item {
                EmptyState(Icons.Rounded.People, "No friends yet", "Add people you share costs with. They do not need an account.") {
                    BananaButton("Add friends", { app.sheet = AppSheet.AddFriend }, icon = Icons.Rounded.PersonAdd)
                }
            }
        } else {
            item { PanelList(app.friends, inset = 68.dp) { f -> FriendRow(f) { app.push(Route.Friend(f.id)) } } }
        }
    }
}

// ---------------------------------------------------------------- Activity

@Composable
fun ActivityScreen(app: AppState) {
    val me = app.me?.id ?: ""
    val groupNames = app.groups.associate { it.id to it.name }
    LaunchedEffect(app.activity?.unread) {
        // Mark the feed read a moment after it is seen.
        if ((app.activity?.unread ?: 0) > 0) {
            delay(1500)
            runCatching { Api.sendUnit("POST", "/api/activity/read") }
            app.refresh()
        }
    }
    ScreenScaffold(title = "Activity", onRefresh = { app.refresh() }) {
        item { SyncBanner(app) }
        val items = app.activity?.items ?: emptyList()
        if (items.isEmpty()) {
            item { EmptyState(Icons.Rounded.Notifications, "No activity yet", "Expenses, payments and comments show here.") }
        } else {
            item {
                PanelList(items, inset = 60.dp) { item ->
                    val line = ActivityText.line(item, me, { id -> app.name(id).takeIf { it != "Someone" } }, groupNames)
                    ActivityRow(item, line, route(item)?.let { r -> { app.push(r) } })
                }
            }
        }
    }
}

private fun route(item: ActivityItem): Route? {
    val subject = item.subjectId ?: return null
    if (item.kind.startsWith("expense_") || item.kind.startsWith("payment_") || item.kind == "comment_added") {
        return if (item.kind.endsWith("_deleted")) null else Route.Expense(subject)
    }
    if (item.kind.startsWith("group_") || item.kind.startsWith("member_")) {
        return if (item.kind == "group_deleted") null else item.groupId?.let { Route.Group(it) }
    }
    return null
}

@Composable
private fun ActivityRow(item: ActivityItem, line: ActivityLine, onClick: (() -> Unit)?) {
    ListRow(
        onClick = onClick,
        leading = { Avatar(item.actor?.name ?: "?", item.actor?.id ?: "", 36.dp) },
        trailing = if (!item.read) ({ Box(Modifier.size(9.dp).clip(CircleShape).background(Palette.Banana)) }) else null,
    ) {
        Text(line.text, style = MaterialTheme.typography.bodyMedium)
        line.detail?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.SemiBold,
                color = when (line.tone) {
                    ActivityLine.Tone.OWED -> Palette.Owed
                    ActivityLine.Tone.OWE -> Palette.Owe
                    ActivityLine.Tone.NEUTRAL -> Palette.Muted
                },
            )
        }
        RowSubtitle(Format.relative(item.createdAt))
    }
}

// ---------------------------------------------------------------- Account

@Composable
fun AccountScreen(app: AppState) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val me = app.me
    var name by remember(me) { mutableStateOf(me?.name ?: "") }
    var currency by remember(me) { mutableStateOf(me?.defaultCurrency ?: "USD") }
    var handles by remember(me) { mutableStateOf(me?.paymentHandles ?: PaymentHandles()) }
    var ai by remember { mutableStateOf<AiStatus?>(null) }
    var saving by remember { mutableStateOf(false) }
    var pickCurrency by remember { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        ai = runCatching { Api.get<AiStatus>("/api/ai/status") }.getOrNull()
        app.pro.load()
    }

    fun open(url: String) = context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))

    fun save() {
        saving = true
        scope.launch {
            try {
                app.me = Api.send<Me>("PATCH", "/api/me", buildJsonObject {
                    put("name", name.trim())
                    put("defaultCurrency", currency)
                    put("paymentHandles", AppJson.encodeToJsonElement(PaymentHandles.serializer(), handles))
                })
                app.show("Saved")
                app.refresh()
            } catch (e: Throwable) {
                app.show(ErrorText.message(e))
            } finally {
                saving = false
            }
        }
    }

    ScreenScaffold(title = "Account") {
        item {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.padding(horizontal = 4.dp)) {
                Avatar(me?.name ?: "?", me?.id ?: "", 56.dp)
                Column {
                    Text(me?.name ?: "", style = MaterialTheme.typography.titleLarge)
                    me?.email?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Palette.Muted) }
                }
            }
        }
        item {
            Panel(title = "Profile") {
                InlineField(name, { name = it }, "Name")
                Hairline()
                ListRow(onClick = { pickCurrency = true }, trailing = { Text(currency, color = Palette.Banana, fontWeight = FontWeight.SemiBold) }) {
                    RowTitle("Default currency")
                }
            }
        }
        item {
            Panel(title = "Get paid faster", footer = "Friends who settle up with you see buttons for these apps. OpenSplit never moves money itself.") {
                val fields = listOf<Triple<String, String?, (String?) -> PaymentHandles>>(
                    Triple("Venmo", handles.venmo) { v -> handles.copy(venmo = v) },
                    Triple("PayPal", handles.paypal) { v -> handles.copy(paypal = v) },
                    Triple("Cash App", handles.cashapp) { v -> handles.copy(cashapp = v) },
                    Triple("Revolut", handles.revolut) { v -> handles.copy(revolut = v) },
                    Triple("UPI", handles.upi) { v -> handles.copy(upi = v) },
                    Triple("Monzo", handles.monzo) { v -> handles.copy(monzo = v) },
                )
                fields.forEachIndexed { i, (label, value, set) ->
                    if (i > 0) Hairline()
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(label, modifier = Modifier.padding(start = 16.dp).size(width = 92.dp, height = 20.dp), color = Palette.Muted)
                        InlineField(value ?: "", { handles = set(it.ifBlank { null }) }, "username")
                    }
                }
            }
        }
        item {
            BananaButton("Save", ::save, Modifier.fillMaxWidth(), enabled = !saving && name.isNotBlank(), busy = saving)
        }
        item { ProPanel(app, ai) }
        item {
            Panel {
                ListRow(onClick = { open("https://opensplit.io") }) { RowTitle("Open opensplit.io", color = Palette.Banana) }
                Hairline()
                ListRow(onClick = { open("https://opensplit.io/terms") }) { RowTitle("Terms", color = Palette.Banana) }
                Hairline()
                ListRow(onClick = { open("https://opensplit.io/privacy") }) { RowTitle("Privacy", color = Palette.Banana) }
                Hairline()
                ListRow(onClick = { open("https://github.com/opensplit-io/opensplit") }) { RowTitle("Source code (MIT)", color = Palette.Banana) }
                Hairline()
                ListRow(onClick = { open("mailto:support@opensplit.io") }) { RowTitle("Contact support", color = Palette.Banana) }
            }
        }
        item {
            Panel(footer = "OpenSplit ${BuildConfig.VERSION_NAME}") {
                ListRow(onClick = { confirmSignOut = true }) { RowTitle("Sign out", color = Palette.Danger) }
                Hairline()
                ListRow(onClick = { confirmDelete = true }) { RowTitle("Delete my account", color = Palette.Danger) }
            }
        }
    }

    if (pickCurrency) CurrencyDialog(onDismiss = { pickCurrency = false }, onPick = { currency = it; pickCurrency = false })

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            containerColor = Palette.CardHigh,
            title = { Text("Sign out of OpenSplit?") },
            text = { if (app.outbox.items.isNotEmpty()) Text("${app.outbox.items.size} expenses are not synced yet and will be lost.") },
            confirmButton = { TextButton(onClick = { confirmSignOut = false; scope.launch { app.signOut() } }) { Text("Sign out", color = Palette.Danger) } },
            dismissButton = { TextButton(onClick = { confirmSignOut = false }) { Text("Cancel", color = Palette.Muted) } },
        )
    }
    if (confirmDelete) {
        val play = app.pro.billing?.current?.source == "play"
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            containerColor = Palette.CardHigh,
            title = { Text("Delete your account?") },
            text = {
                Text(
                    "This cannot be undone. Settle up first. Your name, email, sign-in methods and settings are removed; shared expenses stay in your friends’ history as “Deleted user”." +
                        if (play) "\n\nYour Pro subscription is billed by Google Play. Cancel it in the Play Store first, or Google keeps charging you." else "",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    scope.launch { runCatching { app.deleteAccount() }.onFailure { app.show(ErrorText.message(it)) } }
                }) { Text("Delete", color = Palette.Danger) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("Cancel", color = Palette.Muted) } },
        )
    }
}

/** Pro: $5 a month for AI receipt reading, bought with Google Play. Everything else is free. */
@Composable
private fun ProPanel(app: AppState, ai: AiStatus?) {
    val context = LocalContext.current
    val store = app.pro
    Panel(
        title = "OpenSplit Pro",
        footer = "Everything is free. Pro adds AI receipt reading, and one Pro member turns it on for their groups. It renews monthly until you cancel in Google Play. It pays for the servers and the stores, nothing more.",
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (store.isPro) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon(Icons.Rounded.AutoAwesome, null, tint = Palette.Banana)
                    Text(
                        if (store.billing?.current?.status == "grace") "You have Pro, but the last payment did not go through. Update your payment method in Google Play to keep it."
                        else "You have Pro.",
                    )
                }
                ai?.let { Text("${it.used} of ${it.quota} receipt scans used this month.", color = Palette.Muted, style = MaterialTheme.typography.bodySmall) }
                store.billing?.current?.expiresAt?.let {
                    Text("Paid until ${Format.longDay(java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneId.systemDefault()).toLocalDate())}.", color = Palette.Muted, style = MaterialTheme.typography.bodySmall)
                }
                if (store.billing?.current?.source == "play") {
                    GhostButton("Manage subscription", {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/account/subscriptions?sku=${BuildConfig.PLAY_PRO_PRODUCT}&package=${context.packageName}")))
                    }, compact = true)
                }
            } else {
                if (ai?.availability?.available == true) {
                    Text(
                        if (ai.availability.via == "own") "Receipt reading uses your own AI key." else "Receipt reading is on for you in some groups, from a Pro member.",
                        color = Palette.Muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    BananaButton("Get Pro", { store.buy(context.findActivity()) }, icon = Icons.Rounded.AutoAwesome, enabled = !store.busy, busy = store.busy, compact = true)
                    Spacer(Modifier.size(12.dp))
                    Text(store.priceText, color = Palette.Muted)
                }
                TextButton(onClick = { store.restore() }, enabled = !store.busy) { Text("Restore purchases", color = Palette.Banana) }
            }
            store.message?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Palette.Muted) }
        }
    }
}

