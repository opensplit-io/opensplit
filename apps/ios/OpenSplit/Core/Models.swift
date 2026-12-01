import Foundation

/// API response shapes (see apps/web/src/lib/types.ts). Amounts are integer
/// minor units; timestamps are milliseconds since 1970.

struct Amount: Codable, Hashable {
    var currency: String
    var amount: Int64
}

struct PaymentHandles: Codable, Hashable {
    var venmo: String?
    var paypal: String?
    var cashapp: String?
    var revolut: String?
    var upi: String?
    var monzo: String?
}

private extension KeyedDecodingContainer {
    func value<T: Decodable>(_ key: Key, default fallback: T) -> T {
        ((try? decodeIfPresent(T.self, forKey: key)) ?? nil) ?? fallback
    }
}

struct User: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var email: String?
    var avatarKey: String?
    var isPlaceholder: Bool
    var paymentHandles: PaymentHandles

    init(id: String, name: String, email: String? = nil, isPlaceholder: Bool = false, paymentHandles: PaymentHandles = PaymentHandles()) {
        self.id = id
        self.name = name
        self.email = email
        self.avatarKey = nil
        self.isPlaceholder = isPlaceholder
        self.paymentHandles = paymentHandles
    }

    private enum CodingKeys: String, CodingKey { case id, name, email, avatarKey, isPlaceholder, paymentHandles }

    // Lenient: a balance can name someone the server could not load ({ id } only).
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = c.value(.name, default: "Someone")
        email = c.value(.email, default: nil)
        avatarKey = c.value(.avatarKey, default: nil)
        isPlaceholder = c.value(.isPlaceholder, default: false)
        paymentHandles = c.value(.paymentHandles, default: PaymentHandles())
    }

    var firstName: String { name.split(separator: " ").first.map(String.init) ?? name }
}

struct Me: Codable, Hashable {
    var id: String
    var name: String
    var email: String?
    var defaultCurrency: String
    var paymentHandles: PaymentHandles

    private enum CodingKeys: String, CodingKey { case id, name, email, defaultCurrency, paymentHandles }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = c.value(.name, default: "")
        email = c.value(.email, default: nil)
        defaultCurrency = c.value(.defaultCurrency, default: "USD")
        paymentHandles = c.value(.paymentHandles, default: PaymentHandles())
    }

    var asUser: User { User(id: id, name: name, email: email, paymentHandles: paymentHandles) }
}

struct SessionResponse: Decodable {
    let user: Me
    let token: String
}

struct Providers: Decodable {
    let passkey: Bool
    let google: Bool
    let apple: Bool
    let demo: Bool
}

struct Debt: Codable, Hashable {
    let from: String
    let to: String
    let currency: String
    let amount: Int64
}

struct GroupSummary: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let type: String
    let defaultCurrency: String?
    let balance: [Amount]
}

/// A group member: a user plus their balance in the group.
struct Member: Decodable, Identifiable, Hashable {
    let user: User
    let balance: [Amount]
    var id: String { user.id }

    private enum CodingKeys: String, CodingKey { case balance }

    init(from decoder: Decoder) throws {
        user = try User(from: decoder)
        balance = try decoder.container(keyedBy: CodingKeys.self).value(.balance, default: [])
    }
}

struct SplitGroup: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let type: String
    let simplifyDebts: Bool
    let whiteboard: String?
    let defaultCurrency: String?
    let version: Int
    let members: [Member]
    let formerMembers: [Member]
    let debts: [Debt]
}

struct Share: Codable, Hashable {
    let userId: String
    let paid: Int64
    let owed: Int64
    let net: Int64
}

struct Expense: Decodable, Identifiable, Hashable {
    let id: String
    let groupId: String?
    let description: String
    let currency: String
    let total: Int64
    let date: String
    let category: String
    let notes: String?
    let isPayment: Bool
    let splitKind: String
    let input: JSONValue?
    let repeatKind: String?
    let receiptKey: String?
    let createdBy: String
    let version: Int
    let createdAt: Int64
    let deletedAt: Int64?
    let shares: [Share]
    /// Itemized expenses only.
    let items: [ExpenseItem]?

    private enum CodingKeys: String, CodingKey {
        case id, groupId, description, currency, total, date, category, notes, isPayment, splitKind, input
        case repeatKind = "repeat"
        case receiptKey, createdBy, version, createdAt, deletedAt, shares, items
    }

    func share(of userId: String) -> Share? { shares.first { $0.userId == userId } }
    var payers: [Share] { shares.filter { $0.paid > 0 } }
}

