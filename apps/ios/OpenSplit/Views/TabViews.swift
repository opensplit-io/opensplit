import MoneyCore
import StoreKit
import SwiftUI

// MARK: Home

struct HomeView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        List {
            SyncBanner()
            if let balances = app.balances {
                Section { TotalsView(balances: balances) }
            }
            Section("Groups") {
                if app.groups.isEmpty {
                    Button("Start a group") { app.sheet = .newGroup }
                }
                ForEach(app.groups) { group in
                    NavigationLink(value: Route.group(group.id)) { GroupRow(group: group) }
                }
            }
            Section("Friends") {
                let open = app.friends.filter { $0.balance.contains { $0.amount != 0 } }
                if open.isEmpty {
                    Text("You are settled up with all your friends.").foregroundStyle(.secondary)
                }
                ForEach(open) { friend in
                    NavigationLink(value: Route.friend(friend.id)) { FriendRow(friend: friend) }
                }
            }
        }
        .navigationTitle("Home")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { app.sheet = .addExpense(groupId: nil, friendId: nil) } label: { Label("Add expense", systemImage: "plus") }
            }
        }
        .refreshable { await app.refresh() }
        .withRoutes()
    }
}

struct TotalsView: View {
    let balances: Balances

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if balances.totals.isEmpty {
                Label("You are all settled up.", systemImage: "checkmark.circle.fill")
                    .font(.headline)
                    .foregroundStyle(Brand.owed)
            }
            ForEach(balances.totals, id: \.currency) { total in
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("You owe").font(.caption).foregroundStyle(.secondary)
                        Text(Format.money(total.owe, total.currency))
                            .font(.title3.weight(.semibold)).monospacedDigit()
                            .foregroundStyle(total.owe > 0 ? Brand.owe : .secondary)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text("You are owed").font(.caption).foregroundStyle(.secondary)
                        Text(Format.money(total.owed, total.currency))
                            .font(.title3.weight(.semibold)).monospacedDigit()
                            .foregroundStyle(total.owed > 0 ? Brand.owed : .secondary)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            if let converted = balances.converted {
                Divider()
                Text(converted.net >= 0
                    ? "All currencies together: you are owed about \(Format.money(converted.net, converted.currency))."
                    : "All currencies together: you owe about \(Format.money(-converted.net, converted.currency)).")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

struct GroupRow: View {
    let group: GroupSummary

    var body: some View {
        HStack(spacing: 12) {
            GroupIcon(type: group.type)
            Text(group.name).lineLimit(1)
            Spacer()
            BalanceLabel(amounts: group.balance, owedLabel: "you are owed", oweLabel: "you owe")
        }
    }
}

struct FriendRow: View {
    let friend: Friend

    var body: some View {
        HStack(spacing: 12) {
            AvatarView(name: friend.user.name, id: friend.id)
            VStack(alignment: .leading, spacing: 2) {
                Text(friend.user.name).lineLimit(1)
                if friend.user.isPlaceholder {
                    Text("not signed up yet").font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            BalanceLabel(amounts: friend.balance)
        }
    }
}

// MARK: Groups

struct GroupsView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        List {
            SyncBanner()
            ForEach(app.groups) { group in
                NavigationLink(value: Route.group(group.id)) { GroupRow(group: group) }
            }
        }
        .overlay {
            if app.groups.isEmpty {
                ContentUnavailableView {
                    Label("No groups yet", systemImage: "person.3")
                } description: {
                    Text("Make a group for your home, a trip, or anything you share.")
                } actions: {
                    Button("New group") { app.sheet = .newGroup }.buttonStyle(.borderedProminent)
                }
            }
        }
        .navigationTitle("Groups")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { app.sheet = .newGroup } label: { Label("New group", systemImage: "plus") }
            }
        }
        .refreshable { await app.refresh() }
        .withRoutes()
    }
}

// MARK: Friends

struct FriendsView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        List {
            SyncBanner()
            ForEach(app.friends) { friend in
                NavigationLink(value: Route.friend(friend.id)) { FriendRow(friend: friend) }
            }
        }
        .overlay {
            if app.friends.isEmpty {
                ContentUnavailableView {
                    Label("No friends yet", systemImage: "person.2")
                } description: {
                    Text("Add people you share costs with. They do not need an account.")
                } actions: {
                    Button("Add friends") { app.sheet = .addFriend }.buttonStyle(.borderedProminent)
                }
            }
        }
        .navigationTitle("Friends")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { app.sheet = .addFriend } label: { Label("Add friends", systemImage: "person.badge.plus") }
            }
        }
        .refreshable { await app.refresh() }
        .withRoutes()
    }
}

