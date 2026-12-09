import AuthenticationServices
import CryptoKit
import Foundation
import UIKit

/// Sign-in for the app: Sign in with Apple, Google, and passkeys. There are no
/// passwords anywhere. Each method ends with a bearer token from the API.
enum Base64URL {
    static func encode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func decode(_ text: String) -> Data? {
        var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s += "=" }
        return Data(base64Encoded: s)
    }
}

func sha256Hex(_ text: String) -> String {
    SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
}

func keyWindow() -> UIWindow {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? scenes.first?.windows.first ?? UIWindow()
}

/// ASAuthorizationController (Apple, passkeys) as one async call.
final class AuthorizationRunner: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private var continuation: CheckedContinuation<ASAuthorization, Error>?
    private var controller: ASAuthorizationController?

    @MainActor
    func run(_ requests: [ASAuthorizationRequest]) async throws -> ASAuthorization {
        try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            let controller = ASAuthorizationController(authorizationRequests: requests)
            controller.delegate = self
            controller.presentationContextProvider = self
            self.controller = controller
            controller.performRequests()
        }
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        continuation?.resume(returning: authorization)
        continuation = nil
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        continuation?.resume(throwing: error)
        continuation = nil
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { keyWindow() }
}

/// ASWebAuthenticationSession (Google) as one async call.
final class WebAuthRunner: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    @MainActor
    func run(url: URL, scheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: url, callback: .customScheme(scheme)) { callback, error in
                if let callback { continuation.resume(returning: callback) } else { continuation.resume(throwing: error ?? APIError(status: 0, code: "cancelled")) }
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            session.start()
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { keyWindow() }
}

/// True when the person closed the sheet: not an error worth showing.
func isCancellation(_ error: Error) -> Bool {
    if let auth = error as? ASAuthorizationError, auth.code == .canceled { return true }
    if let web = error as? ASWebAuthenticationSessionError, web.code == .canceledLogin { return true }
    return (error as? APIError)?.code == "cancelled"
}

/// A one-time nonce from the server, asked for before the Apple or Google sheet opens.
struct NativeStart: Decodable, Equatable {
    let stateId: String
    let nonce: String
}

@MainActor
enum Auth {
    private static var api: APIClient { .shared }

    /// The passkey relying party: the API's host (opensplit.io in release builds).
    static var relyingParty: String { api.baseURL.host ?? Brand.domain }

    static func nativeStart(_ provider: String) async throws -> NativeStart {
        try await api.send("POST", "/api/auth/native/start", json: ["provider": .string(provider)], as: NativeStart.self)
    }

    // MARK: Apple

    /// Sign in with Apple from our own button (drawn like the web's: white,
    /// Apple logo, "Continue with Apple", as Apple's guidelines allow).
    static func signInWithApple() async throws -> SessionResponse {
        let start = try await nativeStart("apple")
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.requestedScopes = [.fullName, .email]
        // The server checks that Apple's token carries sha256(nonce).
        request.nonce = sha256Hex(start.nonce)
        let runner = AuthorizationRunner()
        let authorization = try await runner.run([request])
        return try await finishApple(start: start, authorization: authorization)
    }

    /// Sends a finished Apple sign-in to the server.
    static func finishApple(start: NativeStart, authorization: ASAuthorization) async throws -> SessionResponse {
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let idToken = String(data: tokenData, encoding: .utf8)
        else { throw APIError(status: 400, code: "apple_failed") }
        var body: [String: JSONValue] = ["stateId": .string(start.stateId), "idToken": .string(idToken)]
        // Apple gives the name only on the first sign-in.
        if let parts = credential.fullName {
            let name = PersonNameComponentsFormatter().string(from: parts).trimmingCharacters(in: .whitespaces)
            if !name.isEmpty { body["name"] = .string(name) }
        }
        return try await api.send("POST", "/api/auth/native/apple", json: .object(body), as: SessionResponse.self)
    }

    // MARK: Google

    static var googleClientId: String { Bundle.main.object(forInfoDictionaryKey: "OpenSplitGoogleClientID") as? String ?? "" }

