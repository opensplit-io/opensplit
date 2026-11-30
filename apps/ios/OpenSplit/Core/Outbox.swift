import Foundation
import Observation

/// Offline outbox, like the web app's: a new expense or payment saved without
/// a connection is kept on the phone and sent when the connection is back.
/// Each item keeps its client id, so sending it twice never makes a copy.
/// Edits and deletes need the current version, so they still need a connection.
struct OutboxItem: Codable, Identifiable, Hashable {
    let id: String
    let path: String
    let body: JSONValue
    let label: String
    let createdAt: Date
}

@MainActor
@Observable
final class Outbox {
    static let shared = Outbox()

    private(set) var items: [OutboxItem] = []
    private var flushing = false
    private let file: URL

    init() {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        file = dir.appendingPathComponent("outbox.json")
        if let data = try? Data(contentsOf: file), let saved = try? JSONDecoder().decode([OutboxItem].self, from: data) {
            items = saved
        }
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(items) { try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
    }

    func enqueue(id: String, path: String, body: JSONValue, label: String) {
        items.removeAll { $0.id == id }
        items.append(OutboxItem(id: id, path: path, body: body, label: label, createdAt: Date()))
        persist()
    }

    func clear() {
        items = []
        persist()
    }

    struct Result {
        var sent = 0
        var rejected: [(label: String, code: String)] = []
    }

    /// Send everything in order. Stops at the first network or server error.
    func flush() async -> Result {
        var result = Result()
        guard !flushing, !items.isEmpty else { return result }
        flushing = true
        defer { flushing = false }
        for item in items {
            var body = item.body
            if case .object(var object) = body {
                object["id"] = .string(item.id)
                body = .object(object)
            }
            do {
                try await APIClient.shared.send("POST", item.path, json: body)
                items.removeAll { $0.id == item.id }
                result.sent += 1
            } catch let error as APIError where (400..<500).contains(error.status) && ![401, 408, 429].contains(error.status) {
                items.removeAll { $0.id == item.id }
                result.rejected.append((item.label, error.code))
            } catch {
                break
            }
            persist()
        }
        persist()
        return result
    }
}
