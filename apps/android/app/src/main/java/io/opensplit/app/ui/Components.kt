package io.opensplit.app.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.graphics.Bitmap
import android.provider.Settings
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.Flight
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.House
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import io.opensplit.app.core.Amount
import io.opensplit.app.core.AppState
import io.opensplit.app.core.Format

fun Context.findActivity(): Activity {
    var context = this
    while (context is ContextWrapper) {
        if (context is Activity) return context
        context = context.baseContext
    }
    error("no activity")
}

fun Context.shareText(text: String, title: String? = null) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    if (title != null) send.putExtra(Intent.EXTRA_TITLE, title)
    startActivity(Intent.createChooser(send, title))
}

// ---------------------------------------------------------------- buttons

/** The main button: a banana-yellow pill with black text, like the iOS app's `.banana` style. */
@Composable
fun BananaButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    busy: Boolean = false,
    compact: Boolean = false,
) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.97f else 1f, label = "press")
    val active = enabled && !busy
    Box(
        modifier = modifier
            .scale(scale)
            .alpha(if (active) 1f else 0.45f)
            .shadow(if (active) 14.dp else 0.dp, CircleShape, ambientColor = Palette.Glow, spotColor = Palette.Glow)
            .clip(CircleShape)
            .background(BananaGradient)
            .border(0.5.dp, Color.White.copy(alpha = 0.35f), CircleShape)
            .clickable(interactionSource = source, indication = null, enabled = active, role = Role.Button, onClick = onClick)
            .padding(horizontal = if (compact) 16.dp else 22.dp, vertical = if (compact) 9.dp else 13.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (busy) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), color = Palette.OnBanana, strokeWidth = 2.dp)
            } else if (icon != null) {
                Icon(icon, contentDescription = null, tint = Palette.OnBanana, modifier = Modifier.size(18.dp))
            }
            Text(text, color = Palette.OnBanana, fontWeight = FontWeight.SemiBold, fontSize = if (compact) 14.sp else 16.sp)
        }
    }
}

/** A quieter pill: dark glass with a hairline border. */
@Composable
fun GhostButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    compact: Boolean = false,
    tint: Color = Palette.Text,
) {
    Box(
        modifier = modifier
            .alpha(if (enabled) 1f else 0.45f)
            .clip(CircleShape)
            .background(Color.White.copy(alpha = 0.06f))
            .border(1.dp, Color.White.copy(alpha = 0.12f), CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = if (compact) 14.dp else 20.dp, vertical = if (compact) 9.dp else 13.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (icon != null) Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
            Text(text, color = tint, fontWeight = FontWeight.SemiBold, fontSize = if (compact) 14.sp else 16.sp)
        }
    }
}

// ---------------------------------------------------------------- cards and rows

/** The red for a field with an error, on black. */
val ErrorRed = Color(0xFFFF6B6B)

/**
 * A rounded card on black, like an inset grouped list section on iOS. With
 * `error`, the card gets a red border and the message shows under it in
 * place of the footer; each change of `shake` then shakes the card once.
 */
@Composable
fun Panel(
    modifier: Modifier = Modifier,
    title: String? = null,
    footer: String? = null,
    error: String? = null,
    shake: Int = 0,
    content: @Composable ColumnScope.() -> Unit,
) {
    val border = if (error != null) BorderStroke(1.5.dp, ErrorRed) else BorderStroke(1.dp, Color.White.copy(alpha = 0.05f))
    Column(modifier.fillMaxWidth()) {
        if (title != null) SectionTitle(title)
        Surface(
            color = Palette.Card,
            shape = RoundedCornerShape(20.dp),
            modifier = Modifier.fillMaxWidth().shake(shake, enabled = error != null).border(border, RoundedCornerShape(20.dp)),
        ) {
            Column(content = content)
        }
        if (error != null) {
            Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp).semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.ErrorOutline, null, tint = ErrorRed, modifier = Modifier.size(16.dp))
                Text(error, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Medium), color = ErrorRed, modifier = Modifier.padding(start = 6.dp))
            }
        } else if (footer != null) {
            Text(footer, style = MaterialTheme.typography.bodySmall, color = Palette.Muted, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp))
        }
    }
}

