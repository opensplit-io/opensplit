import Foundation

/// An error from the API, with the same codes the web app shows text for.
struct APIError: Error, LocalizedError, Equatable {
    let status: Int
    let code: String
    /// Rate limits: seconds until the request may be tried again (Retry-After).
    var retryAfter: Int? = nil

    var errorDescription: String? { ErrorText.message(code: code, status: status) }
    /// No connection (or the server could not be reached at all).
    var isOffline: Bool { status == 0 }
    var isUnauthorized: Bool { status == 401 }
}

/// Talks to the OpenSplit API with the bearer token from the Keychain.
/// Successful GETs of the main lists are also cached on disk, so the app
/// opens with the last data it saw, even without a connection.
final class APIClient: @unchecked Sendable {
    static let shared = APIClient()

    let baseURL: URL
    private let session: URLSession
    private let cacheDir: URL

    var token: String? { Keychain.read("session") }

    init() {
        let raw = (Bundle.main.object(forInfoDictionaryKey: "OpenSplitAPIBase") as? String) ?? ""
        baseURL = URL(string: raw.isEmpty || raw.hasPrefix("$(") ? "https://opensplit.io" : raw)!
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 30
        config.waitsForConnectivity = false
        session = URLSession(configuration: config)
        cacheDir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("api", isDirectory: true)
        try? FileManager.default.createDirectory(at: cacheDir, withIntermediateDirectories: true)
    }

    func url(_ path: String) -> URL {
        URL(string: path, relativeTo: baseURL)!.absoluteURL
    }

    // MARK: requests

    func data(_ method: String, _ path: String, body: Data? = nil, contentType: String = "application/json") async throws -> Data {
        var request = URLRequest(url: url(path))
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpBody = body
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw APIError(status: 0, code: "offline")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let code = (try? JSONDecoder().decode([String: String].self, from: data))?["error"] ?? (status >= 500 ? "server_error" : "bad_request")
            let retryAfter = ((response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Retry-After")).flatMap { Int($0) }
            throw APIError(status: status, code: code, retryAfter: retryAfter)
        }
        let isJSON = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type")?.contains("json") ?? false
        if method == "GET" && isJSON { saveCache(path, data) }
        return data
    }

    func get<T: Decodable>(_ path: String, as type: T.Type = T.self) async throws -> T {
        try decode(type, from: try await data("GET", path))
    }

    @discardableResult
    func send<T: Decodable>(_ method: String, _ path: String, json: JSONValue = [:], as type: T.Type) async throws -> T {
        try decode(type, from: try await data(method, path, body: try JSONEncoder().encode(json)))
    }

    func send(_ method: String, _ path: String, json: JSONValue = [:]) async throws {
        _ = try await data(method, path, body: try JSONEncoder().encode(json))
    }

    func upload<T: Decodable>(_ path: String, body: Data, contentType: String, as type: T.Type) async throws -> T {
        try decode(type, from: try await data("PUT", path, body: body, contentType: contentType))
    }

    private func decode<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError(status: 200, code: "bad_response")
        }
    }

    // MARK: offline cache

    private func cacheFile(_ path: String) -> URL {
        let name = path.replacingOccurrences(of: "[^A-Za-z0-9]+", with: "_", options: .regularExpression)
        return cacheDir.appendingPathComponent(name + ".json")
    }

    private func saveCache(_ path: String, _ data: Data) {
        try? data.write(to: cacheFile(path), options: .atomic)
    }

    /// The last successful response for a GET path, if any.
    func cached<T: Decodable>(_ path: String, as type: T.Type = T.self) -> T? {
        guard let data = try? Data(contentsOf: cacheFile(path)) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    func clearCache() {
        try? FileManager.default.removeItem(at: cacheDir)
        try? FileManager.default.createDirectory(at: cacheDir, withIntermediateDirectories: true)
    }
}

/// A client-made id ([0-9a-z]{20}), so a retried save never makes a copy.
func newClientId() -> String {
    let alphabet = Array("0123456789abcdefghijklmnopqrstuvwxyz")
    return String((0..<20).map { _ in alphabet.randomElement()! })
}
