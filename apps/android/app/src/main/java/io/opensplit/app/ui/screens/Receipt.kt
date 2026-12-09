package io.opensplit.app.ui.screens

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.speech.RecognizerIntent
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DocumentScanner
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Functions
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import io.opensplit.app.core.AiStatus
import io.opensplit.app.core.Api
import io.opensplit.app.core.ApiError
import io.opensplit.app.core.AppState
import io.opensplit.app.core.ErrorText
import io.opensplit.app.core.Format
import io.opensplit.app.core.Receipt
import io.opensplit.app.core.ReceiptItem
import io.opensplit.app.core.SavedExpense
import io.opensplit.app.core.insertDictated
import io.opensplit.app.ui.Avatar
import io.opensplit.app.ui.BananaButton
import io.opensplit.app.ui.CurrencyChip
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
import io.opensplit.app.ui.QrCode
import io.opensplit.app.ui.RowSubtitle
import io.opensplit.app.ui.RowTitle
import io.opensplit.app.ui.Segmented
import io.opensplit.app.ui.SheetScaffold
import io.opensplit.app.ui.TabularNumbers
import io.opensplit.app.ui.findActivity
import io.opensplit.app.ui.shareText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.ByteArrayOutputStream
import java.time.LocalDate

/** Remembered once the person allows AI reading (the same rule as iOS). */
private const val AI_CONSENT_KEY = "aiShareConsent"
private const val AI_CONSENT_TEXT = "To read a receipt, OpenSplit sends the photo to Anthropic, an AI company. When you say who had what, your words and the names of the people on the receipt go too. It is used only to sort this receipt. See the Privacy Policy at opensplit.io/privacy."

/** A nod to the Japan trip. The names must match the people on the receipt. */
private const val WORDS_PLACEHOLDER = "e.g. Sara had oolong tea, Ray had oil noodles, Kevin had a beer, Chad had the hot potato, Dan had a yuzu cocktail"

/**
 * Split a receipt. Everyone opens the same receipt on their own phone (link or
 * QR code) and taps what they had; the list updates live. You can also claim
 * for someone else ("paint mode"): pick the person, then tap their items.
 */