// MARK: Activity

struct ActivityView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        let me = app.me?.id ?? ""
        let groupNames = Dictionary(app.groups.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        List {
            SyncBanner()
            ForEach(app.activity?.items ?? []) { item in
                let line = ActivityText.line(item, me: me, names: { id in
                    let name = app.name(id)
                    return name == "Someone" ? nil : name
                }, groups: groupNames)
                if let route = route(for: item) {
                    NavigationLink(value: route) { ActivityRow(item: item, line: line) }
                } else {
                    ActivityRow(item: item, line: line)
                }
            }
        }
        .overlay {
            if app.activity?.items.isEmpty ?? true {
                ContentUnavailableView("No activity yet", systemImage: "bell", description: Text("Expenses, payments and comments show here."))
            }
        }
        .navigationTitle("Activity")
        .refreshable { await app.refresh() }
        .withRoutes()
        .task {
            // Mark the feed read a moment after it is seen.
            guard (app.activity?.unread ?? 0) > 0 else { return }
            try? await Task.sleep(for: .seconds(1.5))
            try? await APIClient.shared.send("POST", "/api/activity/read")
            await app.refresh()
        }
    }

    private func route(for item: ActivityItem) -> Route? {
        guard let subject = item.subjectId else { return nil }
        if item.kind.hasPrefix("expense_") || item.kind.hasPrefix("payment_") || item.kind == "comment_added" {
            return item.kind.hasSuffix("_deleted") ? nil : .expense(subject)
        }
        if item.kind.hasPrefix("group_") || item.kind.hasPrefix("member_") {
            return item.kind == "group_deleted" ? nil : item.groupId.map { .group($0) }
        }
        return nil
    }
}

struct ActivityRow: View {
    let item: ActivityItem
    let line: ActivityLine

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            AvatarView(name: item.actor?.name ?? "?", id: item.actor?.id ?? "", size: 32)
            VStack(alignment: .leading, spacing: 3) {
                Text(line.text).font(.subheadline)
                if let detail = line.detail {
                    Text(detail)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(line.tone == .owed ? Brand.owed : line.tone == .owe ? Brand.owe : .secondary)
                }
                Text(Format.relative(item.createdAt)).font(.caption).foregroundStyle(.secondary)
            }
            if !item.read {
                Spacer(minLength: 0)
                Circle().fill(Brand.primary).frame(width: 8, height: 8).accessibilityLabel("New")
            }
        }
        .padding(.vertical, 2)
    }
}

// MARK: Account

/// Pro: $5 a month for AI receipt reading, bought with StoreKit 2. Everything else is free.
struct ProSection: View {
    @Environment(AppState.self) private var app
    let ai: AiStatus?

    var body: some View {
        let store = app.pro
        Section {
            if store.isPro {
                Label {
                    if store.billing?.current?.status == "grace" {
                        Text("You have Pro, but the last payment did not go through. Update your payment method in the App Store to keep it.")
                    } else {
                        Text("You have Pro.")
                    }
                } icon: {
                    Image(systemName: "sparkles").foregroundStyle(Brand.primary)
                }
                if let ai {
                    Text("\(ai.used) of \(ai.quota) receipt scans used this month.").foregroundStyle(.secondary)
                }
                if let expires = store.billing?.current?.expiresAt {
                    Text("Paid until \(Date(timeIntervalSince1970: Double(expires) / 1000).formatted(date: .abbreviated, time: .omitted)).")
                        .foregroundStyle(.secondary)
                }
                if store.billing?.current?.source == "app_store" {
                    Button("Manage subscription") {
                        Task {
                            if let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene {
                                try? await AppStore.showManageSubscriptions(in: scene)
                            }
                        }
                    }
                }
            } else {
                if ai?.availability.available == true {
                    Text(ai?.availability.via == "own" ? "Receipt reading uses your own AI key." : "Receipt reading is on for you in some groups, from a Pro member.")
                        .foregroundStyle(.secondary)
                }
                Button {
                    Task { await store.buy() }
                } label: {
                    HStack {
                        Label("Get Pro", systemImage: "sparkles")
                        Spacer()
                        Text(store.product.map { "\($0.displayPrice) a month" } ?? "$5 a month").foregroundStyle(.secondary)
                    }
                }
                .disabled(store.busy)
                Button("Restore purchases") { Task { await store.restore() } }
                    .disabled(store.busy)
            }
            if store.busy { ProgressView() }
            if let message = store.message {
                Text(message).font(.footnote).foregroundStyle(.secondary)
            }
        } header: {
            Text("\(Brand.name) Pro")
        } footer: {
            Text("Everything is free. Pro adds AI receipt reading, and one Pro member turns it on for their groups. It renews monthly until you cancel in the App Store. It pays for the servers and the stores, nothing more.")
        }
    }
}

