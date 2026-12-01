package io.opensplit.app.core

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import io.opensplit.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.security.KeyStore
import java.security.SecureRandom
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** An error from the API, with the same codes the web app shows text for. */
class ApiError(val status: Int, val code: String, val retryAfter: Int? = null) : Exception(code) {
    /** No connection (or the server could not be reached at all). */
    val isOffline: Boolean get() = status == 0
    val isUnauthorized: Boolean get() = status == 401
}

/**
 * Talks to the OpenSplit API with the bearer token. Successful GETs of the main
 * lists are also cached on disk, so the app opens with the last data it saw,
 * even without a connection.
 */
object Api {
    val base: String = BuildConfig.API_BASE.trimEnd('/')

    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build()

    lateinit var cacheDir: File

    fun init(context: Context) {
        cacheDir = File(context.cacheDir, "api").apply { mkdirs() }
    }

    fun url(path: String): String = base + path

    val token: String? get() = TokenStore.read()

    suspend fun data(method: String, path: String, body: ByteArray? = null, contentType: String = "application/json"): String =
        withContext(Dispatchers.IO) {
            val builder = Request.Builder().url(url(path)).header("Accept", "application/json")
            token?.let { builder.header("Authorization", "Bearer $it") }
            builder.method(method, body?.toRequestBody(contentType.toMediaType()))
            val response = try {
                http.newCall(builder.build()).execute()
            } catch (_: IOException) {
                throw ApiError(0, "offline")
            }
            response.use { r ->
                val text = try {
                    r.body.string()
                } catch (_: IOException) {
                    throw ApiError(0, "offline")
                }
                if (!r.isSuccessful) {
                    val code = runCatching { AppJson.parseToJsonElement(text).jsonObject["error"]?.jsonPrimitive?.content }.getOrNull()
                        ?: if (r.code >= 500) "server_error" else "bad_request"
                    // Rate limits say how long to wait, so the app can count down.
                    throw ApiError(r.code, code, r.header("Retry-After")?.toIntOrNull())
                }
                if (method == "GET" && r.header("Content-Type")?.contains("json") == true) saveCache(path, text)
                text
            }
        }

    suspend inline fun <reified T> get(path: String): T = decode(data("GET", path))

    suspend inline fun <reified T> send(method: String, path: String, body: JsonElement = JsonObject(emptyMap())): T =
        decode(data(method, path, body.toString().toByteArray()))

    suspend fun sendUnit(method: String, path: String, body: JsonElement = JsonObject(emptyMap())) {
        data(method, path, body.toString().toByteArray())
    }

    suspend inline fun <reified T> upload(path: String, bytes: ByteArray, contentType: String): T =
        decode(data("PUT", path, bytes, contentType))

    inline fun <reified T> decode(text: String): T = try {
        AppJson.decodeFromString<T>(text)
    } catch (e: IllegalArgumentException) {
        // SerializationException is an IllegalArgumentException: a response the app does not understand.
        android.util.Log.w("OpenSplit", "could not read a response: ${e.message}")
        throw ApiError(200, "bad_response")
    }

    // ---------------------------------------------------------------- offline cache

    fun cacheFile(path: String): File = File(cacheDir, path.replace(Regex("[^A-Za-z0-9]+"), "_") + ".json")

    fun saveCache(path: String, text: String) {
        runCatching { cacheFile(path).writeText(text) }
    }

    /** The last successful response for a GET path, if any. */
    inline fun <reified T> cached(path: String): T? = runCatching { AppJson.decodeFromString<T>(cacheFile(path).readText()) }.getOrNull()

    fun clearCache() {
        cacheDir.deleteRecursively()
        cacheDir.mkdirs()
    }
}

/** A client-made id ([0-9a-z]{20}), so a retried save never makes a copy. */
fun newClientId(): String {
    val alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
    val random = SecureRandom()
    return (1..20).map { alphabet[random.nextInt(alphabet.length)] }.joinToString("")
}

/**
 * The session token, encrypted with a key that never leaves the Android
 * Keystore. Backups are off for the app, so the token stays on this phone.
 */
object TokenStore {
    private const val ALIAS = "opensplit_session"
    private lateinit var prefs: SharedPreferences
    @Volatile private var cached: String? = null
    @Volatile private var loaded = false

    fun init(context: Context) {
        prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build(),
        )
        return generator.generateKey()
    }

    @Synchronized
    fun save(token: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val data = cipher.iv + cipher.doFinal(token.toByteArray())
        prefs.edit { putString("token", Base64.encodeToString(data, Base64.NO_WRAP)) }
        cached = token
        loaded = true
    }

    @Synchronized
    fun read(): String? {
        if (loaded) return cached
        cached = runCatching {
            val raw = prefs.getString("token", null) ?: return@runCatching null
            val data = Base64.decode(raw, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12))
            String(cipher.doFinal(data, 12, data.size - 12))
        }.getOrNull()
        loaded = true
        return cached
    }

    @Synchronized
    fun clear() {
        prefs.edit { remove("token") }
        cached = null
        loaded = true
    }
}
