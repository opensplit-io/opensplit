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
import kotlinx.serialization.json.buildJsonObject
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

    /** Step 1 of a new account (or a lost passkey): an email code. */
    suspend fun sendCode(email: String) {
        Api.sendUnit("POST", "/api/auth/email/start", buildJsonObject { put("email", email) })
    }

    /** Step 2: the code confirms the email, then the phone makes a passkey. */
    suspend fun createPasskey(activity: Activity, email: String, code: String, name: String?): SessionResponse {
        val start: JsonObject = Api.send("POST", "/api/auth/email/verify", buildJsonObject {
            put("email", email)
            put("code", code)
            if (!name.isNullOrBlank()) put("name", name)
        })
        val options = start.getValue("options").jsonObject
        val response = CredentialManager.create(activity).createCredential(activity, CreatePublicKeyCredentialRequest(options.toString()))
            as? CreatePublicKeyCredentialResponse ?: throw ApiError(400, "passkey_invalid")
        return Api.send("POST", "/api/auth/passkey/register/verify", buildJsonObject {
            put("challengeId", start.getValue("challengeId").jsonPrimitive.content)
            put("response", AppJson.parseToJsonElement(response.registrationResponseJson))
            put("session", "bearer")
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
