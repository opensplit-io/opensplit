package io.opensplit.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.opensplit.app.core.Format
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * A tab or detail screen: a large title that collapses as you scroll (like iOS
 * large titles), pull to refresh, and a list of panels.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScreenScaffold(
    title: String,
    large: Boolean = true,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    fab: @Composable () -> Unit = {},
    onRefresh: (suspend () -> Unit)? = null,
    content: LazyListScope.() -> Unit,
) {
    val behavior = if (large) TopAppBarDefaults.exitUntilCollapsedScrollBehavior() else TopAppBarDefaults.pinnedScrollBehavior()
    val colors = TopAppBarDefaults.topAppBarColors(
        containerColor = Palette.Background,
        scrolledContainerColor = Color(0xFF0E0E10),
        titleContentColor = Palette.Text,
        navigationIconContentColor = Palette.Banana,
        actionIconContentColor = Palette.Banana,
    )
    val navigation: @Composable () -> Unit = {
        if (onBack != null) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back") }
        }
    }
    Scaffold(
        modifier = Modifier.nestedScroll(behavior.nestedScrollConnection),
        containerColor = Palette.Background,
        contentWindowInsets = WindowInsets(0),
        topBar = {
            if (large) {
                LargeTopAppBar(title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) }, navigationIcon = navigation, actions = actions, colors = colors, scrollBehavior = behavior)
            } else {
                TopAppBar(title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) }, navigationIcon = navigation, actions = actions, colors = colors, scrollBehavior = behavior)
            }
        },
        floatingActionButton = fab,
    ) { padding ->
        val scope = rememberCoroutineScope()
        var refreshing by remember { mutableStateOf(false) }
        val list: @Composable () -> Unit = {
            LazyColumn(
                state = rememberLazyListState(),
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = padding.calculateTopPadding() + 4.dp, bottom = 120.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
                content = content,
            )
        }
        if (onRefresh != null) {
            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = {
                    scope.launch {
                        refreshing = true
                        try {
                            onRefresh()
                        } finally {
                            refreshing = false
                        }
                    }
                },
                modifier = Modifier.fillMaxSize(),
            ) { list() }
        } else {
            list()
        }
    }
}

/**
 * A full-screen form on top of the app (iOS's sheet with Cancel and Save):
 * a close button, a title, and the main action on the right.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SheetScaffold(
    title: String,
    onClose: () -> Unit,
    confirm: String? = null,
    confirmEnabled: Boolean = true,
    busy: Boolean = false,
    onConfirm: () -> Unit = {},
    actions: @Composable RowScope.() -> Unit = {},
    scrollable: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    Scaffold(
        containerColor = Palette.Background,
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.Rounded.Close, contentDescription = "Close") } },
                actions = {
                    actions()
                    if (confirm != null) {
                        BananaButton(confirm, onConfirm, enabled = confirmEnabled, busy = busy, compact = true, modifier = Modifier.padding(end = 8.dp))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Palette.Background,
                    titleContentColor = Palette.Text,
                    navigationIconContentColor = Palette.Text,
                    actionIconContentColor = Palette.Banana,
                ),
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(top = padding.calculateTopPadding())
                .then(if (scrollable) Modifier.verticalScroll(rememberScrollState()) else Modifier)
                .imePadding()
                .navigationBarsPadding()
                .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
            content = content,
        )
    }
}

// ---------------------------------------------------------------- small controls

/** A label and a switch in a panel row. */
@Composable
fun ToggleRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit, subtitle: String? = null, enabled: Boolean = true) {
    Row(
        modifier = Modifier.fillMaxWidth().clickable(enabled = enabled) { onChange(!checked) }.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge)
            if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = Palette.Muted)
        }
        BananaSwitch(checked, onChange, enabled)
    }
}

@Composable
fun BananaSwitch(checked: Boolean, onChange: (Boolean) -> Unit, enabled: Boolean = true) {
    Switch(
        checked = checked,
        onCheckedChange = onChange,
        enabled = enabled,
        colors = SwitchDefaults.colors(
            checkedThumbColor = Palette.OnBanana,
            checkedTrackColor = Palette.Banana,
            checkedBorderColor = Palette.Banana,
            uncheckedThumbColor = Palette.Muted,
            uncheckedTrackColor = Palette.CardHigh,
            uncheckedBorderColor = Color.White.copy(alpha = 0.15f),
        ),
    )
}