@Composable
fun ReceiptSheet(app: AppState, receiptId: String, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val meId = app.me?.id ?: ""
    var receipt by remember { mutableStateOf<Receipt?>(null) }
    var ai by remember { mutableStateOf<AiStatus?>(null) }
    var active by remember { mutableStateOf(meId) }
    var busy by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var mode by remember { mutableStateOf("split") } // split, edit, save, share
    /** The "who had what" field, with its cursor, so dictation goes in where the cursor is. */
    var wordsField by remember { mutableStateOf(TextFieldValue("")) }
    val words = wordsField.text
    /** The selection when Dictate was tapped: the speech screen's result goes there. */
    var dictateAt by remember { mutableStateOf(TextRange.Zero) }
    val aiOn = ai?.availability?.available == true
    val shareUrl = Api.url("/receipts/$receiptId").replace(Regex("^http://10\\.0\\.2\\.2:\\d+"), "https://opensplit.io")

    suspend fun load() {
        try {
            val loaded = Api.get<Receipt>("/api/receipts/$receiptId")
            receipt = loaded
            if (ai == null) ai = runCatching { Api.get<AiStatus>("/api/ai/status" + (loaded.groupId?.let { "?groupId=$it" } ?: "")) }.getOrNull()
            error = null
        } catch (e: Throwable) {
            error = ErrorText.message(e)
        }
    }

    LaunchedEffect(app.revision) { load() }

    fun run(key: String, task: suspend () -> Receipt, after: suspend () -> Unit = {}) {
        busy = key
        error = null
        scope.launch {
            try {
                receipt = task()
                after()
            } catch (e: Throwable) {
                error = ErrorText.message(e)
                if ((e as? ApiError)?.code == "version_conflict") load()
            } finally {
                busy = null
            }
        }
    }

    // Google Play's user data policy (and App Review 5.1.2(i) on iOS): ask before
    // anything goes to the AI. "Allow" is remembered; "Not now" sends nothing.
    val consentPrefs = remember { context.getSharedPreferences("ai", Context.MODE_PRIVATE) }
    var pendingAI by remember { mutableStateOf<(() -> Unit)?>(null) }
    fun withConsent(action: () -> Unit) {
        if (consentPrefs.getBoolean(AI_CONSENT_KEY, false)) action() else pendingAI = action
    }

    fun sendScan() = run("scan", { Api.send<Receipt>("POST", "/api/receipts/$receiptId/scan") }, { app.show("Receipt read. Check the items.") })
    fun scan() = withConsent { sendScan() }

    fun upload(bitmap: Bitmap) {
        busy = "upload"
        error = null
        scope.launch {
            try {
                val bytes = withContext(Dispatchers.Default) { prepareForUpload(bitmap) }
                receipt = Api.upload<Receipt>("/api/receipts/$receiptId/image", bytes, "image/jpeg")
                busy = null
                if (aiOn && receipt?.items?.isEmpty() == true) scan()
            } catch (e: Throwable) {
                error = ErrorText.message(e)
            } finally {
                if (busy == "upload") busy = null
            }
        }
    }

    fun uploadUri(uri: Uri) {
        scope.launch {
            val bitmap = withContext(Dispatchers.IO) {
                runCatching { context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) } }.getOrNull()
            }
            if (bitmap == null) error = ErrorText.message("bad_image_type") else upload(bitmap)
        }
    }

    // ML Kit's document scanner: finds the receipt's edges and flattens it (VisionKit on iOS).
    val scanner = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            GmsDocumentScanningResult.fromActivityResultIntent(result.data)?.pages?.firstOrNull()?.imageUri?.let { uploadUri(it) }
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let { uploadUri(it) } }

    // Dictation: Android's own speech screen (it asks for the microphone itself). Like the iPhone
    // keyboard, the words go in at the cursor, or replace the selected text.
    val dictate = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val spoken = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.trim()
        if (result.resultCode == Activity.RESULT_OK && !spoken.isNullOrEmpty()) {
            val (text, cursor) = insertDictated(wordsField.text, dictateAt.min, dictateAt.max, spoken)
            wordsField = TextFieldValue(text, TextRange(cursor))
        }
    }

    fun startDictation() {
        dictateAt = wordsField.selection
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, "Say who had what")
        try {
            dictate.launch(intent)
        } catch (_: ActivityNotFoundException) {
            error = "Dictation is not available on this phone. Use the microphone on the keyboard instead."
        }
    }

    fun openScanner() {
        val options = GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(true)
            .setPageLimit(1)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .build()
        GmsDocumentScanning.getClient(options).getStartScanIntent(context.findActivity())
            .addOnSuccessListener { scanner.launch(IntentSenderRequest.Builder(it).build()) }
            .addOnFailureListener { error = "The document scanner is not available on this phone. Choose a photo instead." }
    }

    fun tap(item: ReceiptItem) {
        val mine = item.claims.firstOrNull { it.userId == active }
        val units = mine?.weight?.toDoubleOrNull()?.toInt() ?: 0
        // One tap claims; for "3 beers" each tap adds one more, up to the count, then removes.
        val next = if (mine == null) JsonPrimitive("1") else if (item.quantity > 1 && units < item.quantity) JsonPrimitive((units + 1).toString()) else JsonNull
        run("claim", {
            Api.send<Receipt>("PUT", "/api/receipts/$receiptId/claims", buildJsonObject {
                put("itemId", item.id)
                put("userId", active)
                put("weight", next)
            })
        })
    }

    pendingAI?.let { action ->
        AlertDialog(
            onDismissRequest = { pendingAI = null },
            title = { Text("Let AI read your receipts?") },
            text = { Text(AI_CONSENT_TEXT) },
            confirmButton = {
                TextButton(onClick = {
                    consentPrefs.edit().putBoolean(AI_CONSENT_KEY, true).apply()
                    pendingAI = null
                    action()
                }) { Text("Allow", color = Palette.Banana) }
            },
            dismissButton = { TextButton(onClick = { pendingAI = null }) { Text("Not now", color = Palette.Muted) } },
            containerColor = Palette.CardHigh,
        )
    }

    val r = receipt
    when (mode) {
        "edit" -> if (r != null) {
            ReceiptItemsEditor(r, onClose = { mode = "split" }) { receipt = it; mode = "split" }
            return
        }
        "save" -> if (r != null) {
            ReceiptSaveSheet(app, r, onClose = { mode = "split" }) {
                onClose()
                app.show("Saved. Everyone’s balance is updated.")
                scope.launch { app.refresh() }
            }
            return
        }
        "share" -> {
            SheetScaffold(title = "Claim on your own phone", onClose = { mode = "split" }) {
                Column(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    Text(
                        if (r?.groupId != null) "Everyone in the group can scan this and tap what they had. The list updates on every phone."
                        else "The people in this receipt can open it and tap what they had.",
                        color = Palette.Muted,
                        textAlign = TextAlign.Center,
                    )
                    QrCode(shareUrl, 220.dp)
                    BananaButton("Share the link", { context.shareText(shareUrl, "Split this receipt on OpenSplit") }, icon = Icons.Rounded.Share)
                }
            }
            return
        }
    }

    SheetScaffold(
        title = r?.merchant ?: "Split a receipt",
        onClose = onClose,
        actions = {
            if (r != null && r.status != "saved" && r.items.isNotEmpty()) IconButton(onClick = { mode = "share" }) { Icon(Icons.Rounded.QrCode2, "Share") }
        },
    ) {
        if (r == null) {
            if (error != null) EmptyState(Icons.Rounded.ReceiptLong, "Could not open this receipt", error!!) else Loading()
            return@SheetScaffold
        }
        val saved = r.status == "saved"
        if (saved) {
            Panel { ListRow(leading = { Icon(Icons.Rounded.CheckCircle, null, tint = Palette.Owed) }) { RowTitle("This receipt is saved as an expense.", color = Palette.Owed) } }
        } else {
            Panel {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(Palette.Banana.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
                        Icon(Icons.Rounded.ReceiptLong, null, tint = Palette.Banana)
                    }
                    Text(
                        when {
                            busy == "scan" -> "Reading the receipt… this takes a few seconds."
                            aiOn && ai?.availability?.via == "shared" -> "Someone in this group shares their receipt scans with you. Take a photo and the items fill in by themselves."
                            aiOn && ai?.availability?.via == "operator" -> "Take a photo and the items fill in by themselves. Uses 1 of your ${ai?.credits ?: 0} receipt scans."
                            aiOn -> "Take a photo and the items fill in by themselves."
                            else -> "Type the items, then everyone taps what they had."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = Palette.Muted,
                    )
                }
                if (busy == "scan" || busy == "upload") LinearProgressIndicator(Modifier.fillMaxWidth(), color = Palette.Banana, trackColor = Palette.CardHigh)
                Hairline()
                ListRow(onClick = ::openScanner, leading = { Icon(Icons.Rounded.DocumentScanner, null, tint = Palette.Banana) }) { RowTitle(if (r.hasImage) "Scan again" else "Scan the receipt", color = Palette.Banana) }
                Hairline()
                ListRow(onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, leading = { Icon(Icons.Rounded.PhotoLibrary, null, tint = Palette.Banana) }) { RowTitle("Choose a photo", color = Palette.Banana) }
                if (r.hasImage && aiOn) {
                    Hairline()
                    ListRow(onClick = { if (busy == null) scan() }, leading = { Icon(Icons.Rounded.AutoAwesome, null, tint = Palette.Banana) }) { RowTitle(if (r.items.isEmpty()) "Read it" else "Read again", color = Palette.Banana) }
                }
                Hairline()
                ListRow(onClick = { mode = "edit" }, leading = { Icon(Icons.Rounded.Edit, null, tint = Palette.Banana) }) { RowTitle(if (r.items.isEmpty()) "Type the items" else "Edit items", color = Palette.Banana) }
            }
        }
        ErrorNote(error)
        val printed = r.printedTotal
        if (printed != null && r.items.isNotEmpty() && printed != r.grandTotal) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xFF3A2A00)).padding(12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon(Icons.Rounded.Warning, null, tint = Palette.BananaDeep)
                Text(
                    "The receipt says ${Format.money(printed, r.currency)}, but the items add up to ${Format.money(r.grandTotal, r.currency)}. Check the items and the tip.",
                    style = MaterialTheme.typography.bodySmall,
                    color = Palette.BananaLight,
                )
            }
        }

        if (r.items.isNotEmpty()) {
            if (!saved) {
                Column {
                    Text("CLAIMING FOR", style = MaterialTheme.typography.labelMedium, color = Palette.Muted, modifier = Modifier.padding(start = 16.dp, bottom = 8.dp))
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        r.people.forEach { p ->
                            val on = active == p.id
                            Row(
                                Modifier
                                    .clip(CircleShape)
                                    .background(if (on) Palette.Banana else Palette.Card)
                                    .border(1.dp, if (on) Palette.Banana else Color.White.copy(alpha = 0.1f), CircleShape)
                                    .clickable { active = p.id }
                                    .padding(start = 4.dp, end = 12.dp, top = 4.dp, bottom = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Avatar(p.name, p.id, 26.dp)
                                Text(if (p.id == meId) "You" else p.firstName, color = if (on) Palette.OnBanana else Palette.Text, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                    Text(
                        if (active == meId) "Tap what you had. Tap more items to share them. For “3 beers”, tap again for each one."
                        else "Tap the items ${r.people.firstOrNull { it.id == active }?.firstName ?: "they"} had.",
                        style = MaterialTheme.typography.bodySmall,
                        color = Palette.Muted,
                        modifier = Modifier.padding(start = 16.dp, top = 8.dp),
                    )
                }
            }

            Panel(title = "Items") {
                r.items.forEachIndexed { i, item ->
                    if (i > 0) Hairline()
                    val mine = item.claims.any { it.userId == active }
                    ListRow(
                        onClick = if (saved || busy == "claim") null else ({ tap(item) }),
                        highlight = mine,
                        trailing = { Text(Format.money(item.amount, r.currency), style = MaterialTheme.typography.bodyLarge.merge(TabularNumbers)) },
                    ) {
                        RowTitle((if (item.quantity > 1) "${item.quantity}× " else "") + item.name)
                        if (item.claims.isEmpty()) {
                            Text("nobody yet", style = MaterialTheme.typography.bodySmall, color = Palette.BananaDeep)
                        } else {
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                item.claims.forEach { c ->
                                    val person = r.people.firstOrNull { it.id == c.userId }
                                    Text(
                                        (if (c.userId == meId) "You" else person?.firstName ?: "?") + (if (item.quantity > 1 && c.weight != "1") " ×${c.weight}" else ""),
                                        fontSize = 11.sp,
                                        modifier = Modifier.clip(CircleShape).background(Palette.CardHigh).padding(horizontal = 8.dp, vertical = 2.dp),
                                    )
                                }
                            }
                        }
                    }
                }
                r.extras.forEach { extra ->
                    Hairline()
                    ListRow(trailing = {
                        Text(
                            extra.percent?.let { "$it%" } ?: extra.amount?.let { (if (extra.kind == "discount") "−" else "") + "$it ${r.currency}" } ?: "",
                            color = Palette.Muted,
                        )
                    }) { RowSubtitle(extra.kind.replaceFirstChar { it.uppercase() }) }
                }
            }

            Panel(title = if (r.exact) "Each person" else "So far") {
                r.shares.filter { s -> s.items > 0 || r.people.any { it.id == s.userId } }.forEachIndexed { i, s ->
                    if (i > 0) Hairline(60.dp)
                    val person = r.people.firstOrNull { it.id == s.userId }
                    ListRow(
                        leading = { Avatar(person?.name ?: "?", s.userId, 30.dp) },
                        trailing = { Text((if (r.exact || s.total == 0L) "" else "≈ ") + Format.money(s.total, r.currency), style = MaterialTheme.typography.titleSmall.merge(TabularNumbers)) },
                    ) { RowTitle(if (s.userId == meId) "You" else person?.name ?: "Someone") }
                }
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    LinearProgressIndicator(
                        progress = { if (r.subtotal > 0) (r.subtotal - r.unclaimed).toFloat() / r.subtotal else 0f },
                        modifier = Modifier.fillMaxWidth().height(6.dp).clip(CircleShape),
                        color = Palette.Banana,
                        trackColor = Palette.CardHigh,
                    )
                    Text(
                        if (r.unclaimed > 0) "${Format.money(r.unclaimed, r.currency)} not claimed yet" else "Everything is claimed. Total ${Format.money(r.grandTotal, r.currency)}.",
                        style = MaterialTheme.typography.bodySmall,
                        color = Palette.Muted,
                    )
                }
            }

            if (!saved) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    GhostButton("Split the rest evenly", {
                        run("rest", { Api.send<Receipt>("POST", "/api/receipts/$receiptId/split-rest") })
                    }, Modifier.weight(1f), icon = Icons.Rounded.Functions, enabled = r.unclaimed > 0 && busy == null, compact = true)
                    BananaButton("Save as expense", { mode = "save" }, Modifier.weight(1f), icon = Icons.Rounded.CheckCircle, enabled = r.unclaimed == 0L, compact = true)
                }
                if (aiOn) {
                    Panel(title = "Or say who had what", footer = "Type it, or tap Dictate and say it. Use the names of the people on this receipt.") {
                        InlineField(wordsField, { wordsField = it }, WORDS_PLACEHOLDER, singleLine = false)
                        Hairline()
                        ListRow(
                            onClick = if (busy == null) ({ startDictation() }) else null,
                            leading = { Icon(Icons.Rounded.Mic, null, tint = Palette.Banana) },
                        ) { RowTitle("Dictate", color = Palette.Banana) }
                        Hairline()
                        ListRow(
                            onClick = if (words.trim().length >= 3 && busy == null) ({
                                withConsent {
                                    val text = words.trim()
                                    run("assign", { Api.send<Receipt>("POST", "/api/receipts/$receiptId/assign", buildJsonObject { put("text", text) }) }, { wordsField = TextFieldValue("") })
                                }
                            }) else null,
                            leading = { Icon(Icons.Rounded.AutoAwesome, null, tint = Palette.Banana) },
                        ) { RowTitle("Assign", color = if (words.trim().length >= 3) Palette.Banana else Palette.Muted) }
                    }
                }
            }
        }
    }
}

