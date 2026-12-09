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
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.rounded.Key
import androidx.compose.material.icons.rounded.MailOutline
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.sp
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
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.opensplit.app.BuildConfig
import io.opensplit.app.R
import io.opensplit.app.core.ApiError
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The banana glow from the icon's tile, behind the sign-in screen. */
fun Modifier.bananaGlow(): Modifier = drawBehind {
    drawRect(Color.Black)
    val glow = Color(0xFFFFC21A)
    drawRect(Brush.radialGradient(listOf(glow.copy(alpha = 0.34f), glow.copy(alpha = 0.1f), Color.Transparent), center = Offset(0f, size.height), radius = size.width * 0.85f))
    drawRect(Brush.radialGradient(listOf(glow.copy(alpha = 0.34f), glow.copy(alpha = 0.1f), Color.Transparent), center = Offset(size.width, size.height), radius = size.width * 0.85f))
    drawRect(Brush.verticalGradient(listOf(Color.Transparent, glow.copy(alpha = 0.05f), glow.copy(alpha = 0.16f)), startY = size.height * 0.72f, endY = size.height))
}

// The web's zinc greys (Tailwind), so the sign-in card matches opensplit.io.
private val Zinc100 = Color(0xFFF4F4F5)
private val Zinc500 = Color(0xFF71717A)
private val Zinc700 = Color(0xFF3F3F46)
private val Zinc900 = Color(0xFF18181B)

private enum class AuthKind { Outline, Primary }

/** A sign-in button drawn like the web's: 48 dp tall, 12 dp corners. */
@Composable
private fun AuthButton(
    text: String,
    onClick: () -> Unit,
    kind: AuthKind,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: @Composable () -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    val primary = kind == AuthKind.Primary
    Row(
        modifier = modifier
            .fillMaxWidth()
            .height(48.dp)
            .alpha(if (enabled) 1f else 0.5f)
            .clip(shape)
            .background(if (primary) Palette.Banana else Zinc900)
            .then(if (primary) Modifier else Modifier.border(1.dp, Zinc700, shape))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        icon()
        Text(text, color = if (primary) Color.Black else Zinc100, fontWeight = FontWeight.Medium, fontSize = 16.sp)
    }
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
            Text("Split expenses with friends. 100% free forever.", style = MaterialTheme.typography.bodyMedium, color = Palette.Muted, textAlign = TextAlign.Center)
            Spacer(Modifier.height(40.dp))

            // The same card and buttons as the web sign-in page.
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(24.dp))
                    .background(Zinc900.copy(alpha = 0.7f))
                    .border(1.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(24.dp))
                    .padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                if (providers?.google != false) {
                    AuthButton("Continue with Google", { run { Auth.google(context.findActivity()) } }, AuthKind.Outline, enabled = !busy) {
                        Image(painterResource(R.drawable.ic_google_logo), contentDescription = null, modifier = Modifier.size(20.dp))
                    }
                }
                AuthButton("Sign in with a passkey", { run { Auth.passkey(context.findActivity()) } }, AuthKind.Primary, enabled = !busy) {
                    Icon(Icons.Rounded.Key, contentDescription = null, tint = Color.Black, modifier = Modifier.size(20.dp))
                }
                // Set apart from the sign-in buttons above: this one starts a new account.
                AuthButton("New here? Create a passkey", { showEmail = true }, AuthKind.Outline, modifier = Modifier.padding(top = 8.dp)) {
                    Icon(Icons.Rounded.MailOutline, contentDescription = null, tint = Zinc100, modifier = Modifier.size(20.dp))
                }
                if (busy) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Palette.Banana, modifier = Modifier.size(24.dp)) }
                ErrorNote(error)
                TextButton(onClick = { showEmail = true }, modifier = Modifier.fillMaxWidth()) {
                    Text("Lost your passkey? Get back in with an email code", color = Zinc500, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
                }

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
            // The same footer as the web: a plain line, then the links.
            val uriHandler = LocalUriHandler.current
            Text("Free and open source", style = MaterialTheme.typography.bodySmall, color = Zinc500, textAlign = TextAlign.Center)
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.clickable(role = Role.Button) { uriHandler.openUri(BuildConfig.REPOSITORY_URL) },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(painterResource(R.drawable.ic_github_outline), contentDescription = null, tint = Zinc500, modifier = Modifier.size(14.dp))
                    Text("GitHub", style = MaterialTheme.typography.bodySmall, color = Zinc500)
                }
                Text("·", style = MaterialTheme.typography.bodySmall, color = Zinc500)
                Text("Terms", style = MaterialTheme.typography.bodySmall, color = Zinc500, modifier = Modifier.clickable(role = Role.Button) { uriHandler.openUri("https://opensplit.io/terms") })
                Text("·", style = MaterialTheme.typography.bodySmall, color = Zinc500)
                Text("Privacy", style = MaterialTheme.typography.bodySmall, color = Zinc500, modifier = Modifier.clickable(role = Role.Button) { uriHandler.openUri("https://opensplit.io/privacy") })
            }
            Spacer(Modifier.height(32.dp))
        }
    }
}

private enum class SignUpStep { Email, Code, Passkey }

/**
 * A new account (or a lost passkey), one question per step: the email, the
 * code, then the passkey (new accounts give their name first). After a correct
 * code the passkey can be tried as often as needed for 15 minutes: closing the
 * passkey sheet just leaves the last step as it is.
 */
