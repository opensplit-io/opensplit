import AuthenticationServices
import SwiftUI

/// The web's zinc greys (Tailwind), so the sign-in card matches opensplit.io.
private enum Zinc {
    /// #F4F4F5
    static let z100 = Color(red: 0.957, green: 0.957, blue: 0.961)
    /// #71717A
    static let z500 = Color(red: 0.443, green: 0.443, blue: 0.478)
    /// #3F3F46
    static let z700 = Color(red: 0.247, green: 0.247, blue: 0.275)
    /// #18181B
    static let z900 = Color(red: 0.094, green: 0.094, blue: 0.106)
}

/// The sign-in buttons, drawn like the web's: 48 pt tall with 12 pt corners.
private struct AuthButtonStyle: ButtonStyle {
    enum Kind { case apple, outline, primary }
    let kind: Kind
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        configuration.label
            .font(.body.weight(.medium))
            .foregroundStyle(foreground)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(background, in: shape)
            .overlay { if kind == .outline { shape.strokeBorder(Zinc.z700, lineWidth: 1) } }
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.8 : (isEnabled ? 1 : 0.5))
    }

    private var foreground: Color {
        switch kind {
        case .apple, .primary: .black
        case .outline: Zinc.z100
        }
    }

    private var background: Color {
        switch kind {
        case .apple: .white
        case .primary: Theme.banana
        case .outline: Zinc.z900
        }
    }
}

/// Sign in with Apple, Google or a passkey. There is no password field.
struct SignInView: View {
    @Environment(AppState.self) private var app
    @State private var providers: Providers?
    @State private var busy = false
    @State private var error: String?
    @State private var showEmail = false
    @State private var demoName = "Demo"

    /// iOS allows passkeys only for a domain in the app's associated domains
    /// (webcredentials:opensplit.io). A build that talks to another server, such
    /// as the dev server on a Mac, cannot use them.
    private var passkeysHere: Bool { Auth.relyingParty == Brand.domain }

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

                // The same card and buttons as the web sign-in page.
                VStack(spacing: 16) {
                    Button { run { try await Auth.signInWithApple() } } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "apple.logo").font(.system(size: 18, weight: .medium))
                            Text("Continue with Apple")
                        }
                    }
                    .buttonStyle(AuthButtonStyle(kind: .apple))
                    .disabled(busy)

                    Button { run { try await Auth.signInWithGoogle() } } label: {
                        HStack(spacing: 8) {
                            Image("GoogleLogo").renderingMode(.original).resizable().frame(width: 20, height: 20)
                            Text("Continue with Google")
                        }
                    }
                    .buttonStyle(AuthButtonStyle(kind: .outline))
                    .disabled(busy)

                    if passkeysHere {
                        Button { run { try await Auth.signInWithPasskey() } } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "key.horizontal").font(.system(size: 17, weight: .medium))
                                Text("Sign in with a passkey")
                            }
                        }
                        .buttonStyle(AuthButtonStyle(kind: .primary))
                        .disabled(busy)

                        // Set apart from the three sign-in buttons above: this one starts a new account.
                        Button { showEmail = true } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "envelope").font(.system(size: 17, weight: .medium))
                                Text("New here? Create a passkey")
                            }
                        }
                        .buttonStyle(AuthButtonStyle(kind: .outline))
                        .padding(.top, 8)
                    } else {
                        // Like the web's warning: iOS allows passkeys only on a domain linked to the app.
                        Text("Passkeys only work in the \(Brand.domain) build of the app. This build talks to \(Auth.relyingParty).")
                            .font(.footnote)
                            .foregroundStyle(Color(red: 0.99, green: 0.83, blue: 0.30))
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(Color(red: 0.16, green: 0.10, blue: 0.06), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    if busy { ProgressView() }
                    if let error {
                        Text(error).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                    }

                    if passkeysHere {
                        Button("Lost your passkey? Get back in with an email code") { showEmail = true }
                            .buttonStyle(.plain)
                            .font(.caption)
                            .foregroundStyle(Zinc.z500)
                            .multilineTextAlignment(.center)
                    }
                }
                .padding(24)
                .background(Zinc.z900.opacity(0.7), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(.white.opacity(0.1), lineWidth: 1))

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

                // The same footer as the web: a plain line, then the links.
                VStack(spacing: 6) {
                    Text("Free and open source")
                    HStack(spacing: 8) {
                        Link(destination: URL(string: Brand.repository)!) {
                            HStack(spacing: 4) {
                                Image("GitHubOutline").renderingMode(.template).resizable().frame(width: 13, height: 13)
                                Text("GitHub")
                            }
                        }
                        Text("·").accessibilityHidden(true)
                        Link("Terms", destination: URL(string: "\(Brand.webURL)/terms")!)
                        Text("·").accessibilityHidden(true)
                        Link("Privacy", destination: URL(string: "\(Brand.webURL)/privacy")!)
                    }
                    .tint(Zinc.z500)
                }
                .font(.caption)
                .foregroundStyle(Zinc.z500)
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 32)
            // A phone-width card, centred, on iPad and the unfolded iPhone Duo.
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
        }
        .sheet(isPresented: $showEmail) {
            NavigationStack { EmailSignUpView() }
        }
        .task { await load() }
    }

    private func load() async {
        providers = try? await APIClient.shared.get("/api/auth/providers")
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
                // The App Review login is signed in already: no passkey step.
                if let session = result.session {
                    dismiss()
                    await app.signedIn(session)
                    return
                }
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
