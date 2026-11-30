import Foundation

/// Settle-up links that open a payment app with the amount filled in
/// (ported from packages/core/src/payment-links.ts). OpenSplit never moves
/// money; the person pays in their own app, then records the payment.
struct PaymentLink: Identifiable, Hashable {
    let app: String
    let label: String
    let appURL: URL?
    let webURL: URL
    var id: String { app }
    /// Open the app when it is installed, else the web page.
    var bestURL: URL { appURL ?? webURL }
}

enum PaymentLinks {
    private static let order = ["venmo", "paypal", "cashapp", "revolut", "upi", "monzo"]
    private static let labels = ["venmo": "Venmo", "paypal": "PayPal", "cashapp": "Cash App", "revolut": "Revolut", "upi": "UPI", "monzo": "Monzo"]
    private static let currencies: [String: [String]?] = [
        "venmo": ["USD"], "cashapp": ["USD", "GBP"], "paypal": nil, "revolut": nil, "upi": ["INR"], "monzo": ["GBP"],
    ]

    static func supports(_ app: String, _ currency: String) -> Bool {
        guard let list = currencies[app] else { return false }
        return list?.contains(currency) ?? true
    }

    private static func clean(_ handle: String) -> String {
        var h = handle.trimmingCharacters(in: .whitespaces)
        if h.hasPrefix("@") || h.hasPrefix("$") { h.removeFirst() }
        return h.filter { $0.isASCII && ($0.isLetter || $0.isNumber || "._@-".contains($0)) }
    }

    private static func handle(_ handles: PaymentHandles, _ app: String) -> String? {
        switch app {
        case "venmo": handles.venmo
        case "paypal": handles.paypal
        case "cashapp": handles.cashapp
        case "revolut": handles.revolut
        case "upi": handles.upi
        case "monzo": handles.monzo
        default: nil
        }
    }

    /// `value` is the plain decimal amount ("12.50").
    static func links(_ handles: PaymentHandles, value: String, currency: String, note: String) -> [PaymentLink] {
        let memo = String(note.prefix(100)).addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        var out: [PaymentLink] = []
        for app in order {
            guard let raw = handle(handles, app), supports(app, currency) else { continue }
            let h = clean(raw)
            guard !h.isEmpty, let encoded = h.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "._-"))) else { continue }
            let label = labels[app]!
            switch app {
            case "venmo":
                out.append(PaymentLink(app: app, label: label,
                                       appURL: URL(string: "venmo://paycharge?txn=pay&recipients=\(encoded)&amount=\(value)&note=\(memo)"),
                                       webURL: URL(string: "https://venmo.com/\(encoded)?txn=pay&amount=\(value)&note=\(memo)")!))
            case "paypal":
                out.append(PaymentLink(app: app, label: label, appURL: nil, webURL: URL(string: "https://paypal.me/\(encoded)/\(value)\(currency)")!))
            case "cashapp":
                out.append(PaymentLink(app: app, label: label, appURL: nil, webURL: URL(string: "https://cash.app/$\(encoded)/\(value)")!))
            case "revolut":
                out.append(PaymentLink(app: app, label: label, appURL: nil, webURL: URL(string: "https://revolut.me/\(encoded)")!))
            case "upi":
                let url = URL(string: "upi://pay?pa=\(encoded)&am=\(value)&cu=\(currency)&tn=\(memo)")!
                out.append(PaymentLink(app: app, label: label, appURL: url, webURL: url))
            case "monzo":
                out.append(PaymentLink(app: app, label: label, appURL: nil, webURL: URL(string: "https://monzo.me/\(encoded)/\(value)")!))
            default: break
            }
        }
        return out
    }
}
