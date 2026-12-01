import AuthenticationServices
import SwiftUI

/// Sign in with Apple, Google or a passkey. There is no password field.
struct SignInView: View {
    @Environment(AppState.self) private var app
    @Environment(\.colorScheme) private var colorScheme
    @State private var providers: Providers?
    @State private var appleStart: NativeStart?
    @State private var busy = false
    @State private var error: String?
    @State private var showEmail = false
    @State private var demoName = "Demo"

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                VStack(spacing: 10) {
                    Image("BrandMark")
                        .resizable()
                        .frame(width: 96, height: 96)
                        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                        .shadow(color: Theme.banana.opacity(0.35), radius: 18, y: 4)
                        .accessibilityHidden(true)
                    Text(Brand.name).font(.largeTitle.bold())
                    Text(Brand.tagline)
                        .font(.callout)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.secondary)
                }
                .padding(.top, 48)

                VStack(spacing: 12) {
                    SignInWithAppleButton(.continue) { request in
                        request.requestedScopes = [.fullName, .email]
                        // The server checks that Apple's token carries sha256(nonce).
                        request.nonce = appleStart.map { sha256Hex($0.nonce) }
                    } onCompletion: { result in
                        Task { await finishApple(result) }
                    }
                    .signInWithAppleButtonStyle(colorScheme == .dark ? .white : .black)
                    .frame(height: 50)
                    .disabled(appleStart == nil || busy)

                    Button {
                        run { try await Auth.signInWithGoogle() }
                    } label: {
                        Label("Continue with Google", systemImage: "globe")
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .disabled(busy)

                    Button {
                        run { try await Auth.signInWithPasskey() }
                    } label: {
                        Label("Sign in with a passkey", systemImage: "person.badge.key.fill")
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .disabled(busy)

                    // Set apart from the three sign-in buttons above: this one starts a new account.
                    Button("New here? Create an account with your email") { showEmail = true }
                        .font(.footnote)
                        .padding(.top, 16)
                }

                if busy { ProgressView() }
                if let error {
                    Text(error).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                }

                if providers?.demo == true {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Local development").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        HStack {
                            TextField("Name", text: $demoName).textFieldStyle(.roundedBorder)
                            Button("Demo sign-in") { run { try await Auth.demo(name: demoName) } }
                                .buttonStyle(.banana)
                                .disabled(demoName.trimmed.isEmpty || busy)
                        }
                    }
                    .padding()
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 12))
                }

                Text("\(Brand.name) never asks for a password. Every feature is free.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 32)
        }
        .sheet(isPresented: $showEmail) {
            NavigationStack { EmailSignUpView() }
        }
        .task { await load() }
    }

    private func load() async {
        providers = try? await APIClient.shared.get("/api/auth/providers")
        appleStart = try? await Auth.nativeStart("apple")
    }

    private func run(_ action: @escaping () async throws -> SessionResponse) {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                await app.signedIn(try await action())
            } catch {
                if !isCancellation(error) { self.error = ErrorText.message(for: error) }
            }
        }
    }

    private func finishApple(_ result: Result<ASAuthorization, Error>) async {
        guard let start = appleStart else { return }
        // A nonce works once; get a fresh one for the next try.
        appleStart = try? await Auth.nativeStart("apple")
        switch result {
        case .success(let authorization):
            busy = true
            defer { busy = false }
            do {
                await app.signedIn(try await Auth.finishApple(start: start, authorization: authorization))
            } catch {
                self.error = ErrorText.message(for: error)
            }
        case .failure(let failure):
            if !isCancellation(failure) { error = ErrorText.message(for: failure) }
        }
    }
}

/// A new account (or a lost passkey), one question per step: the email, the
/// code, then the passkey (new accounts give their name first). After a
/// correct code the passkey can be tried as often as needed for 15 minutes:
/// closing the passkey sheet just leaves the last step as it is.
struct EmailSignUpView: View {
    private enum Step { case email, code, passkey }

    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var step = Step.email
    @State private var email = ""
    @State private var code = ""
    @State private var name = ""
    @State private var verified: Auth.VerifiedCode?
    @State private var busy = false
    @State private var error: String?
    /// When another code may be sent (one a minute; the server says how long).
    @State private var resendAt = Date.distantPast
    @FocusState private var focused: Bool

    private var askName: Bool { verified?.needsName ?? true }

