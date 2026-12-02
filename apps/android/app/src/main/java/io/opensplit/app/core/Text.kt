package io.opensplit.app.core

import android.net.Uri
import android.text.format.DateUtils
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import io.opensplit.app.money.MoneyError
import io.opensplit.app.money.currencyExponent
import io.opensplit.app.money.formatAmount
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull
import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

object Format {
    fun exponent(currency: String): Int = runCatching { currencyExponent(currency) }.getOrDefault(2)

    /** "$12.34", "¥1,234", "KWD 1.234": with the currency's real exponent. */
    fun money(minor: Long, currency: String): String {
        val exponent = exponent(currency)
        val value = BigDecimal.valueOf(minor, exponent)
        return try {
            val format = NumberFormat.getCurrencyInstance(Locale.getDefault())
            format.currency = java.util.Currency.getInstance(currency)
            format.minimumFractionDigits = exponent
            format.maximumFractionDigits = exponent
            format.format(value)
        } catch (_: IllegalArgumentException) {
            "$currency ${value.toPlainString()}"
        }
    }

    /** "$5.00 and €3.00". */
    fun amounts(list: List<Amount>): String = joinAnd(list.map { money(kotlin.math.abs(it.amount), it.currency) })

    fun joinAnd(parts: List<String>): String = when (parts.size) {
        0 -> ""
        1 -> parts[0]
        else -> parts.dropLast(1).joinToString(", ") + " and " + parts.last()
    }

    /** A plain decimal for a text field: 1234 USD -> "12.34". */
    fun plain(minor: Long, currency: String): String = runCatching { formatAmount(minor, currency) }.getOrDefault("0")

    fun today(): LocalDate = LocalDate.now()
    fun dayString(date: LocalDate): String = date.toString()
    fun date(day: String?): LocalDate? = day?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

    /** "Nov 28" this year, "Nov 28, 2025" otherwise. */
    fun shortDay(day: String): String {
        val date = date(day) ?: return day
        val pattern = if (date.year == LocalDate.now().year) "MMM d" else "MMM d, yyyy"
        return date.format(DateTimeFormatter.ofPattern(pattern, Locale.getDefault()))
    }

    fun longDay(date: LocalDate): String = date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))

    /** "5 minutes ago" for a millisecond timestamp. */
    fun relative(millis: Long): String =
        DateUtils.getRelativeTimeSpanString(millis, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString()

    /** Text from an amount field: "12,50" and " 12.5 " both become input for the money math. */
    fun cleanAmount(text: String): String = text.trim().replace(',', '.')
}

data class Category(val id: String, val label: String, val emoji: String)

/** The same list as packages/core/src/categories.ts. */
object Categories {
    val all = listOf(
        Category("games", "Games", "🎮"), Category("movies", "Movies", "🎬"),
        Category("music", "Music", "🎵"), Category("sports", "Sports", "⚽"),
        Category("entertainment", "Entertainment - Other", "🎟️"),
        Category("dining", "Dining out", "🍽️"), Category("groceries", "Groceries", "🛒"),
        Category("liquor", "Liquor", "🍷"), Category("food", "Food and drink - Other", "🥡"),
        Category("electronics", "Electronics", "💻"), Category("furniture", "Furniture", "🛋️"),
        Category("household", "Household supplies", "🧻"), Category("maintenance", "Maintenance", "🔧"),
        Category("mortgage", "Mortgage", "🏦"), Category("pets", "Pets", "🐾"),
        Category("rent", "Rent", "🏠"), Category("services", "Services", "🧹"),
        Category("home", "Home - Other", "🏡"), Category("childcare", "Childcare", "🧸"),
        Category("clothing", "Clothing", "👕"), Category("education", "Education", "🎓"),
        Category("gifts", "Gifts", "🎁"), Category("insurance", "Insurance", "🛡️"),
        Category("medical", "Medical expenses", "🩺"), Category("taxes", "Taxes", "🧾"),
        Category("life", "Life - Other", "✨"), Category("bicycle", "Bicycle", "🚲"),
        Category("bus_train", "Bus/train", "🚆"), Category("car", "Car", "🚗"),
        Category("fuel", "Gas/fuel", "⛽"), Category("hotel", "Hotel", "🏨"),
        Category("parking", "Parking", "🅿️"), Category("plane", "Plane", "✈️"),
        Category("taxi", "Taxi", "🚕"), Category("transport", "Transportation - Other", "🧭"),
        Category("cleaning", "Cleaning", "🧽"), Category("electricity", "Electricity", "💡"),
        Category("heat", "Heat/gas", "🔥"), Category("trash", "Trash", "🗑️"),
        Category("internet", "TV/Phone/Internet", "📶"), Category("water", "Water", "💧"),
        Category("utilities", "Utilities - Other", "🔌"), Category("general", "General", "📄"),
        Category("payment", "Payment", "💸"),
    )