    static func signInWithGoogle() async throws -> SessionResponse {
        let start = try await nativeStart("google")
        // OAuth for native apps: PKCE, no client secret.
        let verifier = Base64URL.encode(Data((0..<32).map { _ in UInt8.random(in: 0...255) }))
        let challenge = Base64URL.encode(Data(SHA256.hash(data: Data(verifier.utf8))))
        let scheme = "com.googleusercontent.apps." + googleClientId.replacingOccurrences(of: ".apps.googleusercontent.com", with: "")
        let redirect = scheme + ":/oauth2redirect"
        var components = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        components.queryItems = [
            URLQueryItem(name: "client_id", value: googleClientId),
            URLQueryItem(name: "redirect_uri", value: redirect),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: "openid email profile"),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "nonce", value: start.nonce),
            URLQueryItem(name: "prompt", value: "select_account"),
        ]
        let runner = WebAuthRunner()
        let callback = try await runner.run(url: components.url!, scheme: scheme)
        guard let code = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "code" })?.value else {
            throw APIError(status: 400, code: "google_failed")
        }

        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var form = URLComponents()
        form.queryItems = [
            URLQueryItem(name: "code", value: code),
            URLQueryItem(name: "client_id", value: googleClientId),
            URLQueryItem(name: "redirect_uri", value: redirect),
            URLQueryItem(name: "grant_type", value: "authorization_code"),
            URLQueryItem(name: "code_verifier", value: verifier),
        ]
        request.httpBody = Data((form.percentEncodedQuery ?? "").utf8)
        struct TokenResponse: Decodable { let id_token: String? }
        let (data, _) = try await URLSession.shared.data(for: request)
        guard let idToken = try? JSONDecoder().decode(TokenResponse.self, from: data).id_token else {
            throw APIError(status: 400, code: "google_failed")
        }
        return try await api.send("POST", "/api/auth/native/google", json: ["stateId": .string(start.stateId), "idToken": .string(idToken)], as: SessionResponse.self)
    }

    // MARK: passkeys

    private struct LoginOptions: Decodable {
        struct Options: Decodable {
            let challenge: String
            let rpId: String?
        }

        let challengeId: String
        let options: Options
    }

    static func signInWithPasskey() async throws -> SessionResponse {
        let start = try await api.send("POST", "/api/auth/passkey/login/options", as: LoginOptions.self)
        guard let challenge = Base64URL.decode(start.options.challenge) else { throw APIError(status: 400, code: "passkey_invalid") }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: start.options.rpId ?? relyingParty)
        let runner = AuthorizationRunner()
        let authorization = try await runner.run([provider.createCredentialAssertionRequest(challenge: challenge)])
        guard let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion else {
            throw APIError(status: 400, code: "passkey_invalid")
        }
        let id = Base64URL.encode(credential.credentialID)
        let response: JSONValue = [
            "id": .string(id),
            "rawId": .string(id),
            "type": "public-key",
            "authenticatorAttachment": "platform",
            "clientExtensionResults": [:],
            "response": [
                "clientDataJSON": .string(Base64URL.encode(credential.rawClientDataJSON)),
                "authenticatorData": .string(Base64URL.encode(credential.rawAuthenticatorData)),
                "signature": .string(Base64URL.encode(credential.signature)),
                "userHandle": .string(Base64URL.encode(credential.userID)),
            ],
        ]
        return try await api.send(
            "POST", "/api/auth/passkey/login/verify",
            json: ["challengeId": .string(start.challengeId), "response": response, "session": "bearer"],
            as: SessionResponse.self
        )
    }

    private struct CodeSent: Decodable { let resendIn: Int? }

    /// Step 1 of a new account (or a lost passkey): an email code. Returns seconds until another may be sent.
    @discardableResult
    static func sendCode(email: String) async throws -> Int {
        let sent = try await api.send("POST", "/api/auth/email/start", json: ["email": .string(email)], as: CodeSent.self)
        return sent.resendIn ?? 60
    }

    /// What a checked email code gives back: the passkey to create, and for whom.
    struct VerifiedCode: Decodable {
        /// "new", "claim" (a friend added this email first), "recovery", or
        /// "signedIn" (the App Review login: signed in already, no passkey).
        let mode: String
        /// A claimed placeholder's current name, to prefill the name step.
        let suggestedName: String?
        fileprivate let challengeId: String?
        fileprivate let options: RegisterOptions.Options?
        /// Only for "signedIn".
        let user: Me?
        let token: String?

        var needsName: Bool { mode != "recovery" }
        /// The App Review login's session, when this code signed straight in.
        var session: SessionResponse? {
            guard mode == "signedIn", let user, let token else { return nil }
            return SessionResponse(user: user, token: token)
        }
    }

    fileprivate struct RegisterOptions: Decodable {
        struct Options: Decodable {
            struct RP: Decodable { let id: String? }
            struct Entity: Decodable {
                let id: String
                let name: String
            }

            let challenge: String
            let rp: RP
            let user: Entity
        }

        let challengeId: String
        let options: Options
    }

    /// Step 2: check the code. It is used up here, and nobody is signed in yet.
    /// The passkey can then be tried as often as needed for 15 minutes.
    static func verifyCode(email: String, code: String) async throws -> VerifiedCode {
        try await api.send("POST", "/api/auth/email/verify", json: ["email": .string(email), "code": .string(code), "session": "bearer"], as: VerifiedCode.self)
    }

    /// Step 3: the phone makes a passkey and signs in. `accountName` is for new accounts and claims.
    static func finishPasskey(_ start: VerifiedCode, accountName: String? = nil) async throws -> SessionResponse {
        guard let options = start.options, let challengeId = start.challengeId,
              let challenge = Base64URL.decode(options.challenge), let userID = Base64URL.decode(options.user.id)
        else {
            throw APIError(status: 400, code: "passkey_invalid")
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: options.rp.id ?? relyingParty)
        let request = provider.createCredentialRegistrationRequest(challenge: challenge, name: options.user.name, userID: userID)
        let runner = AuthorizationRunner()
        let authorization = try await runner.run([request])
        guard let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration,
              let attestation = credential.rawAttestationObject
        else { throw APIError(status: 400, code: "passkey_invalid") }
        let id = Base64URL.encode(credential.credentialID)
        let response: JSONValue = [
            "id": .string(id),
            "rawId": .string(id),
            "type": "public-key",
            "authenticatorAttachment": "platform",
            "clientExtensionResults": [:],
            "response": [
                "clientDataJSON": .string(Base64URL.encode(credential.rawClientDataJSON)),
                "attestationObject": .string(Base64URL.encode(attestation)),
                "transports": ["internal", "hybrid"],
            ],
        ]
        var body: [String: JSONValue] = ["challengeId": .string(challengeId), "response": response, "session": "bearer"]
        if let accountName, !accountName.isEmpty { body["accountName"] = .string(accountName) }
        return try await api.send("POST", "/api/auth/passkey/register/verify", json: .object(body), as: SessionResponse.self)
    }

    // MARK: local development

    /// Demo sign-in, only on a local dev server (the route is 404 elsewhere).
    static func demo(name: String) async throws -> SessionResponse {
        try await api.send("POST", "/api/dev/signin", json: ["name": .string(name), "session": "bearer"], as: SessionResponse.self)
    }
}
