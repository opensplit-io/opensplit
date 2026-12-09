import Foundation
import Observation
import StoreKit
import SwiftUI

/// Receipt credits on iOS with StoreKit 2. Everything in OpenSplit is free; the
/// one thing that costs real money is AI reading receipt photos, so that runs
/// on credits. The pack is a consumable (100 receipts, $20, paid once). The
/// purchase is tied to the account with appAccountToken, and every transaction
/// is sent to the server, which checks Apple's signature itself before it adds
/// the credits. A transaction is finished only once the server has it.
@MainActor
@Observable
final class CreditStore {
    /// The consumable in App Store Connect (and OpenSplit.storekit).
    static let productId = "\(Brand.bundleId).receipts100"

    var product: Product?
    var billing: BillingStatus?
    var busy = false
    var message: String?
    private var updates: Task<Void, Never>?

    var credits: Int { billing?.credits ?? 0 }
    var packCredits: Int { billing?.pack.credits ?? 100 }
    /// The App Store's own local price when it is known, else the server's label.
    var packPrice: String { product?.displayPrice ?? billing?.pack.price ?? "$20" }

    /// Listen for purchases approved later (Ask to Buy), made while the app was
    /// closed, or delivered here instead of to the purchase call.
    func start() {
        updates?.cancel()
        updates = Task { [weak self] in
            for await result in StoreKit.Transaction.updates {
                guard let self else { return }
                if await self.send(result) { self.thank() }
            }
        }
        Task {
            // A consumable that was paid for but never reached the server stays unfinished: send it now.
            for await result in StoreKit.Transaction.unfinished { await send(result) }
            await load()
        }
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

    /// Buy one pack. `purchase` is SwiftUI's purchase action, so StoreKit shows its
    /// sheet in this window's scene (an iPhone app on an iPad needs that).
    func buy(using purchase: PurchaseAction) async {
        busy = true
        message = nil
        defer { busy = false }
        if product == nil || billing == nil { await load() }
        guard let product else {
            message = "Receipt scans are not available in this App Store yet. Try again later."
            return
        }
        guard let token = billing.flatMap({ UUID(uuidString: $0.appAccountToken) }) else {
            message = ErrorText.message(code: "offline", status: 0)
            return
        }
        let before = credits
        do {
            switch try await purchase(product, options: [.appAccountToken(token)]) {
            case .success(let result):
                if await send(result) || credits > before { thank() }
                else if message == nil { message = "Your purchase went through. Your receipt scans appear in a moment." }
            case .pending:
                message = "The purchase is waiting for approval. Your credits arrive when it is approved."
            case .userCancelled:
                break
            @unknown default:
                break
            }
        } catch {
            await load()
            // Apple's server tells ours about every purchase too: if the scans
            // already arrived, the purchase worked whatever StoreKit says.
            if credits > before { thank() } else { message = error.localizedDescription }
        }
    }

    private func thank() {
        message = "Thank you! \(packCredits) receipt scans added. Our Claude bill thanks you too."
    }

    /// Send a signed transaction to the server. Finish it when the server has an answer,
    /// so StoreKit does not deliver it again; keep it when the server could not be reached.
    /// Returns true when the server counted it.
    @discardableResult
    private func send(_ result: VerificationResult<StoreKit.Transaction>) async -> Bool {
        guard result.unsafePayloadValue.productID == Self.productId else { return false }
        var counted = false
        do {
            try await APIClient.shared.send("POST", "/api/billing/apple/transaction", json: ["signedTransaction": .string(result.jwsRepresentation)])
            await result.unsafePayloadValue.finish()
            counted = true
        } catch let error as APIError {
            if (400..<500).contains(error.status) && error.status != 401 {
                await result.unsafePayloadValue.finish()
                message = ErrorText.message(code: error.code, status: error.status)
            }
        } catch {}
        await load()
        return counted
    }
}
