package io.opensplit.app.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Key
import androidx.compose.material.icons.rounded.Login
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.opensplit.app.R
import io.opensplit.app.core.AppState
import io.opensplit.app.core.Auth
import io.opensplit.app.core.ErrorText
import io.opensplit.app.core.Providers
import io.opensplit.app.core.SessionResponse
import io.opensplit.app.ui.BananaButton
import io.opensplit.app.ui.ErrorNote
import io.opensplit.app.ui.Field
import io.opensplit.app.ui.GhostButton
import io.opensplit.app.ui.Palette
import io.opensplit.app.ui.SheetScaffold
import io.opensplit.app.ui.findActivity
import kotlinx.coroutines.launch

/** The banana glow from the icon's tile, behind the sign-in screen. */
fun Modifier.bananaGlow(): Modifier = drawBehind {
    drawRect(Color.Black)
    val glow = Color(0xFFFFC21A)
    drawRect(Brush.radialGradient(listOf(glow.copy(alpha = 0.34f), glow.copy(alpha = 0.1f), Color.Transparent), center = Offset(0f, size.height), radius = size.width * 0.85f))
    drawRect(Brush.radialGradient(listOf(glow.copy(alpha = 0.34f), glow.copy(alpha = 0.1f), Color.Transparent), center = Offset(size.width, size.height), radius = size.width * 0.85f))
    drawRect(Brush.verticalGradient(listOf(Color.Transparent, glow.copy(alpha = 0.05f), glow.copy(alpha = 0.16f)), startY = size.height * 0.72f, endY = size.height))
}

/** Sign in with Google or a passkey. There is no password field. */
@Composable
fun SignInScreen(app: AppState) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var providers by remember { mutableStateOf<Providers?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var showEmail by remember { mutableStateOf(false) }
    var demoName by remember { mutableStateOf("Demo") }

    LaunchedEffect(Unit) { providers = Auth.providers() }

    fun run(action: suspend () -> SessionResponse) {
        busy = true
        error = null
        scope.launch {
            try {
                app.signedIn(action())
            } catch (e: Throwable) {
                if (!Auth.isCancellation(e)) error = ErrorText.message(e)
            } finally {
                busy = false
            }
        }
    }

    if (showEmail) {
        EmailSignUp(app, onClose = { showEmail = false })
        return
    }

    Box(Modifier.fillMaxSize().bananaGlow()) {
        Column(
            modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(72.dp))
            Image(painterResource(R.drawable.brand_mark), contentDescription = null, modifier = Modifier.size(132.dp))
            Spacer(Modifier.height(18.dp))
            Text("OpenSplit", style = MaterialTheme.typography.headlineLarge)
            Spacer(Modifier.height(6.dp))
            Text("Split expenses with friends. Every feature, free forever.", style = MaterialTheme.typography.bodyMedium, color = Palette.Muted, textAlign = TextAlign.Center)
            Spacer(Modifier.height(40.dp))

            Column(
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(Color(0xFF141416).copy(alpha = 0.85f)).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (providers?.google != false) {
                    GhostButton("Continue with Google", { run { Auth.google(context.findActivity()) } }, Modifier.fillMaxWidth(), icon = Icons.Rounded.Login, enabled = !busy)
                }
                BananaButton("Sign in with a passkey", { run { Auth.passkey(context.findActivity()) } }, Modifier.fillMaxWidth(), icon = Icons.Rounded.Key, enabled = !busy)
                TextButton(onClick = { showEmail = true }, modifier = Modifier.fillMaxWidth()) {
                    Text("New here? Create an account with your email", color = Palette.Banana)
                }
                if (busy) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Palette.Banana, modifier = Modifier.size(24.dp)) }
                ErrorNote(error)

                if (providers?.demo == true) {
                    Column(
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Color.White.copy(alpha = 0.04f)).padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text("Local development", style = MaterialTheme.typography.labelMedium, color = Palette.Muted, fontWeight = FontWeight.SemiBold)
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Field(demoName, { demoName = it }, "Name", modifier = Modifier.weight(1f))
                            BananaButton("Demo sign-in", { run { Auth.demo(demoName.trim()) } }, enabled = demoName.isNotBlank() && !busy, compact = true)
                        }
                    }
                }
            }

            Spacer(Modifier.height(20.dp))
            Text("OpenSplit never asks for a password. Every feature is free.", style = MaterialTheme.typography.bodySmall, color = Palette.Muted, textAlign = TextAlign.Center)
            Spacer(Modifier.height(32.dp))
        }
    }
}

/** A new account (or a lost passkey): confirm the email with a code, then the phone saves a passkey. */
@Composable
private fun EmailSignUp(app: AppState, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var email by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var sent by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun next() {
        busy = true
        error = null
        scope.launch {
            try {
                if (!sent) {
                    Auth.sendCode(email.trim())
                    sent = true
                } else {
                    val session = Auth.createPasskey(context.findActivity(), email.trim(), code.trim(), name.trim())
                    onClose()
                    app.signedIn(session)
                }
            } catch (e: Throwable) {
                if (!Auth.isCancellation(e)) error = ErrorText.message(e)
            } finally {
                busy = false
            }
        }
    }

    SheetScaffold(
        title = "Create an account",
        onClose = onClose,
        confirm = if (sent) "Create passkey" else "Send code",
        confirmEnabled = !busy && email.isNotBlank() && (!sent || code.trim().length >= 6),
        busy = busy,
        onConfirm = ::next,
    ) {
        Field(email, { email = it }, "Email", keyboard = KeyboardType.Email, enabled = !sent)
        if (sent) {
            Field(code, { code = it.filter { c -> c.isDigit() }.take(6) }, "6-digit code", keyboard = KeyboardType.NumberPassword)
            Field(name, { name = it }, "Your name")
        }
        Text(
            if (sent) "We sent a code to ${email.trim()}. Then your phone saves a passkey for OpenSplit: no password."
            else "We send a 6-digit code to confirm your email. Lost your passkey? Use the same steps.",
            style = MaterialTheme.typography.bodySmall,
            color = Palette.Muted,
        )
        ErrorNote(error)
    }
}