struct AccountView: View {
    @Environment(AppState.self) private var app
    @State private var name = ""
    @State private var currency = "USD"
    @State private var handles = PaymentHandles()
    @State private var ai: AiStatus?
    @State private var saving = false
    @State private var confirmSignOut = false
    @State private var confirmDelete = false

    private let codes = MoneyCore.currencies.map(\.code)

    var body: some View {
        Form {
            Section("Profile") {
                TextField("Name", text: $name).textContentType(.name)
                Picker("Default currency", selection: $currency) {
                    ForEach(codes, id: \.self) { Text($0).tag($0) }
                }
                if let email = app.me?.email {
                    LabeledContent("Email", value: email)
                }
            }
            Section {
                handleField("Venmo", \.venmo)
                handleField("PayPal", \.paypal)
                handleField("Cash App", \.cashapp)
                handleField("Revolut", \.revolut)
                handleField("UPI", \.upi)
                handleField("Monzo", \.monzo)
            } header: {
                Text("Get paid faster")
            } footer: {
                Text("Friends who settle up with you see buttons for these apps. \(Brand.name) never moves money itself.")
            }
            Section {
                Button("Save") { Task { await save() } }.disabled(saving || name.trimmed.isEmpty)
            }
            ProSection(ai: ai)
            Section {
                Link("Open \(Brand.domain)", destination: URL(string: Brand.webURL)!)
                Link("Terms", destination: URL(string: "\(Brand.webURL)/terms")!)
                Link("Privacy", destination: URL(string: "\(Brand.webURL)/privacy")!)
                Link("Source code (MIT)", destination: URL(string: Brand.repository)!)
                Link("Contact support", destination: URL(string: "mailto:\(Brand.supportEmail)")!)
            }
            Section {
                Button("Sign out", role: .destructive) { confirmSignOut = true }
                Button("Delete my account", role: .destructive) { confirmDelete = true }
            } footer: {
                Text("\(Brand.name) \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")")
            }
        }
        .navigationTitle("Account")
        .onAppear(perform: fill)
        .task {
            ai = try? await APIClient.shared.get("/api/ai/status")
            await app.pro.load()
        }
        .confirmationDialog("Sign out of \(Brand.name)?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { await app.signOut() } }
        } message: {
            if !app.outbox.items.isEmpty {
                Text("\(app.outbox.items.count) expenses are not synced yet and will be lost.")
            }
        }
        .alert("Delete your account?", isPresented: $confirmDelete) {
            Button("Delete", role: .destructive) { Task { await deleteAccount() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(deleteMessage)
        }
    }

    private var deleteMessage: String {
        var text = "This cannot be undone. Settle up first. Your name, email, sign-in methods and settings are removed; shared expenses stay in your friends’ history as “Deleted user”."
        if app.pro.billing?.current?.source == "app_store" {
            text += "\n\nYour Pro subscription is billed by Apple. Cancel it in Settings › your name › Subscriptions first, or Apple keeps charging you."
        }
        return text
    }

    private func deleteAccount() async {
        do {
            try await app.deleteAccount()
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }

    private func handleField(_ label: String, _ path: WritableKeyPath<PaymentHandles, String?>) -> some View {
        TextField(label, text: Binding(get: { handles[keyPath: path] ?? "" }, set: { handles[keyPath: path] = $0.isEmpty ? nil : $0 }))
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
    }

    private func fill() {
        guard let me = app.me else { return }
        name = me.name
        currency = me.defaultCurrency
        handles = me.paymentHandles
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            let body: JSONValue = [
                "name": .string(name.trimmed),
                "defaultCurrency": .string(currency),
                "paymentHandles": try JSONValue(encoding: handles),
            ]
            app.me = try await APIClient.shared.send("PATCH", "/api/me", json: body, as: Me.self)
            fill()
            app.show("Saved")
            await app.refresh()
        } catch {
            app.show(ErrorText.message(for: error))
        }
    }
}
