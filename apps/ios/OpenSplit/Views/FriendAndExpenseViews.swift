import SwiftUI

struct FriendDetailView: View {
    @Environment(AppState.self) private var app
    let friendId: String
    @State private var detail: FriendDetail?
    @State private var error: String?

    private var path: String { "/api/friends/\(friendId)?limit=200" }

    var body: some View {
        List {
            SyncBanner()
            if let detail {
                Section {
                    HStack(spacing: 14) {
                        AvatarView(name: detail.friend.name, id: detail.friend.id, size: 52)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(detail.friend.name).font(.title3.bold())
                            if let email = detail.friend.email { Text(email).font(.caption).foregroundStyle(.secondary) }
                        }
                        Spacer()
                        BalanceLabel(amounts: detail.balance)
                    }
                    HStack(spacing: 10) {
                        Button { app.sheet = .settleUp(draft(detail)) } label: {
                            Label("Settle up", systemImage: "arrow.left.arrow.right").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.banana)
                        if detail.balance.contains(where: { $0.amount > 0 }) {
                            Button { Task { await remind() } } label: {
                                Label("Remind", systemImage: "bell").frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.bananaSecondary)
                        }
                    }
                    .lineLimit(1)
                    .controlSize(.small)
                }
                Section("Expenses") {
                    if detail.expenses.isEmpty { Text("No shared expenses yet.").foregroundStyle(.secondary) }
                    ForEach(detail.expenses) { expense in
                        NavigationLink(value: Route.expense(expense.id)) { ExpenseRow(expense: expense, people: [detail.friend]) }
                    }
                }
            } else if let error {
                ContentUnavailableView("Could not open this friend", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(detail?.friend.firstName ?? "Friend")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { app.sheet = .addExpense(groupId: nil, friendId: friendId) } label: { Label("Add expense", systemImage: "plus") }
            }
        }
        .refreshable { await load() }
        .task(id: app.revision) { await load() }
    }

    /// Pre-fill settle up: the person who owes pays the other.
    private func draft(_ detail: FriendDetail) -> SettleDraft {
        let me = app.me?.id
        guard let open = detail.balance.first(where: { $0.amount != 0 }) else { return SettleDraft(from: me, to: friendId) }
        return open.amount > 0
            ? SettleDraft(from: friendId, to: me, amount: open.amount, currency: open.currency)
            : SettleDraft(from: me, to: friendId, amount: -open.amount, currency: open.currency)
    }

    private func load() async {
        if detail == nil { detail = APIClient.shared.cached(path) }
        do {
            detail = try await APIClient.shared.get(path, as: FriendDetail.self)
            error = nil
        } catch {
            if detail == nil { self.error = ErrorText.message(for: error) }
        }
    }

    private func remind() async {
        do {
            try await APIClient.shared.send("POST", "/api/friends/\(friendId)/remind")
            app.show("Reminder sent")
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }
}

struct ExpenseDetailView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let expenseId: String
    @State private var expense: Expense?
    @State private var group: SplitGroup?
    @State private var comments: [Comment] = []
    @State private var newComment = ""
    @State private var error: String?
    @State private var confirmDelete = false

