package io.opensplit.app.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/*
 * API response shapes (see apps/web/src/lib/types.ts and the iOS Models.swift).
 * Amounts are integer minor units; timestamps are milliseconds since 1970.
 * Every field has a default, so a missing or null value never breaks a screen.
 */

val AppJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    explicitNulls = false
    encodeDefaults = true
}

@Serializable data class Amount(val currency: String, val amount: Long)

@Serializable
data class PaymentHandles(
    val venmo: String? = null,
    val paypal: String? = null,
    val cashapp: String? = null,
    val revolut: String? = null,
    val upi: String? = null,
    val monzo: String? = null,
)

@Serializable
data class User(
    val id: String,
    val name: String = "Someone",
    val email: String? = null,
    val isPlaceholder: Boolean = false,
    val paymentHandles: PaymentHandles = PaymentHandles(),
) {
    val firstName: String get() = name.split(" ").firstOrNull { it.isNotBlank() } ?: name
}

@Serializable
data class Me(
    val id: String,
    val name: String = "",
    val email: String? = null,
    val defaultCurrency: String = "USD",
    val paymentHandles: PaymentHandles = PaymentHandles(),
) {
    fun asUser() = User(id, name, email, false, paymentHandles)
}

@Serializable data class SessionResponse(val user: Me, val token: String)

@Serializable data class Providers(val passkey: Boolean = false, val google: Boolean = false, val apple: Boolean = false, val demo: Boolean = false)

@Serializable data class Debt(val from: String, val to: String, val currency: String, val amount: Long)

@Serializable
data class GroupSummary(
    val id: String,
    val name: String = "",
    val type: String = "other",
    val defaultCurrency: String? = null,
    val balance: List<Amount> = emptyList(),
)

/** A group member: a user plus their balance in the group (the JSON is flat). */
@Serializable
data class Member(
    val id: String,
    val name: String = "Someone",
    val email: String? = null,
    val isPlaceholder: Boolean = false,
    val paymentHandles: PaymentHandles = PaymentHandles(),
    val balance: List<Amount> = emptyList(),
) {
    val user: User get() = User(id, name, email, isPlaceholder, paymentHandles)
}

@Serializable
data class SplitGroup(
    val id: String,
    val name: String = "",
    val type: String = "other",
    val simplifyDebts: Boolean = false,
    val whiteboard: String? = null,
    val defaultCurrency: String? = null,
    val version: Int = 0,
    val members: List<Member> = emptyList(),
    val formerMembers: List<Member> = emptyList(),
    val debts: List<Debt> = emptyList(),
)

@Serializable data class Share(val userId: String, val paid: Long = 0, val owed: Long = 0, val net: Long = 0)

@Serializable data class ExpenseItemClaim(val user: String, val weight: String? = null)
@Serializable data class ExpenseItem(val name: String = "", val amount: Long = 0, val claims: List<ExpenseItemClaim> = emptyList())

@Serializable
data class Expense(
    val id: String,
    val groupId: String? = null,
    val description: String = "",
    val currency: String = "USD",
    val total: Long = 0,
    val date: String = "",
    val category: String = "general",
    val notes: String? = null,
    val isPayment: Boolean = false,
    val splitKind: String = "equal",
    val input: JsonElement? = null,
    @SerialName("repeat") val repeatKind: String? = null,
    val receiptKey: String? = null,
    val createdBy: String = "",
    val version: Int = 0,
    val createdAt: Long = 0,
    val deletedAt: Long? = null,
    val shares: List<Share> = emptyList(),
    /** Itemized expenses only. */
    val items: List<ExpenseItem>? = null,
) {
    fun share(of: String): Share? = shares.firstOrNull { it.userId == of }
    val payers: List<Share> get() = shares.filter { it.paid > 0 }
}

@Serializable data class ExpenseList(val expenses: List<Expense> = emptyList())
@Serializable data class ReceiptList(val receipts: List<Receipt> = emptyList())

@Serializable
data class Friend(
    val id: String,
    val name: String = "Someone",
    val email: String? = null,
    val isPlaceholder: Boolean = false,
    val paymentHandles: PaymentHandles = PaymentHandles(),
    val isFriend: Boolean = true,
    val balance: List<Amount> = emptyList(),
) {
    val user: User get() = User(id, name, email, isPlaceholder, paymentHandles)
}

