import MoneyCore
import SwiftUI

struct NewGroupView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var type = "other"
    @State private var people = ["", ""]
    @State private var currency = ""
    @State private var saving = false
    @State private var error: String?

    private let codes = MoneyCore.currencies.map(\.code)

    var body: some View {
        Form {
            Section {
                TextField("Group name", text: $name)
                Picker("Type", selection: $type) {
                    Text("Home").tag("home")
                    Text("Trip").tag("trip")
                    Text("Couple").tag("couple")
                    Text("Other").tag("other")
                }
                .pickerStyle(.segmented)
            }
            Section {
                ForEach(people.indices, id: \.self) { index in
                    TextField("Name or email", text: $people[index])
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
                Button { people.append("") } label: { Label("Add a person", systemImage: "plus") }
            } header: {
                Text("People")
            } footer: {
                Text("With an email, people get an invite and can sign up to see the group. Without one, you can still track their part.")
            }
            Section {
                Picker("Default currency", selection: $currency) {
                    Text("Your default").tag("")
                    ForEach(codes, id: \.self) { Text($0).tag($0) }
                }
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("New group")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Create") { Task { await create() } }.disabled(saving || name.trimmed.isEmpty)
            }
        }
    }

    private func create() async {
        saving = true
        error = nil
        defer { saving = false }
        var body: [String: JSONValue] = [
            "name": .string(name.trimmed),
            "type": .string(type),
            "members": .array(people.compactMap(personRef)),
        ]
        if !currency.isEmpty { body["defaultCurrency"] = .string(currency) }
        do {
            let group = try await APIClient.shared.send("POST", "/api/groups", json: .object(body), as: SplitGroup.self)
            app.show("Created “\(group.name)”")
            app.selectedTab = "groups"
            dismiss()
            await app.refresh()
        } catch {
            self.error = ErrorText.message(for: error)
        }
    }
}

struct AddFriendView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var people = [""]
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                ForEach(people.indices, id: \.self) { index in
                    TextField("Name or email", text: $people[index])
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.emailAddress)
                }
                Button { people.append("") } label: { Label("Add another", systemImage: "plus") }
            } footer: {
                Text("People with an email get an invite. Everyone can be part of expenses right away.")
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Add friends")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Add") { Task { await add() } }.disabled(saving || people.allSatisfy { $0.trimmed.isEmpty })
            }
        }
    }

    private func add() async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            try await APIClient.shared.send("POST", "/api/friends", json: ["people": .array(people.compactMap(personRef))])
            app.show("Friends added")
            app.selectedTab = "friends"
            dismiss()
            await app.refresh()
        } catch {
            self.error = ErrorText.message(for: error)
        }
    }
}

/// Opened from an invite link: https://opensplit.io/invite/<token>.
struct JoinGroupView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let token: String
    @State private var info: InviteInfo?
    @State private var error: String?
    @State private var joining = false

    var body: some View {
        VStack(spacing: 20) {
            if let info {
                Image(systemName: "person.3.fill").font(.system(size: 48)).foregroundStyle(Brand.primary)
                Text("Join “\(info.group.name)”").font(.title2.bold()).multilineTextAlignment(.center)
                Text("\(info.inviter.name) invited you. \(info.group.memberCount) people are in this group.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
                Button { Task { await join() } } label: {
                    Text("Join the group").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .disabled(joining)
            } else if let error {
                ContentUnavailableView("Invite not valid", systemImage: "link.badge.plus", description: Text(error))
            } else {
                ProgressView()
            }
        }
        .padding(24)
        .navigationTitle("Invite")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
        }
        .task {
            do {
                info = try await APIClient.shared.get("/api/invites/\(token)", as: InviteInfo.self)
            } catch {
                self.error = ErrorText.message(for: error)
            }
        }
    }

    private func join() async {
        joining = true
        defer { joining = false }
        do {
            let group = try await APIClient.shared.send("POST", "/api/invites/\(token)/accept", as: SplitGroup.self)
            app.show("You joined “\(group.name)”")
            app.selectedTab = "groups"
            dismiss()
            await app.refresh()
        } catch {
            self.error = ErrorText.message(for: error)
            info = nil
        }
    }
}