struct ExpenseItem: Decodable, Hashable {
    struct Claim: Decodable, Hashable {
        let user: String
        let weight: String?
    }

    let name: String
    let amount: Int64
    let claims: [Claim]
}

struct ExpenseList: Decodable { let expenses: [Expense] }

struct ReceiptList: Decodable { let receipts: [Receipt] }

struct Friend: Decodable, Identifiable, Hashable {
    let user: User
    let isFriend: Bool
    let balance: [Amount]
    var id: String { user.id }

    private enum CodingKeys: String, CodingKey { case isFriend, balance }

    init(from decoder: Decoder) throws {
        user = try User(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        isFriend = c.value(.isFriend, default: true)
        balance = c.value(.balance, default: [])
    }
}

struct FriendList: Decodable { let friends: [Friend] }

struct FriendDetail: Decodable {
    let friend: User
    let balance: [Amount]
    let expenses: [Expense]
}

struct Balances: Decodable {
    struct Total: Decodable, Hashable {
        let currency: String
        let owe: Int64
        let owed: Int64
        let net: Int64
    }

    struct Converted: Decodable, Hashable {
        let currency: String
        let owe: Int64
        let owed: Int64
        let net: Int64
        let rateDate: String
    }

    struct FriendBalance: Decodable, Hashable {
        let user: User
        let balance: [Amount]
    }

    struct GroupBalance: Decodable, Hashable {
        let groupId: String
        let balance: [Amount]
    }

    let totals: [Total]
    let converted: Converted?
    let friends: [FriendBalance]
    let groups: [GroupBalance]
}

struct GroupList: Decodable { let groups: [GroupSummary] }

struct ActivityItem: Decodable, Identifiable, Hashable {
    let id: String
    let kind: String
    let groupId: String?
    let subjectId: String?
    let actor: User?
    let data: JSONValue?
    let createdAt: Int64
    let read: Bool
}

struct ActivityFeed: Decodable {
    let unread: Int
    let items: [ActivityItem]
}

struct Comment: Decodable, Identifiable, Hashable {
    let id: String
    let body: String
    let createdAt: Int64
    let user: User?
}

struct CommentList: Decodable { let comments: [Comment] }

struct InviteInfo: Decodable {
    struct GroupInfo: Decodable {
        let id: String
        let name: String
        let memberCount: Int
    }

    struct Inviter: Decodable { let name: String }
    let group: GroupInfo
    let inviter: Inviter
}

struct InviteLink: Decodable { let url: String }

struct Receipt: Decodable, Identifiable, Hashable {
    struct Claim: Decodable, Hashable {
        let userId: String
        let weight: String
    }

    struct Item: Decodable, Identifiable, Hashable {
        let id: String
        let name: String
        let amount: Int64
        let quantity: Int
        let claims: [Claim]
    }

    struct Extra: Decodable, Hashable {
        let kind: String
        let amount: String?
        let percent: String?
    }

    struct PersonShare: Decodable, Hashable {
        let userId: String
        let items: Int64
        let total: Int64
    }

    let id: String
    let groupId: String?
    let expenseId: String?
    let status: String
    let hasImage: Bool
    let currency: String
    let merchant: String?
    let receiptDate: String?
    let printedTotal: Int64?
    let version: Int
    let people: [User]
    let items: [Item]
    let extras: [Extra]
    let subtotal: Int64
    let grandTotal: Int64
    let unclaimed: Int64
    let exact: Bool
    let shares: [PersonShare]
}

struct AiStatus: Decodable {
    struct Availability: Decodable {
        let available: Bool
        let reason: String?
        let via: String?
    }

    /// Receipts left: one credit reads one receipt (reading it again is free).
    let credits: Int
    let availability: Availability
    /// In a group: whether I let the other members use my credits here (off unless turned on).
    let sharing: Bool?
}

/// The one thing OpenSplit sells: a one-time pack of receipt credits.
struct CreditPack: Decodable {
    let credits: Int
    let price: String
}

/// GET /api/billing: the credit balance, top-ups, and the id StoreKit purchases are tied to.
struct BillingStatus: Decodable {
    struct Entry: Decodable, Hashable {
        let delta: Int
        let reason: String
        let source: String?
        let createdAt: Int64
    }

    let credits: Int
    let pack: CreditPack
    let history: [Entry]
    let appAccountToken: String
}

struct SavedExpense: Decodable { let expenseId: String }
