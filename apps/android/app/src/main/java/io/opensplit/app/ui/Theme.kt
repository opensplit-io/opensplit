package io.opensplit.app.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Banana yellow on black, the same look as the iOS app (apps/ios/Shared/Theme.swift)
 * and the web. Black text on yellow: white on yellow is hard to read.
 */
object Palette {
    val Banana = Color(0xFFFFD52E)
    val BananaDeep = Color(0xFFF5B300)
    val BananaLight = Color(0xFFFFF27A)
    val OnBanana = Color.Black
    /** Money coming to you. */
    val Owed = Color(0xFF6BDB78)
    /** Money you owe. */
    val Owe = Color(0xFFFF7A59)
    val Background = Color.Black
    val Card = Color(0xFF141416)
    val CardHigh = Color(0xFF1E1E22)
    val Line = Color(0xFF2A2A2F)
    val Muted = Color(0xFF9A9AA3)
    val Text = Color(0xFFF4F4F5)
    val Danger = Color(0xFFFF5C5C)
    val Glow = Color(0xFFFFC21A)
}

val BananaGradient = Brush.verticalGradient(listOf(Palette.Banana, Palette.BananaDeep))

private val scheme = darkColorScheme(
    primary = Palette.Banana,
    onPrimary = Palette.OnBanana,
    primaryContainer = Color(0xFF3A2E00),
    onPrimaryContainer = Palette.BananaLight,
    inversePrimary = Palette.BananaDeep,
    secondary = Palette.BananaDeep,
    onSecondary = Palette.OnBanana,
    secondaryContainer = Color(0xFF2B2410),
    onSecondaryContainer = Palette.Banana,
    tertiary = Palette.Owed,
    onTertiary = Color.Black,
    background = Palette.Background,
    onBackground = Palette.Text,
    surface = Palette.Background,
    onSurface = Palette.Text,
    surfaceVariant = Palette.CardHigh,
    onSurfaceVariant = Palette.Muted,
    surfaceTint = Palette.Banana,
    inverseSurface = Palette.Text,
    inverseOnSurface = Color.Black,
    error = Palette.Danger,
    onError = Color.Black,
    errorContainer = Color(0xFF3B1212),
    onErrorContainer = Color(0xFFFFB4AB),
    outline = Color(0xFF3A3A40),
    outlineVariant = Palette.Line,
    scrim = Color.Black,
    surfaceBright = Color(0xFF2A2A2F),
    surfaceDim = Palette.Background,
    surfaceContainerLowest = Palette.Background,
    surfaceContainerLow = Color(0xFF0C0C0E),
    surfaceContainer = Palette.Card,
    surfaceContainerHigh = Palette.CardHigh,
    surfaceContainerHighest = Color(0xFF26262B),
)

private val base = Typography()

private val typography = Typography(
    displaySmall = base.displaySmall.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp),
    headlineLarge = base.headlineLarge.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp),
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.25).sp),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.SemiBold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.SemiBold),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
    titleSmall = base.titleSmall.copy(fontWeight = FontWeight.SemiBold),
    labelLarge = base.labelLarge.copy(fontWeight = FontWeight.SemiBold),
)

/** Numbers line up in columns. */
val TabularNumbers = TextStyle(fontFeatureSettings = "tnum")

@Composable
fun OpenSplitTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = scheme,
        typography = typography,
        shapes = Shapes(
            extraSmall = RoundedCornerShape(8.dp),
            small = RoundedCornerShape(12.dp),
            medium = RoundedCornerShape(18.dp),
            large = RoundedCornerShape(24.dp),
            extraLarge = RoundedCornerShape(32.dp),
        ),
    ) {
        // Text outside a Scaffold or Surface (the sign-in screen) is light on black too.
        CompositionLocalProvider(LocalContentColor provides Palette.Text, content = content)
    }
}