/**
 * Shake the element side to side once each time `trigger` changes, when
 * `enabled`. Skipped when the person has turned animations off.
 */
@Composable
fun Modifier.shake(trigger: Int, enabled: Boolean = true): Modifier {
    val offset = remember { Animatable(0f) }
    val context = LocalContext.current
    LaunchedEffect(trigger) {
        if (trigger == 0 || !enabled) return@LaunchedEffect
        val scale = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        if (scale == 0f) return@LaunchedEffect
        for (x in listOf(-8f, 8f, -8f, 8f, 0f)) offset.animateTo(x, tween(durationMillis = 50))
    }
    return this.graphicsLayer { translationX = offset.value * density }
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(
        text.uppercase(),
        style = MaterialTheme.typography.labelMedium.copy(letterSpacing = 0.8.sp),
        color = Palette.Muted,
        modifier = modifier.padding(start = 16.dp, bottom = 8.dp, top = 4.dp),
    )
}

/** One tappable line in a card. */
@Composable
fun ListRow(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    highlight: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .then(if (highlight) Modifier.background(Palette.Banana.copy(alpha = 0.1f)) else Modifier)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .heightIn(min = 56.dp)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        leading?.invoke()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp), content = content)
        trailing?.invoke()
    }
}

@Composable
fun Hairline(inset: Dp = 16.dp) {
    HorizontalDivider(modifier = Modifier.padding(start = inset), color = Color.White.copy(alpha = 0.06f))
}

/** Panel rows with hairlines between them. */
@Composable
fun <T> PanelList(items: List<T>, title: String? = null, footer: String? = null, inset: Dp = 64.dp, row: @Composable (T) -> Unit) {
    Panel(title = title, footer = footer) {
        items.forEachIndexed { i, item ->
            if (i > 0) Hairline(inset)
            row(item)
        }
    }
}

@Composable
fun RowTitle(text: String, color: Color = Palette.Text, maxLines: Int = 1) {
    Text(text, style = MaterialTheme.typography.bodyLarge, color = color, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
}

@Composable
fun RowSubtitle(text: String, color: Color = Palette.Muted, maxLines: Int = 1) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = color, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
}

// ---------------------------------------------------------------- avatars and icons

private val avatarColors = listOf(
    Color(0xFF2DD4BF), Color(0xFFFB923C), Color(0xFF818CF8), Color(0xFFF472B6), Color(0xFF4ADE80),
    Color(0xFFC084FC), Color(0xFF60A5FA), Color(0xFFD6A77A), Color(0xFF5EEAD4), Color(0xFF38BDF8),
)

@Composable
fun Avatar(name: String, id: String = "", size: Dp = 40.dp) {
    val initials = name.split(" ").filter { it.isNotBlank() }.take(2).mapNotNull { it.firstOrNull()?.uppercase() }.joinToString("").ifEmpty { "?" }
    var seed = 5381L
    for (c in id.ifEmpty { name }) seed = (seed * 33 + c.code) and 0xFFFFFFFFL
    val color = avatarColors[(seed % avatarColors.size).toInt()]
    Box(
        modifier = Modifier.size(size).clip(CircleShape).background(Brush.verticalGradient(listOf(color, color.copy(alpha = 0.7f)))),
        contentAlignment = Alignment.Center,
    ) {
        Text(initials, color = Color.Black.copy(alpha = 0.8f), fontWeight = FontWeight.Bold, fontSize = (size.value * 0.38f).sp)
    }
}

fun groupIcon(type: String): ImageVector = when (type) {
    "home" -> Icons.Rounded.House
    "trip" -> Icons.Rounded.Flight
    "couple" -> Icons.Rounded.Favorite
    else -> Icons.Rounded.Groups
}

