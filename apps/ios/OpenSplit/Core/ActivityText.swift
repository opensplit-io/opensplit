import Foundation

/// One line of the activity feed, in the same words as the web app
/// (apps/web/src/lib/activity-text.ts).
struct ActivityLine: Equatable {
    enum Tone { case owed, owe, neutral }
    let text: String
    let detail: String?
    let tone: Tone
}

enum ActivityText {
    static func line(_ item: ActivityItem, me: String, names: (String) -> String?, groups: [String: String]) -> ActivityLine {
        let actor = item.actor?.id == me ? "You" : (item.actor?.name ?? "Someone")
        func who(_ id: String?) -> String {
            guard let id else { return "someone" }
            return id == me ? "you" : (names(id) ?? "someone")
        }
        let data = item.data ?? .null
        let groupName = item.groupId.flatMap { groups[$0] } ?? data["name"]?.string
        let inGroup = item.groupId != nil && groupName != nil ? " in \"\(groupName!)\"" : ""
        let quoted = data["description"]?.string.map { "\"\($0)\"" } ?? "an expense"
        let currency = data["currency"]?.string

        var detail: String?
        var tone = ActivityLine.Tone.neutral
        if let net = data["nets"]?[me]?.int64, let currency {
            if net > 0 {
                detail = "You get back \(Format.money(net, currency))"
                tone = .owed
            } else if net < 0 {
                detail = "You owe \(Format.money(-net, currency))"
                tone = .owe
            } else {
                detail = "You do not owe anything"
            }
        }
        func plain(_ text: String) -> ActivityLine { ActivityLine(text: text, detail: nil, tone: .neutral) }
        func withDetail(_ text: String) -> ActivityLine { ActivityLine(text: text, detail: detail, tone: tone) }

        switch item.kind {
        case "expense_added": return withDetail("\(actor) added \(quoted)\(inGroup).")
        case "expense_updated": return withDetail("\(actor) updated \(quoted)\(inGroup).")
        case "expense_deleted": return plain("\(actor) deleted \(quoted)\(inGroup).")
        case "expense_restored": return withDetail("\(actor) restored \(quoted)\(inGroup).")
        case "payment_added", "payment_updated", "payment_deleted", "payment_restored":
            let verb = ["payment_added": "recorded", "payment_updated": "updated", "payment_deleted": "deleted", "payment_restored": "restored"][item.kind]!
            let amount = currency.map { Format.money(abs(data["total"]?.int64 ?? 0), $0) } ?? ""
            let fromId = data["from"]?.string
            let from = fromId == me ? "You" : who(fromId).capitalizedFirst
            let text = "\(actor) \(verb) a payment: \(from) paid \(who(data["to"]?.string)) \(amount)\(inGroup)."
            return item.kind == "payment_deleted" ? plain(text) : withDetail(text)
        case "comment_added":
            return plain("\(actor) commented on \(quoted): \"\(data["comment"]?.string ?? "")\"")
        case "group_created":
            return plain("\(actor) created the group \"\(groupName ?? "")\".")
        case "group_updated":
            if data["simplifyDebts"]?.bool == true { return plain("\(actor) turned on \"simplify debts\"\(inGroup).") }
            if data["simplifyDebts"]?.bool == false { return plain("\(actor) turned off \"simplify debts\"\(inGroup).") }
            if let name = data["name"]?.string { return plain("\(actor) renamed the group to \"\(name)\".") }
            if data["fields"]?.array?.contains(.string("whiteboard")) == true { return plain("\(actor) updated the whiteboard\(inGroup).") }
            return plain("\(actor) updated the settings\(inGroup).")
        case "group_deleted": return plain("\(actor) deleted the group \"\(groupName ?? "")\".")
        case "group_restored": return plain("\(actor) restored the group \"\(groupName ?? "")\".")
        case "member_added":
            let list = (data["members"]?.array ?? []).map { m in m["id"]?.string == me ? "you" : (m["name"]?.string ?? "someone") }
            return plain("\(actor) added \(list.joined(separator: ", "))\(inGroup).")
        case "member_removed": return plain("\(actor) removed \(who(item.subjectId))\(inGroup).")
        case "member_left": return plain("\(actor) left\(inGroup).")
        case "member_joined": return plain("\(actor) joined\(inGroup) with an invite link.")
        case "friend_added":
            let list = (data["friends"]?.array ?? []).map { f in f["id"]?.string == me ? "you" : (f["name"]?.string ?? "someone") }
            return plain("\(actor) added \(list.joined(separator: ", ")) as a friend.")
        case "reminder_sent": return plain("\(actor) sent \(who(item.subjectId)) a reminder to settle up.")
        default: return plain("\(actor) made a change\(inGroup).")
        }
    }
}

extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