    private val byId = all.associateBy { it.id }

    fun get(id: String): Category = byId[id] ?: byId.getValue("general")

    private val hints = listOf(
        "\\b(dinner|lunch|breakfast|brunch|restaurant|cafe|coffee|pizza|sushi|burger|tacos?)\\b" to "dining",
        "\\b(groceries|grocery|supermarket|market)\\b" to "groceries",
        "\\b(beer|wine|drinks?|bar|pub|cocktails?)\\b" to "liquor",
        "\\b(rent|apartment|airbnb)\\b" to "rent",
        "\\b(uber|lyft|taxi|cab)\\b" to "taxi",
        "\\b(train|bus|metro|subway|tram)\\b" to "bus_train",
        "\\b(flight|plane|airline)\\b" to "plane",
        "\\b(hotel|hostel|motel)\\b" to "hotel",
        "\\b(gas|fuel|petrol)\\b" to "fuel",
        "\\b(parking)\\b" to "parking",
        "\\b(movie|movies|cinema)\\b" to "movies",
        "\\b(concert|tickets?|show)\\b" to "entertainment",
        "\\b(electric|electricity|power bill)\\b" to "electricity",
        "\\b(internet|wifi|phone bill)\\b" to "internet",
        "\\b(water bill)\\b" to "water",
        "\\b(gift|present)\\b" to "gifts",
    ).map { (pattern, id) -> Regex(pattern, RegexOption.IGNORE_CASE) to id }

    fun guess(description: String): String = hints.firstOrNull { it.first.containsMatchIn(description) }?.second ?: "general"
}

