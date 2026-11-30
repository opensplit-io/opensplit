import Foundation
import Observation
import StoreKit

/// Pro on iOS with StoreKit 2. Everything in OpenSplit is free; Pro only adds
/// AI receipt reading. The purchase is tied to the account with
/// appAccountToken, and every transaction is sent to the server, which checks
/// Apple's signature itself before it turns Pro on.
@MainActor
@Observable
final class ProStore {
    /// The auto-renewable subscription in App Store Connect (and OpenSplit.storekit).
    static let productId = "\(Brand.bundleId).pro.monthly"

    var product: Product?
    var billing: BillingStatus?
    var busy = false
    var message: String?
    private var updates: Task<Void, Never>?

    var isPro: Bool { billing?.pro ?? false }

    /// Listen for renewals, refunds and purchases made on another device or approved later.
    func start() {
        updates?.cancel()
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                await self?.send(result)
            }
        }
        Task { await load() }
    }

    func stop() {
        updates?.cancel()
        updates = nil
        billing = nil
    }

    func load() async {
        if let status = try? await APIClient.shared.get("/api/billing", as: BillingStatus.self) { billing = status }
        if product == nil { product = try? await Product.products(for: [Self.productId]).first }
    }

    func buy() async {
        guard let product else {
            message = "Pro is not available in this App Store yet."
            return
        }
        if billing == nil { await load() }
        guard let token = billing.flatMap({ UUID(uuidString: $0.appAccountToken) }) else {
            message = ErrorText.message(code: "offline", status: 0)
            return
        }
        busy = true
        message = nil
        defer { busy = false }
        do {
            switch try await product.purchase(options: [.appAccountToken(token)]) {
            case .success(let result):
                await send(result)
            case .pending:
                message = "The purchase is waiting for approval. Pro turns on when it is approved."
            case .userCancelled:
                break
            @unknown default:
                break
            }
        } catch {
            message = error.localizedDescription
        }
    }

    /// "Restore purchases": ask the App Store for this Apple ID's subscriptions again.
    func restore() async {
        busy = true
        message = nil
        defer { busy = false }
        do {
            try await AppStore.sync()
        } catch StoreKitError.userCancelled {
            // The person closed the Apple ID sheet.
        } catch {
            message = error.localizedDescription
        }
        for await result in Transaction.currentEntitlements { await send(result) }
        await load()
        if billing?.pro != true && message == nil { message = "No Pro subscription was found for this Apple ID." }
    }

    /// Send a signed transaction to the server. Finish it when the server has an answer,
    /// so StoreKit does not deliver it again; keep it when the server could not be reached.
    private func send(_ result: VerificationResult<Transaction>) async {
        guard result.unsafePayloadValue.productID == Self.productId else { return }
        do {
            try await APIClient.shared.send("POST", "/api/billing/apple/transaction", json: ["signedTransaction": .string(result.jwsRepresentation)])
            await result.unsafePayloadValue.finish()
        } catch let error as APIError {
            if (400..<500).contains(error.status) && error.status != 401 {
                await result.unsafePayloadValue.finish()
                message = ErrorText.message(code: error.code, status: error.status)
            }
        } catch {}
        await load()
    }
}
