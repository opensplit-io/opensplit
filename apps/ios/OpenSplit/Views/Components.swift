import CoreImage.CIFilterBuiltins
import SwiftUI

struct AvatarView: View {
    let name: String
    var id: String = ""
    var size: CGFloat = 36

    private static let colors: [Color] = [.teal, .orange, .indigo, .pink, .green, .purple, .blue, .brown, .mint, .cyan]

    var body: some View {
        let initials = name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
        let seed = (id.isEmpty ? name : id).unicodeScalars.reduce(UInt(5381)) { ($0 &* 33) &+ UInt($1.value) }
        Text(initials.isEmpty ? "?" : initials)
            .font(.system(size: size * 0.38, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Self.colors[Int(seed % UInt(Self.colors.count))].gradient, in: Circle())
            .accessibilityHidden(true)
    }
}

/// "owes you $5.00" in green, "you owe $3.00" in orange, or "settled up".
struct BalanceLabel: View {
    let amounts: [Amount]
    var owedLabel = "owes you"
    var oweLabel = "you owe"

    var body: some View {
        let live = amounts.filter { $0.amount != 0 }
        if live.isEmpty {
            Text("settled up").font(.subheadline).foregroundStyle(.secondary)
        } else {
            VStack(alignment: .trailing, spacing: 2) {
                ForEach(live, id: \.currency) { a in
                    VStack(alignment: .trailing, spacing: 0) {
                        Text(a.amount > 0 ? owedLabel : oweLabel).font(.caption2.weight(.medium)).textCase(.uppercase)
                        Text(Format.money(abs(a.amount), a.currency)).font(.subheadline.weight(.semibold)).monospacedDigit()
                    }
                    .foregroundStyle(a.amount > 0 ? Theme.owed : Theme.owe)
                }
            }
        }
    }
}

struct GroupIcon: View {
    let type: String

    var body: some View {
        let symbol = ["home": "house.fill", "trip": "airplane", "couple": "heart.fill"][type] ?? "person.3.fill"
        Image(systemName: symbol)
            .font(.system(size: 16, weight: .semibold))
            .foregroundStyle(Theme.onBanana)
            .frame(width: 36, height: 36)
            .background(Theme.bananaGradient, in: RoundedRectangle(cornerRadius: 10))
    }
}

struct ToastView: View {
    @Environment(AppState.self) private var app
    @Environment(\.horizontalSizeClass) private var width
    @State private var windowWidth: CGFloat = 0
    /// The unfolded iPhone Duo: compact, but wide, with the tab bar on the side.
    private var verticalTabs: Bool { windowWidth >= twoColumnMinWidth }

    var body: some View {
        ZStack(alignment: .bottom) {
            // Measures the whole window (the toast itself is narrow or absent).
            Color.clear
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { windowWidth = $0 }
                .allowsHitTesting(false)
            content
        }
    }

    @ViewBuilder
    private var content: some View {
        if let toast = app.toast {
            Text(toast)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.white)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(.black.opacity(0.85), in: Capsule())
                // Above the bottom tab bar on phones. iPad (tabs at the top) and
                // the unfolded iPhone Duo (tabs at the side) need far less.
                .padding(.bottom, width == .compact && verticalTabs == false ? 90 : 24)
                .padding(.horizontal)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .onTapGesture { app.toast = nil }
                .accessibilityAddTraits(.isStaticText)
        }
    }
}

/// Shown when the phone is offline or new expenses wait to be sent.
struct SyncBanner: View {
    @Environment(AppState.self) private var app

    var body: some View {
        let waiting = app.outbox.items
        if !app.online || !waiting.isEmpty {
            Label {
                if waiting.isEmpty {
                    Text("Offline. You see the last data you loaded.")
                } else {
                    Text("\(waiting.count) waiting to sync: \(waiting.map(\.label).joined(separator: ", "))").lineLimit(2)
                }
            } icon: {
                Image(systemName: app.online ? "arrow.triangle.2.circlepath" : "wifi.slash")
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
    }
}

struct QRCodeView: View {
    let text: String

    var body: some View {
        if let image = Self.make(text) {
            Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
                .accessibilityLabel("QR code")
        }
    }

    static func make(_ text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
              let image = CIContext().createCGImage(output, from: output.extent)
        else { return nil }
        return UIImage(cgImage: image)
    }
}

/// A currency menu that shows the code.
struct CurrencyMenu: View {
    @Binding var currency: String
    let codes: [String]

    var body: some View {
        Menu {
            Picker("Currency", selection: $currency) {
                ForEach(codes, id: \.self) { Text($0).tag($0) }
            }
        } label: {
            Text(currency).font(.headline.monospaced()).padding(.horizontal, 10).padding(.vertical, 6)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
        }
        .accessibilityLabel("Currency \(currency)")
    }
}

/// One line per expense, like the web list: date, category, who paid, and your part.
struct ExpenseRow: View {
    @Environment(AppState.self) private var app
    let expense: Expense
    var group: SplitGroup?
    var people: [User] = []

    var body: some View {
        let me = app.me?.id ?? ""
        let mine = expense.share(of: me)
        HStack(spacing: 12) {
            Text(Format.shortDay(expense.date)).font(.caption2).foregroundStyle(.secondary).frame(width: 46, alignment: .leading)
            Text(expense.isPayment ? "💸" : Categories.get(expense.category).emoji).font(.title2)
            VStack(alignment: .leading, spacing: 2) {
                Text(expense.description).lineLimit(1)
                Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            if let net = mine?.net, net != 0 {
                VStack(alignment: .trailing, spacing: 0) {
                    Text(expense.isPayment ? (net > 0 ? "you paid" : "you got") : (net > 0 ? "you lent" : "you borrowed")).font(.caption2)
                    Text(Format.money(abs(net), expense.currency)).font(.subheadline.weight(.semibold)).monospacedDigit()
                }
                .foregroundStyle(net > 0 ? Theme.owed : Theme.owe)
            } else {
                Text(mine == nil ? "not involved" : "no balance").font(.caption).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        let name: (String) -> String = { id in app.name(id, in: group, people: people) }
        if expense.isPayment {
            let fromId: String = expense.shares.first(where: { $0.net > 0 })?.userId ?? ""
            let toId: String = expense.shares.first(where: { $0.net < 0 })?.userId ?? ""
            let amount = Format.money(abs(expense.total), expense.currency)
            return "\(name(fromId)) paid \(lowerYou(name(toId))) \(amount)"
        }
        let payers = expense.payers
        if payers.count == 1 { return "\(name(payers[0].userId)) paid \(Format.money(abs(expense.total), expense.currency))" }
        return "\(payers.count) people paid \(Format.money(abs(expense.total), expense.currency))"
    }
}

func lowerYou(_ name: String) -> String { name == "You" ? "you" : name }

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// A person entered by name or email, as the API expects ("{email}" or "{name}").
func personRef(_ text: String) -> JSONValue? {
    let value = text.trimmed
    guard !value.isEmpty else { return nil }
    return value.contains("@") ? ["email": .string(value)] : ["name": .string(value)]
}