/** A segmented control (iOS's segmented picker). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun <T> Segmented(options: List<T>, selected: T, label: (T) -> String, onSelect: (T) -> Unit, modifier: Modifier = Modifier) {
    SingleChoiceSegmentedButtonRow(modifier.fillMaxWidth()) {
        options.forEachIndexed { index, option ->
            SegmentedButton(
                selected = option == selected,
                onClick = { onSelect(option) },
                shape = SegmentedButtonDefaults.itemShape(index, options.size),
                icon = {},
                colors = SegmentedButtonDefaults.colors(
                    activeContainerColor = Palette.Banana,
                    activeContentColor = Palette.OnBanana,
                    activeBorderColor = Palette.Banana,
                    inactiveContainerColor = Palette.Card,
                    inactiveContentColor = Palette.Text,
                    inactiveBorderColor = Color.White.copy(alpha = 0.12f),
                ),
            ) { Text(label(option), maxLines = 1) }
        }
    }
}

/** A small right-aligned number box, for amounts in a row. */
@Composable
fun NumberBox(value: String, onChange: (String) -> Unit, placeholder: String = "0.00", width: Dp = 104.dp, suffix: String? = null, description: String? = null) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier = Modifier
                .width(width)
                .clip(RoundedCornerShape(10.dp))
                .background(Palette.CardHigh)
                .border(1.dp, Color.White.copy(alpha = 0.08f), RoundedCornerShape(10.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
            contentAlignment = Alignment.CenterEnd,
        ) {
            if (value.isEmpty()) Text(placeholder, color = Palette.Muted.copy(alpha = 0.6f), style = MaterialTheme.typography.bodyLarge.merge(TabularNumbers))
            BasicTextField(
                value = value,
                onValueChange = onChange,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.merge(TabularNumbers).copy(color = Palette.Text, textAlign = TextAlign.End),
                cursorBrush = SolidColor(Palette.Banana),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (suffix != null) Text(" $suffix", color = Palette.Muted)
    }
}

/** The big amount on an expense or payment: a currency chip and large digits. */
@Composable
fun AmountEntry(amount: String, onAmount: (String) -> Unit, currency: String, onCurrency: (String) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
        CurrencyChip(currency, onCurrency)
        Box(Modifier.weight(1f)) {
            val style = MaterialTheme.typography.displaySmall.merge(TabularNumbers).copy(fontWeight = FontWeight.Bold)
            if (amount.isEmpty()) Text("0.00", style = style, color = Palette.Muted.copy(alpha = 0.4f))
            BasicTextField(
                value = amount,
                onValueChange = onAmount,
                singleLine = true,
                textStyle = style.copy(color = Palette.Text),
                cursorBrush = SolidColor(Palette.Banana),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

/** A plain text field inside a panel, without its own border. */
@Composable
fun InlineField(value: String, onChange: (String) -> Unit, placeholder: String, style: TextStyle = MaterialTheme.typography.bodyLarge, keyboard: KeyboardType = KeyboardType.Text, singleLine: Boolean = true, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
        if (value.isEmpty()) Text(placeholder, style = style, color = Palette.Muted.copy(alpha = 0.7f))
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = singleLine,
            textStyle = style.copy(color = Palette.Text),
            cursorBrush = SolidColor(Palette.Banana),
            keyboardOptions = KeyboardOptions(keyboardType = keyboard),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** The same field, with the cursor and selection: for fields that insert at the cursor (dictation). */
@Composable
fun InlineField(value: TextFieldValue, onChange: (TextFieldValue) -> Unit, placeholder: String, style: TextStyle = MaterialTheme.typography.bodyLarge, singleLine: Boolean = true, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
        if (value.text.isEmpty()) Text(placeholder, style = style, color = Palette.Muted.copy(alpha = 0.7f))
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = singleLine,
            textStyle = style.copy(color = Palette.Text),
            cursorBrush = SolidColor(Palette.Banana),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** A "Date  Nov 28, 2026" row that opens the date picker. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateRow(label: String, date: LocalDate, onPick: (LocalDate) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Row(
        modifier = Modifier.fillMaxWidth().clickable { open = true }.heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Icon(Icons.Rounded.CalendarMonth, null, tint = Palette.Banana, modifier = Modifier.padding(end = 6.dp))
        Text(Format.longDay(date), color = Palette.Banana)
    }
    if (open) {
        val state = rememberDatePickerState(initialSelectedDateMillis = date.atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { onPick(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
                    open = false
                }) { Text("Done", color = Palette.Banana) }
            },
            dismissButton = { TextButton(onClick = { open = false }) { Text("Cancel", color = Palette.Muted) } },
            colors = DatePickerDefaults.colors(containerColor = Palette.CardHigh),
        ) {
            DatePicker(
                state = state,
                colors = DatePickerDefaults.colors(
                    containerColor = Palette.CardHigh,
                    selectedDayContainerColor = Palette.Banana,
                    selectedDayContentColor = Palette.OnBanana,
                    todayDateBorderColor = Palette.Banana,
                    todayContentColor = Palette.Banana,
                ),
            )
        }
    }
}

@Composable
fun Gap(height: Dp = 4.dp) = Spacer(Modifier.height(height))