    var body: some View {
        Form {
            Section {
                switch step {
                case .email:
                    TextField("Email", text: $email)
                        .keyboardType(.emailAddress)
                        .textContentType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focused)
                        .onSubmit { Task { await next() } }
                case .code:
                    TextField("6-digit code", text: $code)
                        .keyboardType(.numberPad)
                        .textContentType(.oneTimeCode)
                        .font(.title2.monospacedDigit())
                        .focused($focused)
                        .onChange(of: code) { _, value in code = String(value.filter(\.isNumber).prefix(6)) }
                case .passkey:
                    if askName {
                        TextField("Your name", text: $name)
                            .textContentType(.name)
                            .focused($focused)
                            .onSubmit { Task { await next() } }
                    } else {
                        Label("Your email is confirmed", systemImage: "checkmark.seal.fill")
                    }
                }
            } header: {
                Text(header)
            } footer: {
                Text(footer)
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
            Section {
                Button(buttonTitle) { Task { await next() } }
                    .disabled(busy || !canContinue)
                if busy { ProgressView() }
                if step == .code {
                    // A countdown while a new code cannot be sent yet.
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        let wait = Int(ceil(resendAt.timeIntervalSince(context.date)))
                        if wait > 0 {
                            Text("You can ask for a new code in \(wait / 60):\(String(format: "%02d", wait % 60))")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .monospacedDigit()
                        } else {
                            Button("Send a new code") { Task { await resend() } }.disabled(busy)
                        }
                    }
                }
            } footer: {
                if step == .passkey {
                    Text("Your phone asks where to save the passkey. Closed it by mistake? Just tap \"Create passkey\" again.")
                }
            }
        }
        .navigationTitle(step == .passkey && askName ? "Your name" : "Create an account")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            if step == .code {
                // Back to the email, to fix a typo. (From the passkey step the code is used up, so Cancel starts over.)
                ToolbarItem(placement: .topBarLeading) { Button("Back") { go(.email) } }
            }
        }
        .onAppear { focused = true }
    }

    private var header: String {
        switch step {
        case .email: "Email"
        case .code: "Check your email"
        case .passkey: askName ? "What's your name?" : "Save a new passkey"
        }
    }

    private var footer: String {
        switch step {
        case .email: "We send a 6-digit code to confirm your email. Lost your passkey? Use the same steps."
        case .code: "We sent a code to \(email.trimmed). It works for 10 minutes."
        case .passkey:
            askName
                ? "Your email is confirmed. Friends see this name on shared expenses. You can change it later. Then your phone saves a passkey for \(Brand.name): no password."
                : "Save a passkey on this phone to get back into your account."
        }
    }

    private var buttonTitle: String {
        switch step {
        case .email: "Send code"
        case .code: "Continue"
        case .passkey: "Create passkey"
        }
    }

    private var canContinue: Bool {
        switch step {
        case .email: !email.trimmed.isEmpty
        case .code: code.count == 6
        case .passkey: !askName || !name.trimmed.isEmpty
        }
    }

    private func go(_ next: Step) {
        error = nil
        step = next
        focused = true
    }

    private func next() async {
        guard canContinue, !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            switch step {
            case .email:
                do {
                    let wait = try await Auth.sendCode(email: email.trimmed)
                    resendAt = .now.addingTimeInterval(Double(wait))
                } catch let error as APIError where error.code == "code_cooldown" {
                    // A code went to this address less than a minute ago: it still works, so go and enter it.
                    resendAt = .now.addingTimeInterval(Double(error.retryAfter ?? 60))
                }
                code = ""
                go(.code)
            case .code:
                let result = try await Auth.verifyCode(email: email.trimmed, code: code)
                verified = result
                if name.trimmed.isEmpty { name = result.suggestedName ?? "" }
                go(.passkey)
                // Someone who already has an account has no name to give: open the passkey sheet now.
                // If they close it, this step stays, with the button to try again.
                if !result.needsName { try await finish(result, name: nil) }
            case .passkey:
                guard let verified else { return go(.email) }
                try await finish(verified, name: askName ? name.trimmed : nil)
            }
        } catch {
            if !isCancellation(error) { self.error = ErrorText.message(for: error) }
        }
    }

    private func finish(_ verified: Auth.VerifiedCode, name: String?) async throws {
        let session = try await Auth.finishPasskey(verified, accountName: name)
        dismiss()
        await app.signedIn(session)
    }

    private func resend() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            let wait = try await Auth.sendCode(email: email.trimmed)
            resendAt = .now.addingTimeInterval(Double(wait))
            code = ""
            app.show("New code sent")
        } catch let error as APIError {
            if let wait = error.retryAfter { resendAt = .now.addingTimeInterval(Double(wait)) }
            self.error = ErrorText.message(for: error)
        } catch {
            self.error = ErrorText.message(for: error)
        }
    }
}
