package io.opensplit.app.core

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import io.opensplit.app.widget.BalanceWidget
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.File

enum class Tab(val label: String) { HOME("Home"), GROUPS("Groups"), FRIENDS("Friends"), ACTIVITY("Activity"), ACCOUNT("Account") }

/** Places a tab can open. */
sealed interface Route {
    data class Group(val id: String) : Route
    data class Friend(val id: String) : Route
    data class Expense(val id: String) : Route
}

data class SettleDraft(
    val groupId: String? = null,
    val from: String? = null,
    val to: String? = null,
    val amount: Long? = null,
    val currency: String? = null,
    val key: String = newClientId(),
)

/** What is on top of the app: a form or a flow that is not part of a tab. */
sealed interface AppSheet {
    data class AddExpense(val groupId: String?, val friendId: String?) : AppSheet
    data class EditExpense(val expense: io.opensplit.app.core.Expense) : AppSheet
    data class SettleUp(val draft: SettleDraft) : AppSheet
    data class ReceiptSplit(val id: String) : AppSheet
    data class Invite(val token: String) : AppSheet
    data object NewGroup : AppSheet
    data object AddFriend : AppSheet
}

/**
 * Everything the main screens show, loaded from the API and cached on disk,
 * so the app opens with the last data even without a connection. The same
 * state as the iOS app's AppState.
 */
class AppState(val context: Context) {
    enum class Phase { LOADING, SIGNED_OUT, SIGNED_IN }

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    var phase by mutableStateOf(Phase.LOADING)
    var me by mutableStateOf<Me?>(null)
    var balances by mutableStateOf<Balances?>(null)
    var groups by mutableStateOf<List<GroupSummary>>(emptyList())
    var friends by mutableStateOf<List<Friend>>(emptyList())
    var activity by mutableStateOf<ActivityFeed?>(null)
    var online by mutableStateOf(true)
    /** A short message at the bottom of the screen. */
    var toast by mutableStateOf<String?>(null)
    /** Bumped after every change, so open detail screens reload. */
    var revision by mutableIntStateOf(0)
    var selectedTab by mutableStateOf(Tab.HOME)
    var sheet by mutableStateOf<AppSheet?>(null)
    private val stacks = mutableStateMapOf<Tab, List<Route>>()
    /** A link the app was opened with before sign-in. */
    private var pendingLink: Uri? = null

    val outbox = Outbox(File(context.filesDir, "outbox.json"))
    val credits = CreditStore(context.applicationContext, this)
    private var live: LiveUpdates? = null
    private var flushJob: Job? = null

