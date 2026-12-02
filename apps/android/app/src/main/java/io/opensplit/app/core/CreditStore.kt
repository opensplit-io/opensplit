package io.opensplit.app.core

import android.app.Activity
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import com.android.billingclient.api.queryProductDetails
import com.android.billingclient.api.queryPurchasesAsync
import io.opensplit.app.BuildConfig
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.coroutines.resume

/**
 * Receipt credits on Android: Google Play Billing. Everything in OpenSplit is
 * free; AI reading receipt photos is the one thing that costs real money, so it
 * runs on credits. The pack is a one-time consumable (100 receipts, $20).
 *
 * The purchase is tied to the account by the obfuscated account id (our
 * per-user UUID from GET /api/billing). The server checks every purchase with
 * the Play Developer API, adds the credits once, and consumes the purchase so it
 * can be bought again. A purchase the server never saw stays unconsumed, so the
 * app sends it again at the next start.
 */
class CreditStore(private val context: Context, private val app: AppState) : PurchasesUpdatedListener {
    var billing by mutableStateOf<Billing?>(null)
        private set
    var product by mutableStateOf<ProductDetails?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var message by mutableStateOf<String?>(null)

    val credits: Int get() = billing?.credits ?: 0
    val packCredits: Int get() = billing?.pack?.credits ?: 100

    private var client: BillingClient? = null

    fun start() {
        app.scope.launch {
            load()
            loadProduct()
            // Packs paid for but not yet counted (for example, bought while offline).
            sync()
        }
    }

    fun stop() {
        client?.endConnection()
        client = null
        billing = null
        product = null
    }

    suspend fun load() {
        billing = runCatching { Api.get<Billing>("/api/billing") }.getOrNull()
    }

    private suspend fun connected(): BillingClient? {
        client?.takeIf { it.isReady }?.let { return it }
        val next = client ?: BillingClient.newBuilder(context)
            .setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build()
            .also { client = it }
        val ok = suspendCancellableCoroutine { continuation ->
            next.startConnection(object : BillingClientStateListener {
                override fun onBillingSetupFinished(result: BillingResult) {
                    if (continuation.isActive) continuation.resume(result.responseCode == BillingClient.BillingResponseCode.OK)
                }

                override fun onBillingServiceDisconnected() {
                    if (continuation.isActive) continuation.resume(false)
                }
            })
        }
        return next.takeIf { ok }
    }

    private suspend fun loadProduct() {
        val billingClient = connected() ?: return
        val params = QueryProductDetailsParams.newBuilder()
            .setProductList(
                listOf(
                    QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(BuildConfig.PLAY_PACK_PRODUCT)
                        .setProductType(BillingClient.ProductType.INAPP)
                        .build(),
                ),
            )
            .build()
        product = billingClient.queryProductDetails(params).productDetailsList?.firstOrNull()
    }

    /** Play's own local price when it is known (for example "$20.00"), else the server's label. */
    val priceText: String
        get() = product?.oneTimePurchaseOfferDetailsList?.firstOrNull()?.formattedPrice
            ?: billing?.pack?.price ?: "$20"

    fun buy(activity: Activity) {
        app.scope.launch {
            busy = true
            message = null
            try {
                load()
                val token = billing?.appAccountToken
                val billingClient = connected()
                if (product == null) loadProduct()
                val details = product
                val offer = details?.oneTimePurchaseOfferDetailsList?.firstOrNull()
                if (billingClient == null || details == null || token.isNullOrEmpty()) {
                    message = "Receipt scans are not available from Google Play yet. Try again later."
                    return@launch
                }
                val productParams = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details)
                offer?.offerToken?.let { productParams.setOfferToken(it) }
                val params = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(listOf(productParams.build()))
                    .setObfuscatedAccountId(token)
                    .build()
                billingClient.launchBillingFlow(activity, params)
            } finally {
                busy = false
            }
        }
    }

    /** Send every pack Play still holds as unconsumed to the server (it counts each one once). */
    private suspend fun sync() {
        val billingClient = connected() ?: return
        val result = billingClient.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build())
        var sent = 0
        for (purchase in result.purchasesList) if (send(purchase)) sent += 1
        if (sent > 0) load()
    }

    override fun onPurchasesUpdated(result: BillingResult, purchases: MutableList<Purchase>?) {
        when (result.responseCode) {
            BillingClient.BillingResponseCode.OK -> app.scope.launch {
                busy = true
                try {
                    val before = credits
                    purchases?.forEach { send(it) }
                    load()
                    if (credits > before) app.show("Thank you! $packCredits receipt scans added. Our Claude bill thanks you too.")
                } finally {
                    busy = false
                }
            }
            BillingClient.BillingResponseCode.USER_CANCELED -> Unit
            // An earlier pack was paid for but not counted yet: count it now, then try again.
            BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> app.scope.launch {
                sync()
                message = "Your earlier top-up is now added. You can top up again."
            }
            else -> message = "The purchase did not go through (${result.debugMessage.ifBlank { "code ${result.responseCode}" }})."
        }
    }

    /** Send one purchase to the server, which checks it with Google, adds the credits and consumes it. */
    private suspend fun send(purchase: Purchase): Boolean {
        if (!purchase.products.contains(BuildConfig.PLAY_PACK_PRODUCT)) return false
        if (purchase.purchaseState != Purchase.PurchaseState.PURCHASED) {
            if (purchase.purchaseState == Purchase.PurchaseState.PENDING) message = "The payment is pending. Your credits arrive when Google Play confirms it."
            return false
        }
        return try {
            Api.sendUnit("POST", "/api/billing/play/purchase", buildJsonObject { put("purchaseToken", purchase.purchaseToken) })
            true
        } catch (error: ApiError) {
            message = ErrorText.message(error)
            false
        }
    }
}