@Composable
private fun EmailSignUp(app: AppState, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var step by remember { mutableStateOf(SignUpStep.Email) }
    var email by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var verified by remember { mutableStateOf<Auth.VerifiedCode?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    // When another code may be sent (one a minute; the server says how long), and the seconds left.
    var resendAt by remember { mutableStateOf(0L) }
    var resendIn by remember { mutableStateOf(0) }
    LaunchedEffect(resendAt) {
        while (true) {
            resendIn = ((resendAt - System.currentTimeMillis() + 999) / 1000).toInt().coerceAtLeast(0)
            if (resendIn == 0) break
            delay(1000)
        }
    }
    fun startCooldown(seconds: Int) {
        resendAt = System.currentTimeMillis() + seconds * 1000L
    }
    val askName = verified?.needsName ?: true

    val canContinue = when (step) {
        SignUpStep.Email -> email.isNotBlank()
        SignUpStep.Code -> code.length == 6
        SignUpStep.Passkey -> !askName || name.isNotBlank()
    }

    fun go(next: SignUpStep) {
        error = null
        step = next
    }

    suspend fun finish(result: Auth.VerifiedCode, accountName: String?) {
        val session = Auth.finishPasskey(context.findActivity(), result, accountName)
        onClose()
        app.signedIn(session)
    }

    fun next() {
        if (!canContinue || busy) return
        busy = true
        error = null
        scope.launch {
            try {
                when (step) {
                    SignUpStep.Email -> {
                        try {
                            startCooldown(Auth.sendCode(email.trim()))
                        } catch (e: ApiError) {
                            // A code went to this address less than a minute ago: it still works, so go and enter it.
                            if (e.code != "code_cooldown") throw e
                            startCooldown(e.retryAfter ?: 60)
                        }
                        code = ""
                        go(SignUpStep.Code)
                    }
                    SignUpStep.Code -> {
                        val result = Auth.verifyCode(email.trim(), code)
                        // The App Review login is signed in already: no passkey step.
                        result.session?.let { session ->
                            onClose()
                            app.signedIn(session)
                            return@launch
                        }
                        verified = result
                        if (name.isBlank()) name = result.suggestedName.orEmpty()
                        go(SignUpStep.Passkey)
                        // Someone who already has an account has no name to give: open the passkey sheet now.
                        // If they close it, this step stays, with the button to try again.
                        if (!result.needsName) finish(result, null)
                    }
                    SignUpStep.Passkey -> verified?.let { finish(it, if (askName) name.trim() else null) } ?: go(SignUpStep.Email)
                }
            } catch (e: Throwable) {
                if (!Auth.isCancellation(e)) error = ErrorText.message(e)
            } finally {
                busy = false
            }
        }
    }

    fun resend() {
        busy = true
        error = null
        scope.launch {
            try {
                startCooldown(Auth.sendCode(email.trim()))
                code = ""
                app.show("New code sent")
            } catch (e: Throwable) {
                (e as? ApiError)?.retryAfter?.let { startCooldown(it) }
                error = ErrorText.message(e)
            } finally {
                busy = false
            }
        }
    }

    SheetScaffold(
        title = if (step == SignUpStep.Passkey && askName) "Your name" else "Create an account",
        onClose = onClose,
        confirm = when (step) {
            SignUpStep.Email -> "Send code"
            SignUpStep.Code -> "Continue"
            SignUpStep.Passkey -> "Create passkey"
        },
        confirmEnabled = !busy && canContinue,
        busy = busy,
        onConfirm = ::next,
    ) {
        Text(
            when (step) {
                SignUpStep.Email -> "Your email"
                SignUpStep.Code -> "Check your email"
                SignUpStep.Passkey -> if (askName) "What's your name?" else "Save a new passkey"
            },
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
        )
        when (step) {
            SignUpStep.Email -> Field(email, { email = it }, "Email", keyboard = KeyboardType.Email)
            SignUpStep.Code -> Field(
                code,
                { code = it.filter { c -> c.isDigit() }.take(6) },
                "6-digit code",
                keyboard = KeyboardType.NumberPassword,
                textStyle = MaterialTheme.typography.headlineSmall,
            )
            SignUpStep.Passkey -> if (askName) Field(name, { name = it }, "Your name")
        }
        Text(
            when (step) {
                SignUpStep.Email -> "We send a 6-digit code to confirm your email. Lost your passkey? Use the same steps."
                SignUpStep.Code -> "We sent a code to ${email.trim()}. It works for 10 minutes."
                SignUpStep.Passkey ->
                    if (askName) "Your email is confirmed. Friends see this name on shared expenses. You can change it later. Then your phone saves a passkey for OpenSplit: no password."
                    else "Your email is confirmed. Save a passkey on this phone to get back into your account."
            },
            style = MaterialTheme.typography.bodySmall,
            color = Palette.Muted,
        )
        ErrorNote(error)
        if (step == SignUpStep.Code) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                // Back to the email, to fix a typo. (From the passkey step the code is used up, so Close starts over.)
                TextButton(onClick = { go(SignUpStep.Email) }, enabled = !busy) { Text("Change email", color = Palette.Muted) }
                if (resendIn > 0) {
                    Text(
                        "New code in ${resendIn / 60}:${(resendIn % 60).toString().padStart(2, '0')}",
                        style = MaterialTheme.typography.bodySmall,
                        color = Palette.Muted,
                        modifier = Modifier.padding(horizontal = 12.dp),
                    )
                } else {
                    TextButton(onClick = ::resend, enabled = !busy) { Text("Send a new code", color = Palette.Banana) }
                }
            }
        }
        if (step == SignUpStep.Passkey) {
            Text(
                "Your phone asks where to save the passkey. Closed it by mistake? Just tap \"Create passkey\" again.",
                style = MaterialTheme.typography.bodySmall,
                color = Palette.Muted,
            )
        }
    }
}
