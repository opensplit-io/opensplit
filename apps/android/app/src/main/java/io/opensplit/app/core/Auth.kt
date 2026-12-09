package io.opensplit.app.core

import android.app.Activity
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import io.opensplit.app.BuildConfig
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Sign-in for the app: Google and passkeys, both through Android's Credential
 * Manager. There are no passwords anywhere. Each method ends with a bearer
 * token from the API. (Sign in with Apple is iOS and web only.)
 */
object Auth {
    suspend fun providers(): Providers? = runCatching { Api.get<Providers>("/api/auth/providers") }.getOrNull()

    private suspend fun nativeStart(provider: String): NativeStart =
        Api.send("POST", "/api/auth/native/start", buildJsonObject { put("provider", provider) })

    /**
     * Sign in with Google. The ID token's audience is the web client (the
     * "server client id"); the server checks it and the one-time nonce.
     */
    suspend fun google(activity: Activity): SessionResponse {
        val start = nativeStart("google")
        val option = GetSignInWithGoogleOption.Builder(BuildConfig.GOOGLE_WEB_CLIENT_ID).setNonce(start.nonce).build()
        val result = CredentialManager.create(activity).getCredential(activity, GetCredentialRequest(listOf(option)))
        val credential = result.credential
        if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            throw ApiError(400, "google_failed")
        }
        val idToken = GoogleIdTokenCredential.createFrom(credential.data).idToken
        return Api.send("POST", "/api/auth/native/google", buildJsonObject {
            put("stateId", start.stateId)
            put("idToken", idToken)
        })
    }

    /** Sign in with a passkey saved on this phone (or in Google Password Manager). */
    suspend fun passkey(activity: Activity): SessionResponse {
        val start: JsonObject = Api.send("POST", "/api/auth/passkey/login/options")
        val options = start.getValue("options").jsonObject
        val request = GetCredentialRequest(listOf(GetPublicKeyCredentialOption(options.toString())))
        val credential = CredentialManager.create(activity).getCredential(activity, request).credential as? PublicKeyCredential
            ?: throw ApiError(400, "passkey_invalid")
        return Api.send("POST", "/api/auth/passkey/login/verify", buildJsonObject {
            put("challengeId", start.getValue("challengeId").jsonPrimitive.content)
            put("response", AppJson.parseToJsonElement(credential.authenticationResponseJson))
            put("session", "bearer")
        })
    }

    /** Step 1 of a new account (or a lost passkey): an email code. Returns seconds until another may be sent. */
    suspend fun sendCode(email: String): Int {
        val sent: JsonObject = Api.send("POST", "/api/auth/email/start", buildJsonObject { put("email", email) })
        return (sent["resendIn"] as? JsonPrimitive)?.contentOrNull?.toIntOrNull() ?: 60
    }

    /** What a checked email code gives back: the passkey to create, and for whom. */
    class VerifiedCode(
        /** "new", "claim" (a friend added this email first), "recovery", or "signedIn" (the App Review login). */
        val mode: String,
        /** A claimed placeholder's current name, to prefill the name step. */
        val suggestedName: String?,
        internal val challengeId: String?,
        internal val options: JsonObject?,
        /** The App Review login's session: it signs in at the code step, with no passkey. */
        val session: SessionResponse? = null,
    ) {
        val needsName: Boolean get() = mode != "recovery"
    }

    /**
     * Step 2: check the code. It is used up here, and nobody is signed in yet.
     * The passkey can then be tried as often as needed for 15 minutes.
     */
    suspend fun verifyCode(email: String, code: String): VerifiedCode {
        val start: JsonObject = Api.send("POST", "/api/auth/email/verify", buildJsonObject {
            put("email", email)
            put("code", code)
            put("session", "bearer")
        })
        val mode = start["mode"]?.jsonPrimitive?.content ?: "new"
        if (mode == "signedIn") {
            return VerifiedCode(mode, null, null, null, session = AppJson.decodeFromJsonElement(SessionResponse.serializer(), start))
        }
        return VerifiedCode(
            mode = mode,
            suggestedName = (start["suggestedName"] as? JsonPrimitive)?.contentOrNull,
            challengeId = start.getValue("challengeId").jsonPrimitive.content,
            options = start.getValue("options").jsonObject,
        )
    }

    /** Step 3: the phone makes a passkey and signs in. `accountName` is for new accounts and claims. */
    suspend fun finishPasskey(activity: Activity, verified: VerifiedCode, accountName: String? = null): SessionResponse {
        val options = verified.options ?: throw ApiError(400, "passkey_invalid")
        val challengeId = verified.challengeId ?: throw ApiError(400, "passkey_invalid")
        val response = CredentialManager.create(activity).createCredential(activity, CreatePublicKeyCredentialRequest(options.toString()))
            as? CreatePublicKeyCredentialResponse ?: throw ApiError(400, "passkey_invalid")
        return Api.send("POST", "/api/auth/passkey/register/verify", buildJsonObject {
            put("challengeId", challengeId)
            put("response", AppJson.parseToJsonElement(response.registrationResponseJson))
            put("session", "bearer")
            if (!accountName.isNullOrBlank()) put("accountName", accountName)
        })
    }

    /** Demo sign-in, only on a local dev server (the route is 404 elsewhere). */
    suspend fun demo(name: String): SessionResponse =
        Api.send("POST", "/api/dev/signin", buildJsonObject {
            put("name", name)
            put("session", "bearer")
        })

    /** True when the person closed the sheet: not an error worth showing. */
    fun isCancellation(error: Throwable): Boolean =
        error is GetCredentialCancellationException || error is CreateCredentialCancellationException
}