/** At most 2000 px on the long side as JPEG: the text stays sharp, the upload is fast, the AI reads fewer image tokens. */
private fun prepareForUpload(bitmap: Bitmap, maxSide: Int = 2000): ByteArray {
    val longest = maxOf(bitmap.width, bitmap.height)
    val scale = minOf(1f, maxSide.toFloat() / maxOf(longest, 1))
    val scaled = if (scale < 1f) Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt(), (bitmap.height * scale).toInt(), true) else bitmap
    return ByteArrayOutputStream().use { out ->
        scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
        out.toByteArray()
    }
}

private data class ItemRow(val itemId: String?, val name: String, val amount: String, val quantity: Int)
private data class ExtraRow(val kind: String, val isPercent: Boolean, val value: String)

/** Type or fix the items, tax, tip and discounts. */
@Composable
private fun ReceiptItemsEditor(receipt: Receipt, onClose: () -> Unit, onSaved: (Receipt) -> Unit) {
    val scope = rememberCoroutineScope()
    var merchant by remember { mutableStateOf(receipt.merchant ?: "") }
    var currency by remember { mutableStateOf(receipt.currency) }
    val rows = remember {
        mutableStateListOf<ItemRow>().apply {
            addAll(receipt.items.map { ItemRow(it.id, it.name, Format.plain(it.amount, receipt.currency), it.quantity) })
            if (isEmpty()) add(ItemRow(null, "", "", 1))
        }
    }
    val extras = remember { mutableStateListOf<ExtraRow>().apply { addAll(receipt.extras.map { ExtraRow(it.kind, it.percent != null, it.percent ?: it.amount ?: "") }) } }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun save() {
        saving = true
        error = null
        scope.launch {
            try {
                val items = rows.filter { it.name.isNotBlank() || it.amount.isNotBlank() }.map { row ->
                    buildJsonObject {
                        put("name", row.name.trim())
                        put("amount", Format.cleanAmount(row.amount))
                        put("quantity", row.quantity)
                        row.itemId?.let { put("id", it) }
                    }
                }
                val extraList = extras.filter { it.value.isNotBlank() }.map {
                    buildJsonObject {
                        put("kind", it.kind)
                        put(if (it.isPercent) "percent" else "amount", Format.cleanAmount(it.value))
                    }
                }
                onSaved(Api.send<Receipt>("PATCH", "/api/receipts/${receipt.id}", buildJsonObject {
                    put("version", receipt.version)
                    put("currency", currency)
                    put("merchant", if (merchant.isBlank()) JsonNull else JsonPrimitive(merchant.trim()))
                    put("items", JsonArray(items))
                    put("extras", JsonArray(extraList))
                }))
            } catch (e: Throwable) {
                error = ErrorText.message(e)
            } finally {
                saving = false
            }
        }
    }

    SheetScaffold(title = "Items on the receipt", onClose = onClose, confirm = "Save", confirmEnabled = !saving, busy = saving, onConfirm = ::save) {
        Panel {
            Row(verticalAlignment = Alignment.CenterVertically) {
                InlineField(merchant, { merchant = it }, "Where (restaurant or shop)", modifier = Modifier.weight(1f))
                Box(Modifier.padding(end = 12.dp)) { CurrencyChip(currency) { currency = it } }
            }
        }
        Panel(title = "Items") {
            rows.forEachIndexed { i, row ->
                if (i > 0) Hairline()
                Row(Modifier.padding(start = 8.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    // Quantity: tap to step 1, 2, 3… up to 99.
                    Text(
                        "${row.quantity}×",
                        style = MaterialTheme.typography.titleSmall.merge(TabularNumbers),
                        color = Palette.Banana,
                        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { rows[i] = row.copy(quantity = if (row.quantity >= 99) 1 else row.quantity + 1) }.padding(8.dp),
                    )
                    InlineField(row.name, { rows[i] = row.copy(name = it) }, "Item", modifier = Modifier.weight(1f))
                    NumberBox(row.amount, { rows[i] = row.copy(amount = it) }, width = 92.dp)
                    IconButton(onClick = { rows.removeAt(i) }) { Icon(Icons.Rounded.Close, "Remove", tint = Palette.Muted) }
                }
            }
            Hairline()
            ListRow(onClick = { rows.add(ItemRow(null, "", "", 1)) }, leading = { Icon(Icons.Rounded.Add, null, tint = Palette.Banana) }) { RowTitle("Add item", color = Palette.Banana) }
        }
        Panel(title = "Tax, tip, service, discounts", footer = "These are shared in proportion to what each person had.") {
            extras.forEachIndexed { i, extra ->
                if (i > 0) Hairline()
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        MenuPicker("", extra.kind, listOf("tax", "tip", "service", "discount", "other"), { it.replaceFirstChar { c -> c.uppercase() } }, { extras[i] = extra.copy(kind = it) }, Modifier.weight(1f))
                        NumberBox(extra.value, { extras[i] = extra.copy(value = it) }, placeholder = if (extra.isPercent) "0" else "0.00", width = 88.dp)
                        IconButton(onClick = { extras.removeAt(i) }) { Icon(Icons.Rounded.Close, "Remove", tint = Palette.Muted) }
                    }
                    Segmented(listOf(true, false), extra.isPercent, { if (it) "%" else currency }, { extras[i] = extra.copy(isPercent = it) })
                }
            }
            if (extras.isNotEmpty()) Hairline()
            ListRow(onClick = { extras.add(ExtraRow("tip", true, "")) }, leading = { Icon(Icons.Rounded.Add, null, tint = Palette.Banana) }) { RowTitle("Add tax, tip or discount", color = Palette.Banana) }
        }
        ErrorNote(error)
    }
}