@Serializable data class FriendList(val friends: List<Friend> = emptyList())

@Serializable data class FriendDetail(val friend: User, val balance: List<Amount> = emptyList(), val expenses: List<Expense> = emptyList())

@Serializable
data class Balances(
    val totals: List<Total> = emptyList(),
    val converted: Converted? = null,
    val friends: List<FriendBalance> = emptyList(),
    val groups: List<GroupBalance> = emptyList(),
) {
    @Serializable data class Total(val currency: String, val owe: Long = 0, val owed: Long = 0, val net: Long = 0)
    @Serializable data class Converted(val currency: String, val owe: Long = 0, val owed: Long = 0, val net: Long = 0, val rateDate: String = "")
    @Serializable data class FriendBalance(val user: User, val balance: List<Amount> = emptyList())
    @Serializable data class GroupBalance(val groupId: String, val balance: List<Amount> = emptyList())
}

@Serializable data class GroupList(val groups: List<GroupSummary> = emptyList())

@Serializable
data class ActivityItem(
    val id: String,
    val kind: String = "",
    val groupId: String? = null,
    val subjectId: String? = null,
    val actor: User? = null,
    val data: JsonElement? = null,
    val createdAt: Long = 0,
    val read: Boolean = true,
)

@Serializable data class ActivityFeed(val unread: Int = 0, val items: List<ActivityItem> = emptyList())

@Serializable data class Comment(val id: String, val body: String = "", val createdAt: Long = 0, val user: User? = null)
@Serializable data class CommentList(val comments: List<Comment> = emptyList())

@Serializable
data class InviteInfo(val group: GroupInfo, val inviter: Inviter) {
    @Serializable data class GroupInfo(val id: String, val name: String = "", val memberCount: Int = 0)
    @Serializable data class Inviter(val name: String = "Someone")
}

@Serializable data class InviteLink(val url: String)

@Serializable data class ReceiptClaim(val userId: String, val weight: String = "1")
@Serializable data class ReceiptItem(val id: String, val name: String = "", val amount: Long = 0, val quantity: Int = 1, val claims: List<ReceiptClaim> = emptyList())
@Serializable data class ReceiptExtra(val kind: String, val amount: String? = null, val percent: String? = null)
@Serializable data class ReceiptShare(val userId: String, val items: Long = 0, val total: Long = 0)

@Serializable
data class Receipt(
    val id: String,
    val groupId: String? = null,
    val expenseId: String? = null,
    val status: String = "draft",
    val hasImage: Boolean = false,
    val currency: String = "USD",
    val merchant: String? = null,
    val receiptDate: String? = null,
    val printedTotal: Long? = null,
    val version: Int = 0,
    val people: List<User> = emptyList(),
    val items: List<ReceiptItem> = emptyList(),
    val extras: List<ReceiptExtra> = emptyList(),
    val subtotal: Long = 0,
    val grandTotal: Long = 0,
    val unclaimed: Long = 0,
    val exact: Boolean = false,
    val shares: List<ReceiptShare> = emptyList(),
)

@Serializable
data class AiStatus(
    /** Receipts left: one credit reads one receipt (reading it again is free). */
    val credits: Int = 0,
    val availability: Availability = Availability(),
    /** In a group: whether I let the other members use my credits here (off unless turned on). */
    val sharing: Boolean? = null,
) {
    @Serializable data class Availability(val available: Boolean = false, val reason: String? = null, val via: String? = null)
}

/** The one thing OpenSplit sells: a one-time pack of receipt credits. */
@Serializable data class CreditPack(val credits: Int = 100, val price: String = "$20")

/** GET /api/billing: the credit balance, top-ups, and the id store purchases are tied to. */
@Serializable
data class Billing(
    val credits: Int = 0,
    val pack: CreditPack = CreditPack(),
    val history: List<Entry> = emptyList(),
    val appAccountToken: String = "",
    val play: Play = Play(),
) {
    @Serializable data class Entry(val delta: Int = 0, val reason: String = "", val source: String? = null, val createdAt: Long = 0)
    @Serializable data class Play(val available: Boolean = false)
}

@Serializable data class SavedExpense(val expenseId: String = "")

/** A one-time nonce from the server, asked for before the Google sheet opens. */
@Serializable data class NativeStart(val stateId: String, val nonce: String)