/** Plain-language text for the API's error codes (the same text as apps/web/src/lib/errors.ts). */
object ErrorText {
    private val messages = mapOf(
        "offline" to "You seem to be offline. Check your connection and try again.",
        "unauthorized" to "Please sign in again.",
        "not_found" to "That no longer exists, or you do not have access to it.",
        "bad_request" to "Something in the form is not right.",
        "bad_email" to "That email address does not look right.",
        "code_invalid" to "That code is wrong or has expired. Ask for a new one.",
        "too_many_codes" to "Too many codes were sent. Wait a while and try again.",
        "code_cooldown" to "A code was just sent. Check your email, or wait a minute for a new one.",
        "passkey_invalid" to "The passkey could not be checked. Try again.",
        "passkey_unknown" to "This passkey is not known here. Create an account or use another sign-in method.",
        "passkey_exists" to "That passkey is already saved.",
        "challenge_invalid" to "This took too long. Start again with a new code.",
        "state_invalid" to "This sign-in took too long. Start again.",
        "link_required" to "This email belongs to an account that only signs in with Apple or Google.",
        "email_taken" to "An account already uses that email.",
        "email_unavailable" to "That email cannot be used.",
        "turnstile_required" to "Create your account with Google in the app, or with a passkey on opensplit.io.",
        "not_a_friend" to "You can only add your friends here.",
        "not_a_member" to "Everyone in a group expense must be in the group.",
        "actor_not_in_expense" to "You must be part of an expense outside a group.",
        "not_settled" to "Settle up first. This person still has a balance.",
        "nothing_owed" to "This friend does not owe you anything.",
        "no_email" to "This friend has no email address yet.",
        "reminded_recently" to "You already sent a reminder today.",
        "version_conflict" to "Someone else changed this at the same time. Your view is now up to date: check it and save again.",
        "deleted" to "This expense was deleted.",
        "duplicate_user" to "The same person is in there twice.",
        "receipt_saved" to "This receipt is already saved as an expense.",
        "no_image" to "Add a photo of the receipt first.",
        "not_a_receipt" to "That photo does not look like a receipt. Try a sharper photo, or type the items.",
        "unassigned_items" to "Some items have nobody yet. Claim them, or use “Split the rest evenly”.",
        "credits_required" to "You are out of receipt credits. Type the items (always free), or top up in Account.",
        "needs_key" to "This server has no AI key. You can still type the items.",
        "purchase_pending" to "The payment is still pending. Your credits arrive when it goes through.",
        "ai_failed" to "The AI could not read this. Try again, or type the items.",
        "image_too_large" to "That photo is too large.",
        "bad_image_type" to "That file is not a photo we can read.",
        "invite_invalid" to "This invite link is no longer valid.",
        "google_failed" to "Google sign-in did not finish. Try again.",
        "billing_unavailable" to "Buying receipt credits is not set up on this server yet.",
        "purchase_other_account" to "This purchase belongs to another OpenSplit account.",
        // Money core codes
        "bad_amount" to "Enter an amount above zero.",
        "too_many_decimals" to "That currency does not use that many decimals.",
        "unknown_currency" to "That currency is not supported.",
        "negative_amount" to "Amounts cannot be negative here.",
        "no_participants" to "Choose at least one person to split with.",
        "sum_mismatch" to "The amounts do not add up to the total.",
        "percent_total" to "The percentages must add up to 100%.",
        "zero_weights" to "Give at least one person a share.",
        "adjustment_exceeds_total" to "The adjustments are larger than the total.",
        "negative_share" to "A discount makes someone’s share negative.",
        "unassigned_item" to "Every item needs at least one person.",
        "paid_mismatch" to "What people paid must add up to the total.",
        "bad_date" to "That date does not exist.",
        "unsafe_integer" to "That amount is too large.",
        "unbalanced" to "The amounts do not balance. Check the split and who paid.",
    )

    /** The part of the expense form an error belongs to (the same map as `fieldFor` in apps/web/src/lib/split-form.ts). */
    enum class FormField { DESCRIPTION, AMOUNT, PEOPLE, PAYER, SPLIT }

    private val fields = mapOf(
        "bad_amount" to FormField.AMOUNT,
        "too_many_decimals" to FormField.AMOUNT,
        "negative_amount" to FormField.AMOUNT,
        "unsafe_integer" to FormField.AMOUNT,
        "unknown_currency" to FormField.AMOUNT,
        "no_participants" to FormField.PEOPLE,
        "not_a_member" to FormField.PEOPLE,
        "not_a_friend" to FormField.PEOPLE,
        "actor_not_in_expense" to FormField.PEOPLE,
        "paid_mismatch" to FormField.PAYER,
        "sum_mismatch" to FormField.SPLIT,
        "percent_total" to FormField.SPLIT,
        "zero_weights" to FormField.SPLIT,
        "adjustment_exceeds_total" to FormField.SPLIT,
        "negative_share" to FormField.SPLIT,
        "unassigned_item" to FormField.SPLIT,
    )

    /** The error code inside an API or money error, if it has one. */
    fun code(error: Throwable): String? = when (error) {
        is ApiError -> error.code
        is MoneyError -> error.code.code
        else -> null
    }

    /** Which field an error belongs to, or null for errors about the whole form. */
    fun fieldFor(error: Throwable): FormField? = code(error)?.let { fields[it] }

    fun message(code: String, status: Int = 400): String =
        messages[code] ?: if (status >= 500) "Something went wrong on our side. Try again." else "Something went wrong. Try again."

    fun message(error: Throwable): String = when (error) {
        is ApiError -> message(error.code, error.status)
        is MoneyError -> message(error.code.code)
        is NoCredentialException -> "There is no OpenSplit passkey on this phone. Create an account, or sign in another way."
        is GetCredentialException -> error.errorMessage?.toString() ?: "Sign-in did not finish. Try again."
        is CreateCredentialException -> error.errorMessage?.toString() ?: "The passkey could not be saved. Try again."
        else -> error.message ?: "Something went wrong. Try again."
    }
}