    init {
        val connectivity = context.getSystemService(ConnectivityManager::class.java)
        online = connectivity.activeNetwork?.let { connectivity.getNetworkCapabilities(it)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) } ?: false
        connectivity.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                scope.launch {
                    val wasOnline = online
                    online = true
                    if (!wasOnline && phase == Phase.SIGNED_IN) refresh()
                }
            }

            override fun onLost(network: Network) {
                scope.launch { online = false }
            }
        })
    }

    // ---------------------------------------------------------------- start, sign in, sign out

    fun start() {
        scope.launch {
            if (Api.token == null) {
                phase = Phase.SIGNED_OUT
                return@launch
            }
            me = Api.cached<Me>("/api/me")
            loadCached()
            if (me != null) phase = Phase.SIGNED_IN
            try {
                me = Api.get<Me>("/api/me")
                phase = Phase.SIGNED_IN
                afterSignIn()
                refresh()
            } catch (error: ApiError) {
                if (error.isUnauthorized) signOutLocally() else if (me == null) phase = Phase.SIGNED_OUT
            }
        }
    }

    suspend fun signedIn(response: SessionResponse) {
        TokenStore.save(response.token)
        Api.clearCache()
        me = response.user
        phase = Phase.SIGNED_IN
        afterSignIn()
        // The sign-in screen leaves (and cancels its own coroutines) as soon as
        // the phase changes, so the first load runs in the app's scope.
        scope.launch {
            refresh()
            pendingLink?.let {
                pendingLink = null
                handle(it)
            }
        }
    }

    private fun afterSignIn() {
        live?.stop()
        live = LiveUpdates(scope) { scope.launch { refresh() } }.also { it.start() }
        credits.start()
        flushJob?.cancel()
        flushJob = scope.launch {
            while (isActive) {
                delay(20_000)
                if (outbox.items.isNotEmpty()) flushOutbox()
            }
        }
    }

    suspend fun signOut() {
        runCatching { Api.sendUnit("POST", "/api/auth/logout") }
        signOutLocally()
    }

    /** Delete the account on the server (balances must be settled), then sign out here. */
    suspend fun deleteAccount() {
        Api.sendUnit("DELETE", "/api/me", buildJsonObject { put("confirm", true) })
        signOutLocally()
    }

    fun signOutLocally() {
        live?.stop()
        live = null
        credits.stop()
        flushJob?.cancel()
        TokenStore.clear()
        Api.clearCache()
        outbox.clear()
        WidgetStore.save(context, null)
        scope.launch { BalanceWidget.refresh(context) }
        me = null
        balances = null
        groups = emptyList()
        friends = emptyList()
        activity = null
        stacks.clear()
        sheet = null
        selectedTab = Tab.HOME
        phase = Phase.SIGNED_OUT
    }

    // ---------------------------------------------------------------- data

    private fun loadCached() {
        balances = Api.cached<Balances>("/api/balances")
        groups = Api.cached<GroupList>("/api/groups")?.groups ?: emptyList()
        friends = Api.cached<FriendList>("/api/friends")?.friends ?: emptyList()
        activity = Api.cached<ActivityFeed>("/api/activity?limit=50")
    }

    /** Reload the main lists. Safe to call often. */
    suspend fun refresh() {
        if (phase != Phase.SIGNED_IN) return
        flushOutbox()
        coroutineScope {
            val b = async { logged { Api.get<Balances>("/api/balances") } }
            val g = async { logged { Api.get<GroupList>("/api/groups") } }
            val f = async { logged { Api.get<FriendList>("/api/friends") } }
            val a = async { logged { Api.get<ActivityFeed>("/api/activity?limit=50") } }
            b.await()?.let { balances = it }
            g.await()?.let { groups = it.groups }
            f.await()?.let { friends = it.friends }
            a.await()?.let { activity = it }
        }
        revision += 1
        writeWidget()
    }

    /** A load that may fail (offline, server error): keep the last data, and log why. */
    private suspend fun <T> logged(load: suspend () -> T): T? = try {
        load()
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Throwable) {
        android.util.Log.w("OpenSplit", "refresh failed: $e")
        null
    }

    suspend fun flushOutbox() {
        val result = outbox.flush()
        for ((label, code) in result.rejected) show("“$label” could not be saved: ${ErrorText.message(code)}")
        if (result.sent > 0) revision += 1
    }

    fun show(message: String) {
        toast = message
        scope.launch {
            delay(3200)
            if (toast == message) toast = null
        }
    }

    private suspend fun writeWidget() {
        val totals = balances?.totals ?: return
        WidgetStore.save(context, WidgetSnapshot(totals.map { WidgetSnapshot.Line(it.currency, it.owe, it.owed) }, System.currentTimeMillis()))
        BalanceWidget.refresh(context)
    }

    // ---------------------------------------------------------------- names

    /** A display name for a user id: "You", a friend's name, or a group member's name. */
    fun name(id: String, group: SplitGroup? = null, people: List<User> = emptyList()): String {
        if (id == me?.id) return "You"
        people.firstOrNull { it.id == id }?.let { return it.name }
        group?.let { g -> (g.members + g.formerMembers).firstOrNull { it.id == id }?.let { return it.name } }
        friends.firstOrNull { it.id == id }?.let { return it.name }
        balances?.friends?.firstOrNull { it.user.id == id }?.let { return it.user.name }
        return "Someone"
    }

    // ---------------------------------------------------------------- navigation

    fun stack(tab: Tab): List<Route> = stacks[tab] ?: emptyList()

    fun push(route: Route) {
        stacks[selectedTab] = stack(selectedTab) + route
    }

    /** Back: close the sheet, then pop the tab's stack, then go to Home. */
    fun back(): Boolean {
        if (sheet != null) {
            sheet = null
            return true
        }
        val current = stack(selectedTab)
        if (current.isNotEmpty()) {
            stacks[selectedTab] = current.dropLast(1)
            return true
        }
        if (selectedTab != Tab.HOME) {
            selectedTab = Tab.HOME
            return true
        }
        return false
    }

    fun pop() {
        val current = stack(selectedTab)
        if (current.isNotEmpty()) stacks[selectedTab] = current.dropLast(1)
    }

    fun selectTab(tab: Tab) {
        if (tab == selectedTab) stacks[tab] = emptyList() else selectedTab = tab
    }

    /** Links: https://opensplit.io/invite/<token>, /receipts/<id>, and the same with opensplit://. */
    fun handle(uri: Uri) {
        if (phase != Phase.SIGNED_IN) {
            pendingLink = uri
            return
        }
        val parts = ArrayList(uri.pathSegments)
        if (uri.scheme == "opensplit") uri.host?.let { parts.add(0, it) }
        if (parts.size < 2) return
        when (parts[0]) {
            "invite" -> sheet = AppSheet.Invite(parts[1])
            "receipts" -> sheet = AppSheet.ReceiptSplit(parts[1])
        }
    }
}

