import MoneyCore
import SwiftUI

/// Record a payment. When you pay, buttons open Venmo, PayPal and the others
/// with the amount filled in; OpenSplit never moves money itself.
struct SettleUpView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let draft: SettleDraft
    @State private var group: SplitGroup?
    @State private var from = ""
    @State private var to = ""
    @State private var amount = ""
    @State private var currency = "USD"
    @State private var date = Date()
    @State private var saving = false
    @State private var error: String?
    @State private var clientId = newClientId()
    @State private var ready = false

    private let codes = MoneyCore.currencies.map(\.code)
    private var meId: String { app.me?.id ?? "" }

    private var people: [User] {
        if let group { return group.members.map(\.user) }
        return [app.me?.asUser].compactMap { $0 } + app.friends.map(\.user)
    }

    private func name(_ id: String) -> String { id == meId ? "You" : (people.first { $0.id == id }?.name ?? app.name(id)) }

    /// The amount as the API wants it ("12.50"), or nil when it is not valid.
    private var cleanAmount: String? {
        guard let minor = try? parseAmount(Format.cleanAmount(amount), currency), minor > 0 else { return nil }
        return try? formatAmount(minor, currency)
    }

    private var links: [PaymentLink] {
        guard from == meId, let value = cleanAmount, let payee = people.first(where: { $0.id == to }) else { return [] }
        return PaymentLinks.links(payee.paymentHandles, value: value, currency: currency, note: "\(Brand.name) settle up")
    }

    var body: some View {
        Form {
            if let group, !group.debts.isEmpty {
                Section("Suggested") {
                    ForEach(group.debts.filter { $0.from == meId || $0.to == meId }, id: \.self) { debt in
                        Button {
                            from = debt.from
                            to = debt.to
                            currency = debt.currency
                            amount = Format.plain(debt.amount, debt.currency)
                        } label: {
                            HStack {
                                Text("\(name(debt.from)) pays \(lowerYou(name(debt.to)))").foregroundStyle(.primary)
                                Spacer()
                                Text(Format.money(debt.amount, debt.currency)).monospacedDigit()
                            }
                        }
                    }
                }
            }
            Section {
                Picker("Who paid", selection: $from) {
                    ForEach(people) { Text(name($0.id)).tag($0.id) }
                }
                Picker("Who got the money", selection: $to) {
                    ForEach(people) { Text(name($0.id)).tag($0.id) }
                }
                HStack {
                    CurrencyMenu(currency: $currency, codes: codes)
                    TextField("0.00", text: $amount)
                        .keyboardType(.decimalPad)
                        .font(.title2.weight(.semibold).monospacedDigit())
                        .accessibilityLabel("Amount")
                }
                DatePicker("Date", selection: $date, displayedComponents: .date)
            }
            if !links.isEmpty {
                Section {
                    ForEach(links) { link in
                        Button {
                            openURL(link.bestURL) { accepted in
                                if !accepted { openURL(link.webURL) }
                            }
                        } label: {
                            Label("Pay with \(link.label)", systemImage: "arrow.up.right.square")
                        }
                    }
                } header: {
                    Text("Pay in an app")
                } footer: {
                    Text("Then come back and record the payment here.")
                }
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Settle up")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Record") { Task { await save() } }.disabled(saving || !ready || cleanAmount == nil || from == to)
            }
        }
        .task { await setup() }
    }

    private func setup() async {
        guard !ready else { return }
        if let groupId = draft.groupId {
            group = APIClient.shared.cached("/api/groups/\(groupId)")
            if let loaded = try? await APIClient.shared.get("/api/groups/\(groupId)", as: SplitGroup.self) { group = loaded }
        }
        currency = draft.currency ?? group?.defaultCurrency ?? app.me?.defaultCurrency ?? "USD"
        from = draft.from ?? meId
        to = draft.to ?? people.first { $0.id != from }?.id ?? ""
        if let minor = draft.amount { amount = Format.plain(minor, currency) }
        ready = true
    }

    private func save() async {
        guard let value = cleanAmount else { return }
        error = nil
        saving = true
        defer { saving = false }
        let body: JSONValue = [
            "groupId": draft.groupId.map { .string($0) } ?? .null,
            "from": .string(from),
            "to": .string(to),
            "amount": .string(value),
            "currency": .string(currency),
            "date": .string(Format.dayString(date)),
        ]
        var withId = body
        if case .object(var object) = withId {
            object["id"] = .string(clientId)
            withId = .object(object)
        }
        do {
            try await APIClient.shared.send("POST", "/api/payments", json: withId)
            app.show("Recorded: \(name(from)) paid \(lowerYou(name(to))) \(Format.money((try? parseAmount(value, currency)) ?? 0, currency))")
        } catch let offline as APIError where offline.isOffline {
            app.outbox.enqueue(id: clientId, path: "/api/payments", body: body, label: "\(value) \(currency)")
            app.show("Saved on this device. It syncs when you are back online.")
        } catch {
            self.error = ErrorText.message(for: error)
            return
        }
        dismiss()
        await app.refresh()
    }
}
