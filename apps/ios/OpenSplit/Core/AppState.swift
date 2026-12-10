import Foundation
import MoneyCore
import Network
import Observation
import WidgetKit

/// Everything the main screens show, loaded from the API and cached on disk,
/// so the app opens with the last data even without a connection.
@MainActor
@Observable
final class AppState {
    enum Phase { case loading, signedOut, signedIn }

    var phase: Phase = .loading
    var me: Me?
    var balances: Balances?
    var groups: [GroupSummary] = []
    var friends: [Friend] = []
    var activity: ActivityFeed?
    var online = true
    /// A short message at the bottom of the screen.
    var toast: String?
    /// Bumped after every change, so open detail screens reload.
    var revision = 0
    /// A link the app was opened with (invite or receipt), handled by the root view.
    var pendingLink: URL?
    /// The selected tab: home, groups, friends, activity or account.
    var selectedTab = "home"
    /// What each list tab has open: the first route is the item chosen in the
    /// list, the rest were pushed from it (an expense). One path serves both
    /// layouts, so folding an iPhone Duo or resizing an iPad window keeps the
    /// open group, friend or activity item, whichever layout it switches to.
    var groupsPath: [Route] = []
    var friendsPath: [Route] = []
    var activityPath: [Route] = []

    /// Show a group or friend in its own tab (used from Home on wide screens,
    /// after creating or joining a group, and by links).
    func open(_ route: Route) {
        switch route {
        case .group:
            selectedTab = "groups"
            groupsPath = [route]
        case .friend:
            selectedTab = "friends"
            friendsPath = [route]
        case .expense:
            selectedTab = "activity"
            activityPath = [route]
        }
    }
    /// The sheet on top of the app (add expense, settle up, a receipt...).
    var sheet: AppSheet?

    let api = APIClient.shared
    let outbox = Outbox.shared
    let credits = CreditStore()
    private var live: LiveUpdates?
    private let monitor = NWPathMonitor()
    private var flushTimer: Timer?

    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            Task { @MainActor in
                guard let self else { return }
                let wasOnline = self.online
                self.online = path.status == .satisfied
                if self.online && !wasOnline && self.phase == .signedIn { await self.refresh() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "io.opensplit.network"))
    }

    // MARK: start, sign in, sign out

    func start() async {
        guard api.token != nil else {
            phase = .signedOut
            return
        }
        me = api.cached("/api/me")
        loadCached()
        if me != nil { phase = .signedIn }
        do {
            me = try await api.get("/api/me")
            phase = .signedIn
            afterSignIn()
            await refresh()
        } catch let error as APIError where error.isUnauthorized {
            signOutLocally()
        } catch {
            // Offline: keep the cached screens (or the sign-in screen if there are none).
            if me == nil { phase = .signedOut }
        }
    }

    func signedIn(_ response: SessionResponse) async {
        Keychain.save(response.token, for: "session")
        api.clearCache()
        me = response.user
        phase = .signedIn
        afterSignIn()
        await refresh()
    }

    private func afterSignIn() {
        live?.stop()
        live = LiveUpdates { [weak self] in
            Task { @MainActor in
                await self?.refresh()
                await self?.credits.load()
            }
        }
        live?.start()
        credits.start()
        PushRegistration.requestAndRegister()
        flushTimer?.invalidate()
        flushTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, !self.outbox.items.isEmpty else { return }
                await self.flushOutbox()
            }
        }
    }

    func signOut() async {
        await PushRegistration.unregister()
        try? await api.send("POST", "/api/auth/logout")
        signOutLocally()
    }

    /// Delete the account on the server (balances must be settled), then sign out here.
    func deleteAccount() async throws {
        try await api.send("DELETE", "/api/me", json: ["confirm": true])
        signOutLocally()
    }

    func signOutLocally() {
        live?.stop()
        live = nil
        credits.stop()
        flushTimer?.invalidate()
        Keychain.delete("session")
        api.clearCache()
        outbox.clear()
        WidgetSnapshot.clear()
        WidgetCenter.shared.reloadAllTimelines()
        me = nil
        balances = nil
        groups = []
        friends = []
        activity = nil
        groupsPath = []
        friendsPath = []
        activityPath = []
        selectedTab = "home"
        phase = .signedOut
    }

    // MARK: data

    private func loadCached() {
        balances = api.cached("/api/balances")
        groups = api.cached("/api/groups", as: GroupList.self)?.groups ?? []
        friends = api.cached("/api/friends", as: FriendList.self)?.friends ?? []
        activity = api.cached("/api/activity?limit=50")
    }

    /// Reload the main lists. Safe to call often.
    func refresh() async {
        guard phase == .signedIn else { return }
        await flushOutbox()
        async let balances = try? api.get("/api/balances", as: Balances.self)
        async let groups = try? api.get("/api/groups", as: GroupList.self)
        async let friends = try? api.get("/api/friends", as: FriendList.self)
        async let activity = try? api.get("/api/activity?limit=50", as: ActivityFeed.self)
        let results = await (balances, groups, friends, activity)
        if let value = results.0 { self.balances = value }
        if let value = results.1 { self.groups = value.groups }
        if let value = results.2 { self.friends = value.friends }
        if let value = results.3 { self.activity = value }
        revision += 1
        writeWidgetSnapshot()
    }

    func flushOutbox() async {
        let result = await outbox.flush()
        for rejected in result.rejected {
            show("“\(rejected.label)” could not be saved: \(ErrorText.message(code: rejected.code))")
        }
        if result.sent > 0 { revision += 1 }
    }

    func show(_ message: String) {
        toast = message
        Task {
            try? await Task.sleep(for: .seconds(3))
            if toast == message { toast = nil }
        }
    }

    private func writeWidgetSnapshot() {
        guard let totals = balances?.totals else { return }
        WidgetSnapshot(
            lines: totals.map { .init(currency: $0.currency, exponent: (try? currencyExponentOrTwo($0.currency)) ?? 2, owe: $0.owe, owed: $0.owed) },
            updatedAt: Date()
        ).save()
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: names

    /// A display name for a user id: "You", a friend's name, or a group member's name.
    func name(_ id: String, in group: SplitGroup? = nil, people: [User] = []) -> String {
        if id == me?.id { return "You" }
        if let user = people.first(where: { $0.id == id }) { return user.name }
        if let member = group.flatMap({ ($0.members + $0.formerMembers).first { $0.id == id } }) { return member.user.name }
        if let friend = friends.first(where: { $0.id == id }) { return friend.user.name }
        if let user = balances?.friends.first(where: { $0.user.id == id })?.user { return user.name }
        return "Someone"
    }
}

private func currencyExponentOrTwo(_ code: String) throws -> Int { try currencyExponent(code) }