@Composable
fun GroupIcon(type: String, size: Dp = 40.dp) {
    Box(
        modifier = Modifier.size(size).clip(RoundedCornerShape(size * 0.3f)).background(BananaGradient),
        contentAlignment = Alignment.Center,
    ) {
        Icon(groupIcon(type), contentDescription = null, tint = Palette.OnBanana, modifier = Modifier.size(size * 0.5f))
    }
}

// ---------------------------------------------------------------- balances

/** "owes you $5.00" in green, "you owe $3.00" in coral, or "settled up". */
@Composable
fun BalanceLabel(amounts: List<Amount>, owedLabel: String = "owes you", oweLabel: String = "you owe") {
    val live = amounts.filter { it.amount != 0L }
    if (live.isEmpty()) {
        Text("settled up", style = MaterialTheme.typography.bodySmall, color = Palette.Muted)
        return
    }
    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        live.forEach { a ->
            val color = if (a.amount > 0) Palette.Owed else Palette.Owe
            Text((if (a.amount > 0) owedLabel else oweLabel).uppercase(), fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = color, letterSpacing = 0.4.sp)
            Text(Format.money(kotlin.math.abs(a.amount), a.currency), style = MaterialTheme.typography.titleSmall.merge(TabularNumbers), color = color)
        }
    }
}

// ---------------------------------------------------------------- states

@Composable
fun EmptyState(icon: ImageVector, title: String, body: String, action: (@Composable () -> Unit)? = null) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 56.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier.size(72.dp).clip(CircleShape).background(Palette.Banana.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = Palette.Banana, modifier = Modifier.size(34.dp))
        }
        Spacer(Modifier.height(4.dp))
        Text(title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
        Text(body, style = MaterialTheme.typography.bodyMedium, color = Palette.Muted, textAlign = TextAlign.Center)
        if (action != null) {
            Spacer(Modifier.height(8.dp))
            action()
        }
    }
}

@Composable
fun Loading() {
    Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = Palette.Banana)
    }
}

@Composable
fun ErrorNote(text: String?) {
    if (text == null) return
    Text(
        text,
        color = Color(0xFFFF8A80),
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(Color(0xFF3B1212).copy(alpha = 0.6f))
            .padding(horizontal = 14.dp, vertical = 10.dp),
    )
}

/** Shown when the phone is offline or new expenses wait to be sent. */
@Composable
fun SyncBanner(app: AppState) {
    val waiting = app.outbox.items
    if (app.online && waiting.isEmpty()) return
    Row(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Palette.Card).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(if (app.online) Icons.Rounded.Sync else Icons.Rounded.CloudOff, contentDescription = null, tint = Palette.Muted, modifier = Modifier.size(18.dp))
        Text(
            if (waiting.isEmpty()) "Offline. You see the last data you loaded."
            else "${waiting.size} waiting to sync: ${waiting.joinToString(", ") { it.label }}",
            style = MaterialTheme.typography.bodySmall,
            color = Palette.Muted,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
fun ToastHost(app: AppState, modifier: Modifier = Modifier) {
    val message = app.toast
    AnimatedVisibility(
        visible = message != null,
        enter = slideInVertically { it } + fadeIn(),
        exit = slideOutVertically { it } + fadeOut(),
        modifier = modifier,
    ) {
        Text(
            message ?: "",
            color = Color.White,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
            modifier = Modifier
                .padding(horizontal = 20.dp)
                .shadow(12.dp, RoundedCornerShape(50))
                .clip(RoundedCornerShape(50))
                .background(Color(0xFF26262B))
                .border(1.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(50))
                .clickable { app.toast = null }
                .padding(horizontal = 18.dp, vertical = 12.dp),
        )
    }
}

// ---------------------------------------------------------------- fields

@Composable
fun Field(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    keyboard: KeyboardType = KeyboardType.Text,
    singleLine: Boolean = true,
    minLines: Int = 1,
    enabled: Boolean = true,
    textStyle: TextStyle = MaterialTheme.typography.bodyLarge,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        modifier = modifier.fillMaxWidth(),
        singleLine = singleLine,
        minLines = minLines,
        enabled = enabled,
        textStyle = textStyle,
        leadingIcon = leading,
        trailingIcon = trailing,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard),
        shape = RoundedCornerShape(14.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = Palette.Banana,
            unfocusedBorderColor = Color.White.copy(alpha = 0.12f),
            focusedLabelColor = Palette.Banana,
            cursorColor = Palette.Banana,
            focusedContainerColor = Palette.Card,
            unfocusedContainerColor = Palette.Card,
            disabledContainerColor = Palette.Card,
        ),
    )
}