@Composable
private fun ReceiptSaveSheet(app: AppState, receipt: Receipt, onClose: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var payer by remember { mutableStateOf(app.me?.id ?: receipt.people.firstOrNull()?.id ?: "") }
    var description by remember { mutableStateOf(receipt.merchant ?: "") }
    var date by remember { mutableStateOf(Format.date(receipt.receiptDate) ?: LocalDate.now()) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    fun name(id: String) = if (id == app.me?.id) "You" else receipt.people.firstOrNull { it.id == id }?.name ?: "Someone"

    fun save() {
        saving = true
        error = null
        scope.launch {
            try {
                Api.send<SavedExpense>("POST", "/api/receipts/${receipt.id}/save", buildJsonObject {
                    put("version", receipt.version)
                    put("payerId", payer)
                    put("date", Format.dayString(date))
                    if (description.isNotBlank()) put("description", description.trim())
                })
                onSaved()
            } catch (e: Throwable) {
                error = ErrorText.message(e)
            } finally {
                saving = false
            }
        }
    }

    SheetScaffold(title = "Save as an expense", onClose = onClose, confirm = "Save", confirmEnabled = !saving && payer.isNotEmpty(), busy = saving, onConfirm = ::save) {
        Panel(footer = "Total ${Format.money(receipt.grandTotal, receipt.currency)}, split by what each person had.") {
            MenuPicker("Who paid the bill", payer, receipt.people.map { it.id }, ::name, { payer = it })
            Hairline()
            InlineField(description, { description = it }, "Description")
            Hairline()
            DateRow("Date", date) { date = it }
        }
        ErrorNote(error)
    }
}