// ---------------------------------------------------------------- offline outbox

/**
 * Offline outbox, like the web app's: a new expense or payment saved without a
 * connection is kept on the phone and sent when the connection is back. Each
 * item keeps its client id, so sending it twice never makes a copy.
 */
@Serializable
data class OutboxItem(val id: String, val path: String, val body: JsonObject, val label: String, val createdAt: Long)

class Outbox(private val file: File) {
    var items by mutableStateOf(load())
        private set
    private val mutex = Mutex()

    private fun load(): List<OutboxItem> = runCatching { AppJson.decodeFromString<List<OutboxItem>>(file.readText()) }.getOrDefault(emptyList())

    private fun persist() {
        runCatching { file.writeText(AppJson.encodeToString(items)) }
    }

    fun enqueue(id: String, path: String, body: JsonObject, label: String) {
        items = items.filter { it.id != id } + OutboxItem(id, path, body, label, System.currentTimeMillis())
        persist()
    }

    fun clear() {
        items = emptyList()
        persist()
    }

    class Result(var sent: Int = 0, val rejected: MutableList<Pair<String, String>> = ArrayList())

    /** Send everything in order. Stops at the first network or server error. */
    suspend fun flush(): Result = mutex.withLock {
        val result = Result()
        for (item in items.toList()) {
            val body = JsonObject(item.body + ("id" to JsonPrimitive(item.id)))
            try {
                Api.sendUnit("POST", item.path, body)
                items = items.filter { it.id != item.id }
                result.sent += 1
            } catch (error: ApiError) {
                if (error.status in 400..499 && error.status !in listOf(401, 408, 429)) {
                    items = items.filter { it.id != item.id }
                    result.rejected.add(item.label to error.code)
                } else {
                    break
                }
            }
            persist()
        }
        persist()
        result
    }
}

// ---------------------------------------------------------------- live updates

/**
 * One WebSocket to /api/live. The server only says "something changed"; the
 * app then reloads what is on screen. Reconnects with a growing delay.
 */
class LiveUpdates(private val scope: CoroutineScope, private val onChange: () -> Unit) {
    private var socket: WebSocket? = null
    private var stopped = false
    private var delayMs = 1000L
    private var pingJob: Job? = null

    fun start() {
        stopped = false
        connect()
    }

    fun stop() {
        stopped = true
        pingJob?.cancel()
        socket?.close(1000, null)
        socket = null
    }

    private fun connect() {
        if (stopped) return
        val token = Api.token ?: return
        val request = Request.Builder().url(Api.url("/api/live")).header("Authorization", "Bearer $token").build()
        socket = Api.http.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                delayMs = 1000
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text.contains("changed")) onChange()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (webSocket === socket) retry()
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (webSocket === socket) retry()
            }
        })
        pingJob?.cancel()
        pingJob = scope.launch {
            while (isActive) {
                delay(30_000)
                socket?.send("ping")
            }
        }
    }

    private fun retry() {
        if (stopped) return
        val wait = delayMs
        delayMs = (delayMs * 2).coerceAtMost(30_000)
        scope.launch {
            delay(wait)
            connect()
        }
    }
}

// ---------------------------------------------------------------- widget snapshot

/** What the home screen widget shows. The app writes it after every refresh; the widget only reads it. */
@Serializable
data class WidgetSnapshot(val lines: List<Line>, val updatedAt: Long) {
    @Serializable data class Line(val currency: String, val owe: Long, val owed: Long)
}

object WidgetStore {
    private fun prefs(context: Context) = context.getSharedPreferences("widget", Context.MODE_PRIVATE)

    fun save(context: Context, snapshot: WidgetSnapshot?) {
        prefs(context).edit {
            if (snapshot == null) remove("snapshot") else putString("snapshot", AppJson.encodeToString(snapshot))
        }
    }

    fun load(context: Context): WidgetSnapshot? =
        prefs(context).getString("snapshot", null)?.let { runCatching { AppJson.decodeFromString<WidgetSnapshot>(it) }.getOrNull() }
}
