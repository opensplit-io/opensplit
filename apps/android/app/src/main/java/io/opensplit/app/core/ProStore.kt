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
 * Pro on Android: Google Play Billing. The purchase is tied to the account by
 * the obfuscated account id (our per-user UUID from GET /api/billing). The
 * server checks every purchase with the Play Developer API, acknowledges it,
 * and stores the entitlement; the app only shows what the server says.
 */
class ProStore(private val context: Context, private val app: AppState) : PurchasesUpdatedListener {
    var billing by mutableStateOf<Billing?>(null)
        private set
    var product by mutableStateOf<ProductDetails?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var message by mutableStateOf<String?>(null)

    val isPro: Boolean get() = billing?.pro == true

    private var client: BillingClient? = null

    fun start() {
        app.scope.launch {
            load()
            loadProduct()
            // Purchases made while the app was closed, or not yet sent to the server.
            sync(showDone = false)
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
                        .setProductId(BuildConfig.PLAY_PRO_PRODUCT)
                        .setProductType(BillingClient.ProductType.SUBS)
                        .build(),
                ),
            )
            .build()
        product = billingClient.queryProductDetails(params).productDetailsList?.firstOrNull()
    }

    /** "$4.99 a month", from Play when it knows the price. */
    val priceText: String
        get() = product?.subscriptionOfferDetails?.firstOrNull()?.pricingPhases?.pricingPhaseList?.lastOrNull()?.formattedPrice
            ?.let { "$it a month" } ?: "$5 a month"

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
                val offer = details?.subscriptionOfferDetails?.firstOrNull()
                if (billingClient == null || details == null || offer == null || token.isNullOrEmpty()) {
                    message = "Pro is not available from Google Play yet. Try again later."
                    return@launch
                }
                val params = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(
                        listOf(
                            BillingFlowParams.ProductDetailsParams.newBuilder()
                                .setProductDetails(details)
                                .setOfferToken(offer.offerToken)
                                .build(),
                        ),
                    )
                    .setObfuscatedAccountId(token)
                    .build()
                billingClient.launchBillingFlow(activity, params)
            } finally {
                busy = false
            }
        }
    }

    /** Restore: send every Pro purchase Play knows about for this Google account to the server again. */
    fun restore() {
        app.scope.launch { sync(showDone = true) }
    }

    private suspend fun sync(showDone: Boolean) {
        val billingClient = connected() ?: return
        busy = true
        try {
            val result = billingClient.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build())
            var sent = 0
            for (purchase in result.purchasesList) if (send(purchase)) sent += 1
            load()
            if (showDone) message = if (sent > 0 || isPro) "Your purchases are up to date." else "No Pro purchase found for this Google account."
        } finally {
            busy = false
        }
    }

    override fun onPurchasesUpdated(result: BillingResult, purchases: MutableList<Purchase>?) {
        when (result.responseCode) {
            BillingClient.BillingResponseCode.OK -> app.scope.launch {
                busy = true
                try {
                    purchases?.forEach { send(it) }
                    load()
                    if (isPro) app.show("Thank you! You have Pro.")
                } finally {
                    busy = false
                }
            }
            BillingClient.BillingResponseCode.USER_CANCELED -> Unit
            else -> message = "The purchase did not go through (${result.debugMessage.ifBlank { "code ${result.responseCode}" }})."
        }
    }

    /** Send one purchase to the server, which checks it with Google and acknowledges it. */
    private suspend fun send(purchase: Purchase): Boolean {
        if (purchase.purchaseState != Purchase.PurchaseState.PURCHASED) {
            if (purchase.purchaseState == Purchase.PurchaseState.PENDING) message = "The payment is pending. Pro starts when Google Play confirms it."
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
