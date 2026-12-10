import SwiftUI

@main
struct OpenSplitApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var app = AppState()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .tint(Theme.banana)
                // Banana yellow on black, like the icon. Yellow text on white is hard to read.
                .preferredColorScheme(.dark)
        }
    }
}

/// What is on top of the app: a form or a flow that is not part of a tab.
enum AppSheet: Identifiable {
    case addExpense(groupId: String?, friendId: String?)
    case editExpense(Expense)
    case settleUp(SettleDraft)
    case receipt(String)
    case invite(String)
    case newGroup
    case addFriend

    var isReceipt: Bool {
        if case .receipt = self { true } else { false }
    }

    var id: String {
        switch self {
        case .addExpense(let group, let friend): "add-\(group ?? "")-\(friend ?? "")"
        case .editExpense(let expense): "edit-\(expense.id)"
        case .settleUp(let draft): "settle-\(draft.id)"
        case .receipt(let id): "receipt-\(id)"
        case .invite(let token): "invite-\(token)"
        case .newGroup: "new-group"
        case .addFriend: "add-friend"
        }
    }
}

struct SettleDraft: Hashable {
    var id = UUID().uuidString
    var groupId: String?
    var from: String?
    var to: String?
    var amount: Int64?
    var currency: String?
}

/// Places a tab can open.
enum Route: Hashable {
    case group(String)
    case friend(String)
    case expense(String)
}

extension View {
    func withRoutes() -> some View {
        navigationDestination(for: Route.self) { RouteView(route: $0) }
    }
}

extension AppState {
    /// Links: https://opensplit.io/invite/<token>, /receipts/<id>, and the same with opensplit://.
    func handle(_ url: URL) {
        guard phase == .signedIn else {
            pendingLink = url
            return
        }
        var parts = url.pathComponents.filter { $0 != "/" }
        if url.scheme == Brand.urlScheme, let host = url.host { parts.insert(host, at: 0) }
        guard parts.count >= 2 else { return }
        switch parts[0] {
        case "invite": sheet = .invite(parts[1])
        case "receipts": sheet = .receipt(parts[1])
        default: break
        }
    }
}

struct RootView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        @Bindable var app = app
        SwiftUI.Group {
            switch app.phase {
            case .loading:
                ProgressView().controlSize(.large)
            case .signedOut:
                SignInView()
            case .signedIn:
                MainTabs()
            }
        }
        .sheet(item: $app.sheet) { sheet in
            // On iPad: forms as a centred form sheet, a receipt (photo, items,
            // who had what) as a larger page. Phones are unchanged.
            if sheet.isReceipt {
                NavigationStack { SheetContent(sheet: sheet) }
                    .environment(app)
                    .presentationSizing(.page)
            } else {
                NavigationStack { SheetContent(sheet: sheet) }
                    .environment(app)
                    .presentationSizing(.form)
            }
        }
        .overlay(alignment: .bottom) { ToastView() }
        .task { await app.start() }
        .onOpenURL { url in app.handle(url) }
        .onChange(of: app.phase) { _, phase in
            if phase == .signedIn, let link = app.pendingLink {
                app.pendingLink = nil
                app.handle(link)
            }
        }
    }
}

struct SheetContent: View {
    let sheet: AppSheet

    var body: some View {
        switch sheet {
        case .addExpense(let group, let friend): ExpenseFormView(groupId: group, friendId: friend)
        case .editExpense(let expense): ExpenseFormView(groupId: expense.groupId, friendId: nil, existing: expense)
        case .settleUp(let draft): SettleUpView(draft: draft)
        case .receipt(let id): ReceiptView(receiptId: id)
        case .invite(let token): JoinGroupView(token: token)
        case .newGroup: NewGroupView()
        case .addFriend: AddFriendView()
        }
    }
}

struct MainTabs: View {
    @Environment(AppState.self) private var app

    var body: some View {
        @Bindable var app = app
        TabView(selection: $app.selectedTab) {
            Tab("Home", systemImage: "house", value: "home") {
                NavigationStack { HomeView() }
            }
            // On wide screens (iPad, the unfolded iPhone Duo) these three show
            // their list beside the open item. See ListDetail.
            Tab("Groups", systemImage: "person.3", value: "groups") {
                ListDetail(path: $app.groupsPath, placeholder: "Choose a group", placeholderIcon: "person.3") { GroupsView() }
            }
            Tab("Friends", systemImage: "person.2", value: "friends") {
                ListDetail(path: $app.friendsPath, placeholder: "Choose a friend", placeholderIcon: "person.2") { FriendsView() }
            }
            Tab("Activity", systemImage: "bell", value: "activity") {
                ListDetail(path: $app.activityPath, placeholder: "Choose an update", placeholderIcon: "bell") { ActivityView() }
            }
            .badge(app.activity?.unread ?? 0)
            Tab("Account", systemImage: "person.crop.circle", value: "account") {
                NavigationStack { AccountView() }
            }
        }
    }
}