    var body: some View {
        List {
            if let expense {
                Section {
                    HStack(spacing: 14) {
                        Text(expense.isPayment ? "💸" : Categories.get(expense.category).emoji).font(.system(size: 40))
                        VStack(alignment: .leading, spacing: 3) {
                            Text(expense.description).font(.title3.bold())
                            Text(Format.money(abs(expense.total), expense.currency)).font(.title2.weight(.semibold)).monospacedDigit()
                            Text("\(Format.shortDay(expense.date)) · added by \(lowerYou(name(expense.createdBy)))")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    if expense.deletedAt != nil {
                        Label("This expense was deleted.", systemImage: "trash").foregroundStyle(.red)
                        Button("Restore it") { Task { await restore() } }
                    }
                    if let repeatKind = expense.repeatKind, repeatKind != "once" {
                        Label("Repeats \(repeatKind)", systemImage: "repeat").font(.footnote)
                    }
                }
                Section("Who paid and who owes") {
                    ForEach(expense.shares, id: \.userId) { share in
                        HStack(spacing: 10) {
                            AvatarView(name: name(share.userId), id: share.userId, size: 28)
                            Text(line(share, expense))
                        }
                    }
                }
                if let items = expense.items, !items.isEmpty {
                    Section("Items") {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.name)
                                    Text(item.claims.map { name($0.user) }.joined(separator: ", ")).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text(Format.money(item.amount, expense.currency)).monospacedDigit()
                            }
                        }
                    }
                }
                if let notes = expense.notes, !notes.isEmpty {
                    Section("Notes") { Text(notes) }
                }
                Section("Comments") {
                    ForEach(comments) { comment in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(comment.user?.name ?? "Someone").font(.caption.weight(.semibold))
                            Text(comment.body)
                            Text(Format.relative(comment.createdAt)).font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                    HStack(alignment: .bottom) {
                        TextField("Add a comment", text: $newComment, axis: .vertical).lineLimit(1...4)
                        Button("Send") { Task { await sendComment() } }.disabled(newComment.trimmed.isEmpty)
                    }
                }
            } else if let error {
                ContentUnavailableView("Could not open this expense", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(expense?.isPayment == true ? "Payment" : "Expense")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let expense, expense.deletedAt == nil {
                ToolbarItemGroup(placement: .primaryAction) {
                    if !expense.isPayment {
                        Button("Edit") { app.sheet = .editExpense(expense) }
                    }
                    Button(role: .destructive) { confirmDelete = true } label: { Label("Delete", systemImage: "trash") }
                }
            }
        }
        .confirmationDialog("Delete this \(expense?.isPayment == true ? "payment" : "expense")?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { await delete() } }
        } message: {
            Text("Everyone’s balance changes back. You can restore it later.")
        }
        .task(id: app.revision) { await load() }
    }

    private func name(_ id: String) -> String { app.name(id, in: group) }

    private func line(_ share: Share, _ expense: Expense) -> String {
        let who = name(share.userId)
        let paid = Format.money(abs(share.paid), expense.currency)
        let owed = Format.money(abs(share.owed), expense.currency)
        let owes = who == "You" ? "owe" : "owes"
        if expense.isPayment { return share.paid != 0 ? "\(who) paid \(paid)" : "\(who) received \(owed)" }
        if share.paid != 0 && share.owed != 0 { return "\(who) paid \(paid) and \(owes) \(owed)" }
        if share.paid != 0 { return "\(who) paid \(paid)" }
        return "\(who) \(owes) \(owed)"
    }

    private func load() async {
        do {
            let loaded = try await APIClient.shared.get("/api/expenses/\(expenseId)", as: Expense.self)
            expense = loaded
            if let groupId = loaded.groupId, group == nil {
                group = try? await APIClient.shared.get("/api/groups/\(groupId)", as: SplitGroup.self)
            }
            comments = (try? await APIClient.shared.get("/api/expenses/\(expenseId)/comments", as: CommentList.self))?.comments ?? []
            error = nil
        } catch {
            if expense == nil { self.error = ErrorText.message(for: error) }
        }
    }

    private func sendComment() async {
        let body = newComment.trimmed
        do {
            try await APIClient.shared.send("POST", "/api/expenses/\(expenseId)/comments", json: ["body": .string(body)])
            newComment = ""
            await load()
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }

    private func delete() async {
        do {
            try await APIClient.shared.send("DELETE", "/api/expenses/\(expenseId)")
            app.show("Deleted")
            await app.refresh()
            dismiss()
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }

    private func restore() async {
        do {
            try await APIClient.shared.send("POST", "/api/expenses/\(expenseId)/restore")
            app.show("Restored")
            await app.refresh()
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }
}