/** A row that opens a menu of choices: "Paid by  You ▾". */
@Composable
fun <T> MenuPicker(label: String, value: T, options: List<T>, text: (T) -> String, onPick: (T) -> Unit, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        Row(
            modifier = Modifier.fillMaxWidth().clickable { open = true }.heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Text(text(value), style = MaterialTheme.typography.bodyLarge, color = Palette.Banana, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("  ▾", color = Palette.Banana)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, modifier = Modifier.heightIn(max = 420.dp)) {
            options.forEach { option ->
                DropdownMenuItem(text = { Text(text(option)) }, onClick = {
                    onPick(option)
                    open = false
                })
            }
        }
    }
}

/** The currency chip next to an amount: opens a searchable list of all currencies. */
@Composable
fun CurrencyChip(currency: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Text(
        currency,
        style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum", fontWeight = FontWeight.Bold),
        color = Palette.Banana,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(Palette.Banana.copy(alpha = 0.12f))
            .clickable { open = true }
            .padding(horizontal = 12.dp, vertical = 8.dp),
    )
    if (open) CurrencyDialog(onDismiss = { open = false }, onPick = { onPick(it); open = false })
}

@Composable
fun CurrencyDialog(onDismiss: () -> Unit, onPick: (String) -> Unit, allowNone: String? = null) {
    var query by remember { mutableStateOf("") }
    val all = io.opensplit.app.money.currencies
    val list = all.filter { query.isBlank() || it.code.contains(query.trim(), ignoreCase = true) }
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close", color = Palette.Banana) } },
        title = { Text("Currency") },
        containerColor = Palette.CardHigh,
        text = {
            Column {
                Field(query, { query = it }, "Search", leading = { Icon(Icons.Rounded.Search, null) })
                Spacer(Modifier.height(8.dp))
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    if (allowNone != null && query.isBlank()) {
                        item {
                            Text(allowNone, modifier = Modifier.fillMaxWidth().clickable { onPick("") }.padding(vertical = 12.dp, horizontal = 4.dp))
                        }
                    }
                    items(list, key = { it.code }) { c ->
                        Row(Modifier.fillMaxWidth().clickable { onPick(c.code) }.padding(vertical = 12.dp, horizontal = 4.dp)) {
                            Text(c.code, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(64.dp))
                            Text(c.symbol, color = Palette.Muted)
                        }
                    }
                }
            }
        },
    )
}

// ---------------------------------------------------------------- QR codes

fun qrBitmap(text: String, size: Int = 720): ImageBitmap {
    val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 1))
    val pixels = IntArray(size * size) { i -> if (matrix.get(i % size, i / size)) 0xFF000000.toInt() else 0xFFFFFFFF.toInt() }
    return Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888).asImageBitmap()
}

@Composable
fun QrCode(text: String, size: Dp = 200.dp) {
    val bitmap = remember(text) { qrBitmap(text) }
    Box(Modifier.clip(RoundedCornerShape(18.dp)).background(Color.White).padding(12.dp)) {
        Image(bitmap, contentDescription = "QR code", modifier = Modifier.size(size))
    }
}

/** A row of content pieces with standard screen padding. */
val ScreenPadding = PaddingValues(horizontal = 16.dp)

@Composable
fun RowScope.Grow() = Spacer(Modifier.weight(1f))