// ---------------------------------------------------------------- JSON helpers for loose data

fun JsonElement?.field(key: String): JsonElement? = (this as? JsonObject)?.get(key)
val JsonElement?.string: String? get() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
val JsonElement?.long: Long? get() = (this as? JsonPrimitive)?.longOrNull
val JsonElement?.bool: Boolean? get() = (this as? JsonPrimitive)?.booleanOrNull
val JsonElement?.array: List<JsonElement>? get() = this as? JsonArray

/** One line of the activity feed, in the same words as the web app (apps/web/src/lib/activity-text.ts). */
data class ActivityLine(val text: String, val detail: String?, val tone: Tone) {
    enum class Tone { OWED, OWE, NEUTRAL }
}

object ActivityText {
    fun line(item: ActivityItem, me: String, names: (String) -> String?, groups: Map<String, String>): ActivityLine {
        val actor = if (item.actor?.id == me) "You" else (item.actor?.name ?: "Someone")
        fun who(id: String?): String = if (id == null) "someone" else if (id == me) "you" else (names(id) ?: "someone")
        val data = item.data
        val groupName = item.groupId?.let { groups[it] } ?: data.field("name").string
        val inGroup = if (item.groupId != null && groupName != null) " in \"$groupName\"" else ""
        val quoted = data.field("description").string?.let { "\"$it\"" } ?: "an expense"
        val currency = data.field("currency").string

        var detail: String? = null
        var tone = ActivityLine.Tone.NEUTRAL
        val net = data.field("nets").field(me).long
        if (net != null && currency != null) {
            when {
                net > 0 -> { detail = "You get back ${Format.money(net, currency)}"; tone = ActivityLine.Tone.OWED }
                net < 0 -> { detail = "You owe ${Format.money(-net, currency)}"; tone = ActivityLine.Tone.OWE }
                else -> detail = "You do not owe anything"
            }
        }
        fun plain(text: String) = ActivityLine(text, null, ActivityLine.Tone.NEUTRAL)
        fun withDetail(text: String) = ActivityLine(text, detail, tone)

        return when (item.kind) {
            "expense_added" -> withDetail("$actor added $quoted$inGroup.")
            "expense_updated" -> withDetail("$actor updated $quoted$inGroup.")
            "expense_deleted" -> plain("$actor deleted $quoted$inGroup.")
            "expense_restored" -> withDetail("$actor restored $quoted$inGroup.")
            "payment_added", "payment_updated", "payment_deleted", "payment_restored" -> {
                val verb = mapOf("payment_added" to "recorded", "payment_updated" to "updated", "payment_deleted" to "deleted", "payment_restored" to "restored").getValue(item.kind)
                val amount = currency?.let { Format.money(kotlin.math.abs(data.field("total").long ?: 0), it) } ?: ""
                val fromId = data.field("from").string
                val from = if (fromId == me) "You" else who(fromId).replaceFirstChar { it.uppercase() }
                val text = "$actor $verb a payment: $from paid ${who(data.field("to").string)} $amount$inGroup."
                if (item.kind == "payment_deleted") plain(text) else withDetail(text)
            }
            "comment_added" -> plain("$actor commented on $quoted: \"${data.field("comment").string ?: ""}\"")
            "group_created" -> plain("$actor created the group \"${groupName ?: ""}\".")
            "group_updated" -> when {
                data.field("simplifyDebts").bool == true -> plain("$actor turned on \"simplify debts\"$inGroup.")
                data.field("simplifyDebts").bool == false -> plain("$actor turned off \"simplify debts\"$inGroup.")
                data.field("name").string != null -> plain("$actor renamed the group to \"${data.field("name").string}\".")
                data.field("fields").array?.any { it.string == "whiteboard" } == true -> plain("$actor updated the whiteboard$inGroup.")
                else -> plain("$actor updated the settings$inGroup.")
            }
            "group_deleted" -> plain("$actor deleted the group \"${groupName ?: ""}\".")
            "group_restored" -> plain("$actor restored the group \"${groupName ?: ""}\".")
            "member_added" -> {
                val list = (data.field("members").array ?: emptyList()).map { m -> if (m.field("id").string == me) "you" else (m.field("name").string ?: "someone") }
                plain("$actor added ${list.joinToString(", ")}$inGroup.")
            }
            "member_removed" -> plain("$actor removed ${who(item.subjectId)}$inGroup.")
            "member_left" -> plain("$actor left$inGroup.")
            "member_joined" -> plain("$actor joined$inGroup with an invite link.")
            "friend_added" -> {
                val list = (data.field("friends").array ?: emptyList()).map { f -> if (f.field("id").string == me) "you" else (f.field("name").string ?: "someone") }
                plain("$actor added ${list.joinToString(", ")} as a friend.")
            }
            "reminder_sent" -> plain("$actor sent ${who(item.subjectId)} a reminder to settle up.")
            else -> plain("$actor made a change$inGroup.")
        }
    }
}

