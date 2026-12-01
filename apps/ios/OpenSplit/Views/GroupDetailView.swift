import SwiftUI

struct GroupDetailView: View {
    @Environment(AppState.self) private var app
    let groupId: String
    @State private var group: SplitGroup?
    @State private var expenses: [Expense] = []
    @State private var receipts: [Receipt] = []
    @State private var tab = "expenses"
    @State private var error: String?
    @State private var startingReceipt = false

    private var groupPath: String { "/api/groups/\(groupId)" }
    private var expensesPath: String { "/api/groups/\(groupId)/expenses?limit=200" }

    var body: some View {
        List {
            SyncBanner()
            if let group {
                Section { header(group) }
                if !receipts.isEmpty {
                    Section("Receipts being split") {
                        ForEach(receipts) { receipt in
                            Button { app.sheet = .receipt(receipt.id) } label: { receiptRow(receipt) }
                        }
                    }
                }
                // Its own section: rows below it get a card with all four corners rounded.
                Section {
                    Picker("Show", selection: $tab) {
                        Text("Expenses").tag("expenses")
                        Text("Balances").tag("balances")
                        Text("Settings").tag("settings")
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
                .listSectionSpacing(.compact)

                switch tab {
                case "balances": balances(group)
                case "settings": GroupSettingsSection(group: group, reload: load)
                default: expenseList(group)
                }
            } else if let error {
                ContentUnavailableView("Could not open this group", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(group?.name ?? "Group")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { app.sheet = .addExpense(groupId: groupId, friendId: nil) } label: { Label("Add expense", systemImage: "plus") }
            }
        }
        .refreshable { await load() }
        .task(id: app.revision) { await load() }
    }

    @ViewBuilder
    private func header(_ group: SplitGroup) -> some View {
        let mine = group.members.first { $0.id == app.me?.id }?.balance ?? []
        HStack(spacing: 12) {
            GroupIcon(type: group.type)
            VStack(alignment: .leading, spacing: 2) {
                Text(group.name).font(.headline)
                Text("\(group.members.count) people").font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            BalanceLabel(amounts: mine, owedLabel: "you are owed", oweLabel: "you owe")
        }
        // Same height and width: each button takes half the row.
        HStack(spacing: 10) {
            Button { app.sheet = .settleUp(SettleDraft(groupId: group.id)) } label: {
                Label("Settle up", systemImage: "arrow.left.arrow.right").frame(maxWidth: .infinity)
            }
            .buttonStyle(.banana)
            Button { Task { await startReceipt() } } label: {
                Label("Split a receipt", systemImage: "receipt").frame(maxWidth: .infinity)
            }
            .buttonStyle(.bananaSecondary)
            .disabled(startingReceipt)
        }
        .lineLimit(1)
        .controlSize(.small)
    }

    private func receiptRow(_ receipt: Receipt) -> some View {
        HStack {
            Image(systemName: "receipt").foregroundStyle(Theme.banana)
            VStack(alignment: .leading) {
                Text(receipt.merchant ?? "Receipt").foregroundStyle(.primary)
                Text(receipt.items.isEmpty ? "no items yet" : receipt.unclaimed > 0 ? "\(Format.money(receipt.unclaimed, receipt.currency)) not claimed" : "ready to save")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Text("Open").font(.caption.weight(.semibold)).foregroundStyle(Theme.banana)
        }
    }

    @ViewBuilder
    private func expenseList(_ group: SplitGroup) -> some View {
        if expenses.isEmpty {
            // Plain text under the tabs, not a card.
            Section {
                Text("No expenses yet. Add the first one with +.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
            .listSectionSpacing(.compact)
        } else {
            Section {
                ForEach(expenses) { expense in
                    NavigationLink(value: Route.expense(expense.id)) { ExpenseRow(expense: expense, group: group) }
                }
            }
        }
    }

    @ViewBuilder
    private func balances(_ group: SplitGroup) -> some View {
        Section("Balances") {
            ForEach(group.members) { member in
                HStack(spacing: 12) {
                    AvatarView(name: member.user.name, id: member.id, size: 30)
                    Text(member.id == app.me?.id ? "You" : member.user.name)
                    Spacer()
                    BalanceLabel(amounts: member.balance, owedLabel: "gets back", oweLabel: "owes")
                }
            }
        }
        Section(group.simplifyDebts ? "Suggested payments (simplified)" : "Suggested payments") {
            if group.debts.isEmpty {
                Text("Everyone is settled up.").foregroundStyle(.secondary)
            }
            ForEach(group.debts, id: \.self) { debt in
                Button {
                    app.sheet = .settleUp(SettleDraft(groupId: group.id, from: debt.from, to: debt.to, amount: debt.amount, currency: debt.currency))
                } label: {
                    HStack {
                        Text("\(app.name(debt.from, in: group)) pays \(lowerYou(app.name(debt.to, in: group)))").foregroundStyle(.primary)
                        Spacer()
                        Text(Format.money(debt.amount, debt.currency)).monospacedDigit().fontWeight(.semibold)
                    }
                }
            }
        }
    }

    private func load() async {
        if group == nil {
            group = APIClient.shared.cached(groupPath)
            expenses = APIClient.shared.cached(expensesPath, as: ExpenseList.self)?.expenses ?? []
        }
        do {
            async let loadedGroup = APIClient.shared.get(groupPath, as: SplitGroup.self)
            async let loadedExpenses = APIClient.shared.get(expensesPath, as: ExpenseList.self)
            async let loadedReceipts = try? APIClient.shared.get("/api/receipts?groupId=\(groupId)", as: ReceiptList.self)
            group = try await loadedGroup
            expenses = try await loadedExpenses.expenses
            receipts = (await loadedReceipts)?.receipts ?? []
            error = nil
        } catch {
            if group == nil { self.error = ErrorText.message(for: error) }
        }
    }

    private func startReceipt() async {
        startingReceipt = true
        defer { startingReceipt = false }
        do {
            let receipt = try await APIClient.shared.send("POST", "/api/receipts", json: ["groupId": .string(groupId)], as: Receipt.self)
            app.sheet = .receipt(receipt.id)
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }
}

struct GroupSettingsSection: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let group: SplitGroup
    let reload: () async -> Void
    @State private var name = ""
    @State private var whiteboard = ""
    @State private var person = ""
    @State private var inviteURL: URL?
    @State private var confirmLeave = false
    @State private var sharing: Bool?
    @State private var myCredits = 0

    var body: some View {
        Section("Group") {
            TextField("Name", text: $name)
                .onSubmit { Task { await patch(["name": .string(name.trimmed)]) } }
            Toggle("Simplify debts", isOn: Binding(get: { group.simplifyDebts }, set: { on in Task { await patch(["simplifyDebts": .bool(on)]) } }))
        }
        .onAppear {
            name = group.name
            whiteboard = group.whiteboard ?? ""
        }
        .task {
            let status = try? await APIClient.shared.get("/api/ai/status?groupId=\(group.id)", as: AiStatus.self)
            sharing = status?.sharing ?? nil
            myCredits = status?.credits ?? 0
        }
        // Shown to anyone with credits, and to anyone already sharing (so they can turn it off).
        if let sharing, sharing || myCredits > 0 {
            Section {
                Toggle("Share my receipt credits", isOn: Binding(get: { sharing }, set: { on in Task { await share(on) } }))
            } footer: {
                Text("When someone here is out of credits, their receipt scans use yours. One credit per receipt. You have \(myCredits).")
            }
        }
        Section {
            TextEditor(text: $whiteboard).frame(minHeight: 90)
            Button("Save whiteboard") { Task { await patch(["whiteboard": whiteboard.trimmed.isEmpty ? .null : .string(whiteboard)]) } }
                .disabled(whiteboard == (group.whiteboard ?? ""))
        } header: {
            Text("Whiteboard")
        } footer: {
            Text("Notes for everyone in the group: wifi passwords, house rules, trip plans.")
        }
        Section("People") {
            ForEach(group.members) { member in
                HStack(spacing: 12) {
                    AvatarView(name: member.user.name, id: member.id, size: 28)
                    Text(member.id == app.me?.id ? "You" : member.user.name)
                    if member.user.isPlaceholder { Text("not signed up yet").font(.caption).foregroundStyle(.secondary) }
                }
            }
            HStack {
                TextField("Name or email", text: $person)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Add") { Task { await addPerson() } }.disabled(person.trimmed.isEmpty)
            }
            Button { Task { await makeInvite() } } label: { Label("Invite with a link", systemImage: "link") }
            if let inviteURL {
                ShareLink(item: inviteURL) { Label("Share the invite link", systemImage: "square.and.arrow.up") }
                QRCodeView(text: inviteURL.absoluteString)
                    .frame(width: 180, height: 180)
                    .frame(maxWidth: .infinity)
            }
        }
        Section {
            Button("Leave group", role: .destructive) { confirmLeave = true }
        } footer: {
            Text("You can leave when your balance in this group is zero.")
        }
        .confirmationDialog("Leave \(group.name)?", isPresented: $confirmLeave, titleVisibility: .visible) {
            Button("Leave", role: .destructive) { Task { await leave() } }
        }
    }

    private func patch(_ fields: [String: JSONValue]) async {
        do {
            try await APIClient.shared.send("PATCH", "/api/groups/\(group.id)", json: .object(fields))
            await reload()
            await app.refresh()
            app.show("Saved")
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }

    private func share(_ on: Bool) async {
        let before = sharing
        sharing = on
        do {
            try await APIClient.shared.send("PUT", "/api/ai/sponsor/\(group.id)", json: ["enabled": .bool(on)])
        } catch {
            sharing = before
            app.show(ErrorText.message(for: error))
        }
    }

    private func addPerson() async {
        guard let ref = personRef(person) else { return }
        do {
            try await APIClient.shared.send("POST", "/api/groups/\(group.id)/members", json: ["people": [ref]])
            person = ""
            await reload()
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }

    private func makeInvite() async {
        do {
            let link = try await APIClient.shared.send("POST", "/api/groups/\(group.id)/invite", as: InviteLink.self)
            inviteURL = URL(string: link.url)
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }

    private func leave() async {
        guard let me = app.me?.id else { return }
        do {
            try await APIClient.shared.send("DELETE", "/api/groups/\(group.id)/members/\(me)")
            await app.refresh()
            app.show("You left \(group.name)")
            dismiss()
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }
}
