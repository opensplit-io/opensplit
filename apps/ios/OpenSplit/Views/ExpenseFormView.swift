import MoneyCore
import SwiftUI

enum SplitKind: String, CaseIterable, Identifiable {
    case equal, exact, percent, shares, adjustment
    var id: String { rawValue }

    var label: String {
        switch self {
        case .equal: "Equally"
        case .exact: "Exact amounts"
        case .percent: "Percentages"
        case .shares: "Shares"
        case .adjustment: "Adjustments"
        }
    }

    var short: String {
        switch self {
        case .equal: "="
        case .exact: "1.23"
        case .percent: "%"
        case .shares: "Shares"
        case .adjustment: "+/−"
        }
    }
}

/// Add or edit an expense. The split preview is computed on the phone with
/// MoneyCore, the same math the server and the web use.
struct ExpenseFormView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    private let fixedGroup: Bool
    private let existing: Expense?

    @State private var groupId: String?
    @State private var group: SplitGroup?
    @State private var friendIds: Set<String> = []
    @State private var description = ""
    @State private var amount = ""
    @State private var currency = "USD"
    @State private var date = Date()
    @State private var category = "general"
    @State private var categoryTouched = false
    @State private var notes = ""
    @State private var repeatKind = "once"
    @State private var splitKind = SplitKind.equal
    /// For "equally": who is in. nil means everyone.
    @State private var included: Set<String>?
    /// "kind:userId" -> text, for the other split kinds.
    @State private var values: [String: String] = [:]
    /// A user id, or "multiple".
    @State private var payer = ""
    @State private var payerAmounts: [String: String] = [:]
    /// The split of an expense made on the web or from a receipt: kept as it is.
    @State private var lockedInput: ExpenseInput?
    @State private var saving = false
    /// True after the first Save that failed: from then on, field errors show live.
    @State private var attempted = false
    /// An error the server sent back, kept until the next Save.
    @State private var serverError: (field: ErrorText.FormField?, message: String)?
    /// Where to scroll after a failed Save (a FormField raw value, or "top").
    @State private var scrollTarget = "top"
    /// Goes up by one on each failed Save: runs the scroll, the shake and the haptic.
    @State private var shakeCount = 0
    @State private var clientId = newClientId()
    @State private var ready = false
    @FocusState private var focused: FocusTarget?

    private enum FocusTarget { case description, amount }

    /// The fields in the order they appear on screen, so the first error is the one scrolled to.
    private static let fieldOrder: [ErrorText.FormField] = [.description, .amount, .people, .payer, .split]

    private let codes = MoneyCore.currencies.map(\.code)

    init(groupId: String?, friendId: String?, existing: Expense? = nil) {
        self.existing = existing
        fixedGroup = groupId != nil || friendId != nil || existing != nil
        _groupId = State(initialValue: groupId)
        _friendIds = State(initialValue: friendId.map { [$0] } ?? [])
    }

    // MARK: people and input

    private var meId: String { app.me?.id ?? "" }

    private var people: [User] {
        if let group {
            let inExpense = Set(existing?.shares.map(\.userId) ?? [])
            return group.members.map(\.user) + group.formerMembers.filter { inExpense.contains($0.id) }.map(\.user)
        }
        guard let me = app.me else { return [] }
        let others = friendIds.sorted().map { id in app.friends.first { $0.id == id }?.user ?? User(id: id, name: app.name(id)) }
        return [me.asUser] + others
    }

    private func name(_ id: String) -> String { id == meId ? "You" : (people.first { $0.id == id }?.name ?? app.name(id)) }

    private func value(_ id: String) -> String {
        let text = Format.cleanAmount(values["\(splitKind.rawValue):\(id)"] ?? "")
        return text.isEmpty ? "0" : text
    }

    private func buildInput() throws -> ExpenseInput {
        if let lockedInput { return lockedInput }
        let total = Format.cleanAmount(amount)
        let ids = people.map(\.id)
        let split: SplitSpec
        switch splitKind {
        case .equal:
            split = .equal(participants: ids.filter { included?.contains($0) ?? true })
        case .exact:
            split = .exact(shares: ids.filter { (try? parseAmount(value($0), currency)) != 0 }.map { UserAmount(user: $0, amount: value($0)) })
        case .percent:
            split = .percent(shares: ids.filter { (try? parseDecimal(value($0))) != 0 }.map { UserPercent(user: $0, percent: value($0)) })
        case .shares:
            split = .shares(shares: ids.filter { (try? parseDecimal(value($0))) != 0 }.map { UserShares(user: $0, shares: value($0)) })
        case .adjustment:
            split = .adjustment(shares: ids.map { UserAdjustment(user: $0, adjustment: value($0)) })
        }
        let payers: Payers
        if payer == "multiple" {
            payers = .list(ids.compactMap { id in
                let text = Format.cleanAmount(payerAmounts[id] ?? "")
                return text.isEmpty ? nil : UserAmount(user: id, amount: text)
            })
        } else {
            payers = .list([UserAmount(user: payer, amount: total)])
        }
        return ExpenseInput(currency: currency, total: total.isEmpty ? nil : total, payers: payers, split: split)
    }

    private var preview: Result<ExpenseResult, Error> {
        Result { try computeExpense(try buildInput()) }
    }

    // MARK: errors

    /// What is wrong with the form now: by field, plus anything that belongs to no field.
    private func checkForm() -> (fields: [ErrorText.FormField: String], top: String?) {
        var fields: [ErrorText.FormField: String] = [:]
        var top: String?
        if description.trimmed.isEmpty { fields[.description] = "Enter a description." }
        if group == nil && groupId == nil && friendIds.isEmpty && existing == nil {
            fields[.people] = "Choose a group, or the friends in this expense."
        }
        if case .failure(let failure) = preview {
            let message = ErrorText.message(for: failure)
            var field = ErrorText.field(for: failure)
            // A split made elsewhere has no amount, payer or split rows to point at.
            if lockedInput != nil, field != .people { field = nil }
            if let field {
                if fields[field] == nil { fields[field] = message }
            } else {
                top = message
            }
        }
        return (fields, top)
    }

    /// Field errors show after a failed Save, then update as the person types.
    private var fieldErrors: [ErrorText.FormField: String] {
        var out = attempted ? checkForm().fields : [:]
        if let serverError, let field = serverError.field, out[field] == nil { out[field] = serverError.message }
        return out
    }

    private var topError: String? {
        if let serverError, serverError.field == nil { return serverError.message }
        return attempted ? checkForm().top : nil
    }

    /// Scroll to the field with the error, shake it, and buzz.
    private func fail(at field: ErrorText.FormField?) {
        attempted = true
        scrollTarget = field?.rawValue ?? "top"
        switch field {
        case .description: focused = .description
        case .amount: focused = .amount
        default: focused = nil
        }
        shakeCount += 1
    }

    // MARK: view

    var body: some View {
        let errors = fieldErrors
        return ScrollViewReader { proxy in
            form(errors)
                .onChange(of: shakeCount) { _, _ in
                    withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(scrollTarget, anchor: .center) }
                }
        }
        .sensoryFeedback(.error, trigger: shakeCount)
        .navigationTitle(existing == nil ? "Add expense" : "Edit expense")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save() } }.disabled(saving || !ready)
            }
        }
        .task { await setup() }
        .onChange(of: groupId) { _, _ in Task { await loadGroup() } }
    }

    private func form(_ errors: [ErrorText.FormField: String]) -> some View {
        Form {
            if let topError {
                Section { Label(topError, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red) }
                    .id("top")
            }

            Section {
                TextField("Description", text: $description)
                    .focused($focused, equals: .description)
                    .onChange(of: description) { _, text in
                        if !categoryTouched { category = Categories.guess(text) }
                    }
                    .fieldError(errors[.description] != nil, shake: shakeCount)
                    .id(ErrorText.FormField.description.rawValue)
                if lockedInput == nil {
                    HStack {
                        CurrencyMenu(currency: $currency, codes: codes)
                        TextField("0.00", text: $amount)
                            .keyboardType(.decimalPad)
                            .font(.title2.weight(.semibold).monospacedDigit())
                            .focused($focused, equals: .amount)
                            .accessibilityLabel("Amount")
                    }
                    .fieldError(errors[.amount] != nil, shake: shakeCount)
                    .id(ErrorText.FormField.amount.rawValue)
                } else {
                    LabeledContent("Amount", value: Format.money(abs(existing?.total ?? 0), currency))
                }
            } footer: {
                VStack(alignment: .leading, spacing: 4) {
                    FieldErrorText(message: errors[.description])
                    FieldErrorText(message: errors[.amount])
                }
            }

            withSection(errors[.people])

            if lockedInput == nil {
                paidBySection(errors[.payer])
                splitSection(errors[.split])
            } else {
                Section {
                    Text("This split was made on the web or from a receipt. Change the details here; change the split on \(Brand.domain).")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }

            previewSection

            Section("Details") {
                DatePicker("Date", selection: $date, displayedComponents: .date)
                Picker("Category", selection: Binding(get: { category }, set: { category = $0; categoryTouched = true })) {
                    ForEach(Categories.all.filter { $0.id != "payment" }) { Text("\($0.emoji) \($0.label)").tag($0.id) }
                }
                Picker("Repeat", selection: $repeatKind) {
                    Text("Does not repeat").tag("once")
                    Text("Every week").tag("weekly")
                    Text("Every 2 weeks").tag("fortnightly")
                    Text("Every month").tag("monthly")
                    Text("Every year").tag("yearly")
                }
                TextField("Notes", text: $notes, axis: .vertical).lineLimit(1...5)
            }
        }
    }

    @ViewBuilder
    private func withSection(_ error: String?) -> some View {
        if !fixedGroup {
            Section {
                Picker("Group", selection: $groupId) {
                    Text("No group").tag(String?.none)
                    ForEach(app.groups) { Text($0.name).tag(String?.some($0.id)) }
                }
                .fieldError(error != nil, shake: shakeCount)
                .id(ErrorText.FormField.people.rawValue)
                if groupId == nil {
                    ForEach(app.friends) { friend in
                        Button {
                            if friendIds.contains(friend.id) { friendIds.remove(friend.id) } else { friendIds.insert(friend.id) }
                        } label: {
                            HStack {
                                AvatarView(name: friend.user.name, id: friend.id, size: 26)
                                Text(friend.user.name).foregroundStyle(.primary)
                                Spacer()
                                if friendIds.contains(friend.id) { Image(systemName: "checkmark").foregroundStyle(Theme.banana) }
                            }
                        }
                    }
                }
            } header: {
                Text("With")
            } footer: {
                if let error {
                    FieldErrorText(message: error)
                } else if groupId == nil && friendIds.isEmpty {
                    Text("Choose a group, or the friends in this expense.")
                }
            }
        } else if let group {
            Section {
                LabeledContent("Group", value: group.name)
                    .id(ErrorText.FormField.people.rawValue)
            } footer: {
                FieldErrorText(message: error)
            }
        } else if !friendIds.isEmpty {
            Section {
                LabeledContent("With", value: friendIds.map(name).joined(separator: ", "))
                    .id(ErrorText.FormField.people.rawValue)
            } footer: {
                FieldErrorText(message: error)
            }
        }
    }

    private func paidBySection(_ error: String?) -> some View {
        Section {
            Picker("Paid by", selection: $payer) {
                ForEach(people) { Text($0.id == meId ? "You" : $0.name).tag($0.id) }
                Text("More than one person").tag("multiple")
            }
            .fieldError(error != nil, shake: shakeCount)
            .id(ErrorText.FormField.payer.rawValue)
            if payer == "multiple" {
                ForEach(people) { person in
                    HStack {
                        Text(name(person.id))
                        Spacer()
                        TextField("0.00", text: Binding(get: { payerAmounts[person.id] ?? "" }, set: { payerAmounts[person.id] = $0 }))
                            .keyboardType(.decimalPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 110)
                            .accessibilityLabel("\(name(person.id)) paid")
                    }
                }
            }
        } header: {
            Text("Paid by")
        } footer: {
            FieldErrorText(message: error)
        }
    }

    private func splitSection(_ error: String?) -> some View {
        Section {
            Picker("Split", selection: $splitKind) {
                ForEach(SplitKind.allCases) { Text($0.short).tag($0) }
            }
            .pickerStyle(.segmented)
            .accessibilityLabel("Split \(splitKind.label)")
            .fieldError(error != nil, shake: shakeCount)
            .id(ErrorText.FormField.split.rawValue)
            ForEach(people) { person in
                HStack {
                    AvatarView(name: person.name, id: person.id, size: 26)
                    Text(name(person.id))
                    Spacer()
                    if splitKind == .equal {
                        Toggle(name(person.id), isOn: Binding(
                            get: { included?.contains(person.id) ?? true },
                            set: { on in
                                var set = included ?? Set(people.map(\.id))
                                if on { set.insert(person.id) } else { set.remove(person.id) }
                                included = set
                            }
                        ))
                        .labelsHidden()
                    } else {
                        TextField(splitKind == .shares ? "0" : "0.00", text: Binding(
                            get: { values["\(splitKind.rawValue):\(person.id)"] ?? "" },
                            set: { values["\(splitKind.rawValue):\(person.id)"] = $0 }
                        ))
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .frame(width: 90)
                        .accessibilityLabel("\(name(person.id)) \(splitKind.label)")
                        if splitKind == .percent { Text("%").foregroundStyle(.secondary) }
                    }
                }
            }
        } header: {
            Text("Split \(splitKind.label.lowercased())")
        } footer: {
            if let error {
                FieldErrorText(message: error)
            } else {
                Text(splitHint)
            }
        }
    }

    private var splitHint: String {
        switch splitKind {
        case .equal: return "Everyone switched on pays the same. Leftover cents go to the first people."
        case .exact: return "Type what each person owes. The amounts must add up to the total."
        case .percent: return "The percentages must add up to 100%."
        case .shares: return "For example 2 shares for a couple and 1 for a single person."
        case .adjustment: return "Type what each person pays on top. The rest is split equally."
        }
    }

    @ViewBuilder
    private var previewSection: some View {
        if !Format.cleanAmount(amount).isEmpty || lockedInput != nil {
            Section("Who owes what") {
                switch preview {
                case .success(let result):
                    ForEach(result.lines, id: \.user) { line in
                        HStack {
                            Text(name(line.user))
                            Spacer()
                            Text(line.net == 0 ? "settled" : (line.net > 0 ? "+" : "−") + Format.money(abs(line.net), currency))
                                .monospacedDigit()
                                .foregroundStyle(line.net > 0 ? Theme.owed : line.net < 0 ? Theme.owe : .secondary)
                        }
                    }
                case .failure(let failure):
                    // After a failed Save, the field itself shows this error.
                    if !(attempted && ErrorText.field(for: failure) != nil) {
                        Text(ErrorText.message(for: failure)).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    // MARK: actions

    private func setup() async {
        guard !ready else { return }
        currency = app.me?.defaultCurrency ?? "USD"
        payer = meId
        if let existing { prefill(existing) }
        await loadGroup()
        if existing == nil { focused = .description }
        ready = true
    }

    private func loadGroup() async {
        guard let groupId else {
            group = nil
            return
        }
        group = APIClient.shared.cached("/api/groups/\(groupId)")
        if let loaded = try? await APIClient.shared.get("/api/groups/\(groupId)", as: SplitGroup.self) { group = loaded }
        if existing == nil, let groupCurrency = group?.defaultCurrency { currency = groupCurrency }
    }

    private func prefill(_ e: Expense) {
        description = e.description
        category = e.category
        categoryTouched = true
        notes = e.notes ?? ""
        repeatKind = e.repeatKind ?? "once"
        date = Format.date(from: e.date) ?? Date()
        currency = e.currency
        if e.groupId == nil { friendIds = Set(e.shares.map(\.userId)).subtracting([meId]) }
        guard let input = try? e.input?.decode(ExpenseInput.self) else { return }
        currency = input.currency
        amount = input.total ?? Format.plain(abs(e.total), e.currency)
        switch input.payers {
        case .ownShare:
            payer = "multiple"
            for share in e.shares where share.paid != 0 { payerAmounts[share.userId] = Format.plain(abs(share.paid), e.currency) }
        case .list(let list):
            if list.count == 1 {
                payer = list[0].user
            } else {
                payer = "multiple"
                for p in list { payerAmounts[p.user] = p.amount }
            }
        }
        switch input.split {
        case .equal(let participants):
            splitKind = .equal
            included = Set(participants)
        case .exact(let shares):
            splitKind = .exact
            for s in shares { values["exact:\(s.user)"] = s.amount }
        case .percent(let shares):
            splitKind = .percent
            for s in shares { values["percent:\(s.user)"] = s.percent }
        case .shares(let shares):
            splitKind = .shares
            for s in shares { values["shares:\(s.user)"] = s.shares }
        case .adjustment(let shares):
            splitKind = .adjustment
            for s in shares { values["adjustment:\(s.user)"] = s.adjustment }
        case .reimbursement, .itemized:
            lockedInput = input
        }
        if case .ownShare = input.payers { lockedInput = input }
    }

    private func save() async {
        serverError = nil
        let check = checkForm()
        if let first = Self.fieldOrder.first(where: { check.fields[$0] != nil }) {
            fail(at: first)
            return
        }
        if check.top != nil {
            fail(at: nil)
            return
        }
        let input: ExpenseInput
        do {
            input = try buildInput()
            _ = try computeExpense(input)
        } catch {
            fail(at: ErrorText.field(for: error))
            return
        }
        saving = true
        defer { saving = false }
        var body: [String: JSONValue] = [
            "description": .string(description.trimmed),
            "date": .string(Format.dayString(date)),
            "category": .string(category),
            "notes": notes.trimmed.isEmpty ? .null : .string(notes.trimmed),
            "repeat": .string(repeatKind),
        ]
        do {
            if let existing {
                body["version"] = .number(Double(existing.version))
                if lockedInput == nil { body["input"] = try JSONValue(encoding: input) }
                try await APIClient.shared.send("PATCH", "/api/expenses/\(existing.id)", json: .object(body))
                app.show("Expense updated")
            } else {
                body["groupId"] = groupId.map { .string($0) } ?? .null
                body["input"] = try JSONValue(encoding: input)
                var withId = body
                withId["id"] = .string(clientId)
                do {
                    try await APIClient.shared.send("POST", "/api/expenses", json: .object(withId))
                    app.show("Added “\(description.trimmed)”")
                } catch let offline as APIError where offline.isOffline {
                    // No connection: keep it on the phone and send it later.
                    app.outbox.enqueue(id: clientId, path: "/api/expenses", body: .object(body), label: description.trimmed)
                    app.show("Saved on this device. It syncs when you are back online.")
                }
            }
            dismiss()
            await app.refresh()
        } catch {
            if (error as? APIError)?.code == "version_conflict" { await app.refresh() }
            let field = ErrorText.field(for: error)
            serverError = (field, ErrorText.message(for: error))
            fail(at: field)
        }
    }
}