/**
 * Settle-up links that open a payment app with the amount filled in (ported
 * from packages/core/src/payment-links.ts). OpenSplit never moves money; the
 * person pays in their own app, then records the payment.
 */
data class PaymentLink(val app: String, val label: String, val appUrl: String?, val webUrl: String)

object PaymentLinks {
    private val order = listOf("venmo", "paypal", "cashapp", "revolut", "upi", "monzo")
    private val labels = mapOf("venmo" to "Venmo", "paypal" to "PayPal", "cashapp" to "Cash App", "revolut" to "Revolut", "upi" to "UPI", "monzo" to "Monzo")
    private val currencies: Map<String, List<String>?> = mapOf(
        "venmo" to listOf("USD"), "cashapp" to listOf("USD", "GBP"), "paypal" to null, "revolut" to null, "upi" to listOf("INR"), "monzo" to listOf("GBP"),
    )

    fun supports(app: String, currency: String): Boolean {
        if (app !in currencies) return false
        return currencies[app]?.contains(currency) ?: true
    }

    private fun clean(handle: String): String {
        var h = handle.trim()
        if (h.startsWith("@") || h.startsWith("$")) h = h.substring(1)
        return h.filter { it.code < 128 && (it.isLetterOrDigit() || it in "._@-") }
    }

    private fun handle(handles: PaymentHandles, app: String): String? = when (app) {
        "venmo" -> handles.venmo
        "paypal" -> handles.paypal
        "cashapp" -> handles.cashapp
        "revolut" -> handles.revolut
        "upi" -> handles.upi
        "monzo" -> handles.monzo
        else -> null
    }

    /** `value` is the plain decimal amount ("12.50"). */
    fun links(handles: PaymentHandles, value: String, currency: String, note: String): List<PaymentLink> {
        val memo = Uri.encode(note.take(100))
        val out = ArrayList<PaymentLink>()
        for (app in order) {
            val raw = handle(handles, app) ?: continue
            if (!supports(app, currency)) continue
            val h = clean(raw)
            if (h.isEmpty()) continue
            val encoded = Uri.encode(h, "._-")
            val label = labels.getValue(app)
            when (app) {
                "venmo" -> out.add(PaymentLink(app, label, "venmo://paycharge?txn=pay&recipients=$encoded&amount=$value&note=$memo", "https://venmo.com/$encoded?txn=pay&amount=$value&note=$memo"))
                "paypal" -> out.add(PaymentLink(app, label, null, "https://paypal.me/$encoded/$value$currency"))
                "cashapp" -> out.add(PaymentLink(app, label, null, "https://cash.app/$$encoded/$value"))
                "revolut" -> out.add(PaymentLink(app, label, null, "https://revolut.me/$encoded"))
                "upi" -> "upi://pay?pa=$encoded&am=$value&cu=$currency&tn=$memo".let { out.add(PaymentLink(app, label, it, it)) }
                "monzo" -> out.add(PaymentLink(app, label, null, "https://monzo.me/$encoded/$value"))
            }
        }
        return out
    }
}

fun lowerYou(name: String): String = if (name == "You") "you" else name
