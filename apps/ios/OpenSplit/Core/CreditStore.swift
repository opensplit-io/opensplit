import Foundation
import Observation
import StoreKit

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

    /// Listen for purchases approved later (Ask to Buy) or made while the app was closed.
    func start() {
        updates?.cancel()
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                await self?.send(result)
            }
        }
        Task {
            // A consumable that was paid for but never reached the server stays unfinished: send it now.
            for await result in Transaction.unfinished { await send(result) }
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

    func buy() async {
        guard let product else {
            message = "Receipt scans are not available in this App Store yet."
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
                if message == nil { message = "Thank you! \(packCredits) receipt scans added. Our Claude bill thanks you too." }
            case .pending:
                message = "The purchase is waiting for approval. Your credits arrive when it is approved."
            case .userCancelled:
                break
            @unknown default:
                break
            }
        } catch {
            message = error.localizedDescription
        }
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
