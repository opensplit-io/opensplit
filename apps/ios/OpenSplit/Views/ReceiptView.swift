import MoneyCore
import PhotosUI
import SwiftUI
import VisionKit

/// Split a receipt. Everyone opens the same receipt on their own phone (link or
/// QR code) and taps what they had; the list updates live. You can also claim
/// for someone else ("paint mode"): pick the person, then tap their items.
struct ReceiptView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let receiptId: String
    @State private var receipt: Receipt?
    @State private var ai: AiStatus?
    @State private var active = ""
    @State private var busy: String?
    @State private var error: String?
    @State private var photo: PhotosPickerItem?
    @State private var showScanner = false
    @State private var showEdit = false
    @State private var showSave = false
    @State private var showShare = false
    @State private var words = ""
    /// The photo just chosen or scanned, shown as a thumbnail (the server copy needs auth to load).
    @State private var preview: UIImage?
    @State private var dictation = Dictation()
    @State private var wordsSelection: TextSelection?
    @FocusState private var wordsFocused: Bool
    /// The person said yes to sending receipts to the AI (App Review Guideline 5.1.2(i)).
    @AppStorage("aiShareConsent") private var aiConsent = false
    /// An AI action waiting for that yes.
    @State private var pendingAI: AIAction?

    enum AIAction: Identifiable {
        case scan, assign
        var id: Self { self }
    }

    static let aiConsentText = "To read a receipt, OpenSplit sends the photo to Anthropic, an AI company. When you say who had what, your words and the names of the people on the receipt go too. It is used only to sort this receipt. See the Privacy Policy at opensplit.io/privacy."

    /// A nod to the Japan trip. Names must match the people on the receipt.
    static let wordsPlaceholder = "e.g. Sara had oolong tea, Ray had oil noodles, Kevin had a beer, Chad had the hot potato, Dan had a yuzu cocktail"

    private var meId: String { app.me?.id ?? "" }
    private var aiOn: Bool { ai?.availability.available ?? false }
    private var shareURL: URL { APIClient.shared.url("/receipts/\(receiptId)") }

    var body: some View {
        List {
            if let receipt {
                content(receipt)
            } else if let error {
                ContentUnavailableView("Could not open this receipt", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(receipt?.merchant ?? "Split a receipt")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            if let receipt, receipt.status != "saved", !receipt.items.isEmpty {
                ToolbarItem(placement: .primaryAction) {
                    Button { showShare = true } label: { Label("Share", systemImage: "qrcode") }
                }
            }
        }
        .task(id: app.revision) { await load() }
        .sheet(isPresented: $showEdit) {
            if let receipt {
                NavigationStack { ReceiptItemsEditor(receipt: receipt) { self.receipt = $0 } }
            }
        }
        .sheet(isPresented: $showSave) {
            if let receipt {
                NavigationStack {
                    ReceiptSaveView(receipt: receipt) {
                        showSave = false
                        dismiss()
                        app.show("Saved. Everyone’s balance is updated.")
                        Task { await app.refresh() }
                    }
                }
            }
        }
        .sheet(isPresented: $showShare) {
            NavigationStack { ReceiptShareView(url: shareURL, inGroup: receipt?.groupId != nil) }
                .presentationDetents([.medium, .large])
        }
        .fullScreenCover(isPresented: $showScanner) {
            DocumentScanner { image in
                showScanner = false
                if let image { Task { await upload(image) } }
            }
            .ignoresSafeArea()
        }
        .onChange(of: photo) { _, item in
            guard let item else { return }
            photo = nil
            Task { await usePhoto(item) }
        }
        .onDisappear { dictation.stop() }
        // Asked once, before anything is sent to the AI. "Not now" keeps typing the items free.
        .alert(
            "Let AI read your receipts?",
            isPresented: Binding(get: { pendingAI != nil }, set: { if !$0 { pendingAI = nil } }),
            presenting: pendingAI
        ) { action in
            Button("Allow") {
                aiConsent = true
                Task { await performAI(action) }
            }
            Button("Not now", role: .cancel) {}
        } message: { _ in
            Text(Self.aiConsentText)
        }
    }

    /// What the photo row says: what is happening now, or why AI reading is off.
    private func photoStatus(_ r: Receipt) -> String {
        switch busy {
        case "photo": return "Opening the photo…"
        case "upload": return "Uploading the photo…"
        case "scan": return "Reading the receipt… this takes a few seconds."
        default: break
        }
        if aiOn {
            if ai?.availability.via == "shared" { return "Someone in this group shares their receipt credits with you. Take a photo and the items fill in by themselves." }
            if ai?.availability.via == "operator" { return "Take a photo and the items fill in by themselves. Uses 1 of your \(ai?.credits ?? 0) receipt credits." }
            return "Take a photo and the items fill in by themselves."
        }
        // Say why AI is off, so a chosen photo does not look like it did nothing.
        if let reason = ai?.availability.reason {
            return (r.hasImage ? "Photo added. " : "") + ErrorText.message(code: reason)
        }
        return r.hasImage ? "Photo added. Type the items, then everyone taps what they had." : "Type the items, then everyone taps what they had."
    }

    @ViewBuilder
    private func content(_ r: Receipt) -> some View {
        let saved = r.status == "saved"
        if saved {
            Section { Label("This receipt is saved as an expense.", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.owed) }
        } else {
            Section {
                HStack(spacing: 12) {
                    Group {
                        if let preview {
                            Image(uiImage: preview).resizable().scaledToFill()
                        } else {
                            Image(systemName: r.hasImage ? "photo.fill" : "camera").font(.title2)
                        }
                    }
                    .frame(width: 44, height: 44)
                    .background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    Text(photoStatus(r))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("photoStatus")
                    if ["photo", "upload", "scan"].contains(busy ?? "") {
                        Spacer()
                        ProgressView()
                    }
                }
                if VNDocumentCameraViewController.isSupported {
                    Button { showScanner = true } label: { Label(r.hasImage ? "Scan again" : "Scan the receipt", systemImage: "doc.viewfinder") }
                }
                PhotosPicker(selection: $photo, matching: .images) { Label("Choose a photo", systemImage: "photo.on.rectangle") }
                    .disabled(busy != nil)
                if r.hasImage && aiOn {
                    Button { Task { await scan() } } label: { Label(r.items.isEmpty ? "Read it" : "Read again", systemImage: "sparkles") }
                        .disabled(busy != nil)
                }
                Button { showEdit = true } label: { Label(r.items.isEmpty ? "Type the items" : "Edit items", systemImage: "pencil") }
            }
        }

        if let error {
            Section { Text(error).foregroundStyle(.red) }
        }
        if let printed = r.printedTotal, !r.items.isEmpty, printed != r.grandTotal {
            Section {
                Label("The receipt says \(Format.money(printed, r.currency)), but the items add up to \(Format.money(r.grandTotal, r.currency)). Check the items and the tip.", systemImage: "exclamationmark.triangle")
                    .font(.footnote)
                    .foregroundStyle(.orange)
            }
        }

        if !r.items.isEmpty {
            if !saved {
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(r.people) { person in
                                Button { active = person.id } label: {
                                    HStack(spacing: 6) {
                                        AvatarView(name: person.name, id: person.id, size: 24)
                                        Text(person.id == meId ? "You" : person.firstName)
                                    }
                                    .padding(.vertical, 4).padding(.leading, 4).padding(.trailing, 10)
                                    .background(active == person.id ? Theme.banana : Color.secondary.opacity(0.12), in: Capsule())
                                    .foregroundStyle(active == person.id ? Theme.onBanana : .primary)
                                }
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(active == person.id ? .isSelected : [])
                            }
                        }
                    }
                } header: {
                    Text("Claiming for")
                } footer: {
                    Text(active == meId
                        ? "Tap what you had. Tap more items to share them. For “3 beers”, tap again for each one."
                        : "Tap the items \(r.people.first { $0.id == active }?.firstName ?? "they") had.")
                }
            }

            Section("Items") {
                ForEach(r.items) { item in
                    Button { tap(item, in: r) } label: { itemRow(item, in: r) }
                        .disabled(saved || busy == "claim")
                }
                ForEach(Array(r.extras.enumerated()), id: \.offset) { _, extra in
                    HStack {
                        Text(extra.kind.capitalized).foregroundStyle(.secondary)
                        Spacer()
                        Text(extra.percent.map { "\($0)%" } ?? (extra.amount.map { "\(extra.kind == "discount" ? "−" : "")\($0) \(r.currency)" } ?? ""))
                            .foregroundStyle(.secondary).monospacedDigit()
                    }
                    .font(.footnote)
                }
            }

            Section {
                ForEach(r.shares.filter { share in share.items > 0 || r.people.contains { $0.id == share.userId } }, id: \.userId) { share in
                    HStack {
                        AvatarView(name: r.people.first { $0.id == share.userId }?.name ?? "?", id: share.userId, size: 26)
                        Text(share.userId == meId ? "You" : (r.people.first { $0.id == share.userId }?.name ?? "Someone"))
                        Spacer()
                        Text((r.exact || share.total == 0 ? "" : "≈ ") + Format.money(share.total, r.currency)).monospacedDigit()
                    }
                }
                ProgressView(value: r.subtotal > 0 ? Double(r.subtotal - r.unclaimed) / Double(r.subtotal) : 0)
                    .tint(Theme.banana)
                Text(r.unclaimed > 0 ? "\(Format.money(r.unclaimed, r.currency)) not claimed yet" : "Everything is claimed. Total \(Format.money(r.grandTotal, r.currency)).")
                    .font(.footnote).foregroundStyle(.secondary)
            } header: {
                Text(r.exact ? "Each person" : "So far")
            }

            if !saved {
                Section {
                    Button { Task { await splitRest() } } label: { Label("Split the rest evenly", systemImage: "equal.circle") }
                        .disabled(r.unclaimed == 0 || busy != nil)
                    Button { showSave = true } label: { Label("Save as an expense", systemImage: "checkmark.circle.fill").fontWeight(.semibold) }
                        .disabled(r.unclaimed > 0)
                }
                if aiOn {
                    Section {
                        // While dictating, the field has focus and the cursor shows where
                        // the next words go. Edits and cursor moves are passed on, so
                        // dictation never puts back text you deleted.
                        TextField(Self.wordsPlaceholder, text: $words, selection: $wordsSelection, axis: .vertical)
                            .lineLimit(3...6)
                            .focused($wordsFocused)
                            .onChange(of: words) { _, _ in wordsEdited() }
                            .onChange(of: wordsSelection) { _, _ in wordsEdited() }
                            .accessibilityIdentifier("assignWords")
                        HStack {
                            // Two buttons in one row: borderless, so each takes its own taps.
                            Button { toggleDictation() } label: {
                                Label(dictation.isListening ? "Stop" : "Dictate", systemImage: dictation.isListening ? "stop.circle.fill" : "mic.fill")
                                    .foregroundStyle(dictation.isListening ? .red : Theme.banana)
                            }
                            .buttonStyle(.borderless)
                            .accessibilityIdentifier("dictate")
                            Spacer()
                            Button { Task { await assign() } } label: { Label("Assign", systemImage: "sparkles") }
                                .buttonStyle(.borderless)
                                .disabled(words.trimmed.count < 3 || busy != nil)
                        }
                        if let problem = dictation.error {
                            Text(problem).font(.footnote).foregroundStyle(.red)
                        }
                    } header: {
                        Text("Or say who had what")
                    } footer: {
                        Text(dictation.isListening ? "Listening… say who had what, then tap Stop." : "Type it, or tap Dictate and say it. Use the names of the people on this receipt.")
                    }
                }
            }
        }
    }

    private func itemRow(_ item: Receipt.Item, in r: Receipt) -> some View {
        let mine = item.claims.first { $0.userId == active }
        return HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text((item.quantity > 1 ? "\(item.quantity)× " : "") + item.name).foregroundStyle(.primary)
                if item.claims.isEmpty {
                    Text("nobody yet").font(.caption).foregroundStyle(.orange)
                } else {
                    HStack(spacing: 4) {
                        ForEach(item.claims, id: \.userId) { claim in
                            let person = r.people.first { $0.id == claim.userId }
                            Text((claim.userId == meId ? "You" : person?.firstName ?? "?") + (item.quantity > 1 && claim.weight != "1" ? " ×\(claim.weight)" : ""))
                                .font(.caption2)
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(.quaternary, in: Capsule())
                        }
                    }
                }
            }
            Spacer()
            Text(Format.money(item.amount, r.currency)).monospacedDigit().foregroundStyle(.primary)
        }
        .padding(.vertical, 2)
        .listRowBackground(mine != nil ? Theme.banana.opacity(0.12) : nil)
        .accessibilityAddTraits(mine != nil ? .isSelected : [])
    }

    // MARK: actions

    private func load() async {
        do {
            let loaded = try await APIClient.shared.get("/api/receipts/\(receiptId)", as: Receipt.self)
            receipt = loaded
            if active.isEmpty { active = meId }
            if ai == nil {
                let query = loaded.groupId.map { "?groupId=\($0)" } ?? ""
                ai = try? await APIClient.shared.get("/api/ai/status\(query)", as: AiStatus.self)
            }
            error = nil
        } catch {
            self.error = ErrorText.message(for: error)
        }
    }

    private func run(_ key: String, _ task: () async throws -> Receipt) async {
        busy = key
        error = nil
        defer { busy = nil }
        do {
            receipt = try await task()
        } catch {
            self.error = ErrorText.message(for: error)
            if (error as? APIError)?.code == "version_conflict" { await load() }
        }
    }

    private func tap(_ item: Receipt.Item, in r: Receipt) {
        let mine = item.claims.first { $0.userId == active }
        let units = Int(Double(mine?.weight ?? "0") ?? 0)
        // One tap claims; for "3 beers" each tap adds one more, up to the count, then removes.
        let next: JSONValue = mine == nil ? "1" : (item.quantity > 1 && units < item.quantity ? .string(String(units + 1)) : .null)
        Task {
            await run("claim") {
                try await APIClient.shared.send("PUT", "/api/receipts/\(receiptId)/claims", json: ["itemId": .string(item.id), "userId": .string(active), "weight": next], as: Receipt.self)
            }
        }
    }

    /// A photo from the library. Every step shows progress, and a failure says so.
    private func usePhoto(_ item: PhotosPickerItem) async {
        busy = "photo"
        error = nil
        let image: UIImage?
        do {
            image = try await item.loadTransferable(type: Data.self).flatMap(UIImage.init(data:))
        } catch {
            image = nil
        }
        busy = nil
        guard let image else {
            error = "That photo could not be opened. Try another one, or scan the receipt."
            return
        }
        await upload(image)
    }

    private func upload(_ image: UIImage) async {
        guard let data = image.preparedForUpload() else {
            error = ErrorText.message(code: "bad_image_type")
            return
        }
        preview = image
        await run("upload") {
            try await APIClient.shared.upload("/api/receipts/\(receiptId)/image", body: data, contentType: "image/jpeg", as: Receipt.self)
        }
        guard error == nil else { return }
        if aiOn, receipt?.items.isEmpty == true {
            await scan()
        } else {
            app.show(aiOn ? "Photo added" : "Photo added. Type the items.")
        }
    }

    private func toggleDictation() {
        if dictation.isListening {
            dictation.stop()
        } else {
            let selection = wordsSelectionRange
            wordsFocused = true
            Task {
                // Like the keyboard's microphone: words go in at the cursor, or over the selection.
                await dictation.start(text: words, selection: selection) { text, cursor in
                    words = text
                    wordsSelection = TextSelection(insertionPoint: String.Index(utf16Offset: cursor, in: text))
                }
            }
        }
    }

    /// The words field's selection as UTF-16 offsets, or nil when the field has none.
    private var wordsSelectionRange: Range<Int>? {
        guard case .selection(let range) = wordsSelection?.indices else { return nil }
        let length = words.utf16.count
        let lower = min(range.lowerBound.utf16Offset(in: words), length)
        let upper = min(range.upperBound.utf16Offset(in: words), length)
        return lower..<max(lower, upper)
    }

    /// While dictating, an edit or a cursor move tells dictation where the next words go.
    private func wordsEdited() {
        guard dictation.isListening else { return }
        let end = words.utf16.count
        dictation.userEdited(text: words, selection: wordsSelectionRange ?? end..<end)
    }

    /// AI actions go through here: the first one asks for permission.
    private func requestAI(_ action: AIAction) async {
        if aiConsent { await performAI(action) } else { pendingAI = action }
    }

    private func performAI(_ action: AIAction) async {
        switch action {
        case .scan: await sendScan()
        case .assign: await sendAssign()
        }
    }

    private func scan() async { await requestAI(.scan) }

    private func sendScan() async {
        await run("scan") { try await APIClient.shared.send("POST", "/api/receipts/\(receiptId)/scan", as: Receipt.self) }
        if error == nil { app.show("Receipt read. Check the items.") }
    }

    private func splitRest() async {
        await run("rest") { try await APIClient.shared.send("POST", "/api/receipts/\(receiptId)/split-rest", as: Receipt.self) }
    }

    private func assign() async {
        dictation.stop()
        await requestAI(.assign)
    }

    private func sendAssign() async {
        let text = words.trimmed
        await run("assign") { try await APIClient.shared.send("POST", "/api/receipts/\(receiptId)/assign", json: ["text": .string(text)], as: Receipt.self) }
        if error == nil { words = "" }
    }
}

extension UIImage {
    /// Shrink to at most 2000 px on the long side as JPEG: the text stays sharp,
    /// the upload is fast, and the AI reads fewer image tokens.
    func preparedForUpload(maxSide: CGFloat = 2000) -> Data? {
        let longest = max(size.width, size.height)
        let scale = min(1, maxSide / max(longest, 1))
        let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
        return resized.jpegData(compressionQuality: 0.85)
    }
}

/// VisionKit's document camera: finds the receipt's edges and flattens it.
struct DocumentScanner: UIViewControllerRepresentable {
    let done: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let controller = VNDocumentCameraViewController()
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let done: (UIImage?) -> Void
        init(done: @escaping (UIImage?) -> Void) { self.done = done }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            done(scan.pageCount > 0 ? scan.imageOfPage(at: 0) : nil)
        }

        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { done(nil) }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) { done(nil) }
    }
}

struct ReceiptShareView: View {
    let url: URL
    let inGroup: Bool

    var body: some View {
        VStack(spacing: 18) {
            Text(inGroup
                ? "Everyone in the group can scan this and tap what they had. The list updates on every phone."
                : "The people in this receipt can open it and tap what they had.")
                .font(.callout)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
            QRCodeView(text: url.absoluteString)
                .frame(width: 220, height: 220)
                .padding(12)
                .background(.white, in: RoundedRectangle(cornerRadius: 16))
            ShareLink(item: url) { Label("Share the link", systemImage: "square.and.arrow.up") }
                .buttonStyle(.banana)
        }
        .padding()
        .navigationTitle("Claim on your own phone")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Type or fix the items, tax, tip and discounts.
struct ReceiptItemsEditor: View {
    @Environment(\.dismiss) private var dismiss
    let receipt: Receipt
    let onSaved: (Receipt) -> Void

    struct Row: Identifiable {
        var id = UUID()
        var itemId: String?
        var name: String
        var amount: String
        var quantity: Int
    }

    struct ExtraRow: Identifiable {
        var id = UUID()
        var kind: String
        var isPercent: Bool
        var value: String
    }

    @State private var merchant: String
    @State private var currency: String
    @State private var rows: [Row]
    @State private var extras: [ExtraRow]
    @State private var saving = false
    @State private var error: String?

    private let codes = MoneyCore.currencies.map(\.code)

    init(receipt: Receipt, onSaved: @escaping (Receipt) -> Void) {
        self.receipt = receipt
        self.onSaved = onSaved
        _merchant = State(initialValue: receipt.merchant ?? "")
        _currency = State(initialValue: receipt.currency)
        let existing = receipt.items.map { Row(itemId: $0.id, name: $0.name, amount: Format.plain($0.amount, receipt.currency), quantity: $0.quantity) }
        _rows = State(initialValue: existing.isEmpty ? [Row(name: "", amount: "", quantity: 1)] : existing)
        _extras = State(initialValue: receipt.extras.map { ExtraRow(kind: $0.kind, isPercent: $0.percent != nil, value: $0.percent ?? $0.amount ?? "") })
    }

    var body: some View {
        Form {
            Section {
                TextField("Where (restaurant or shop)", text: $merchant)
                Picker("Currency", selection: $currency) { ForEach(codes, id: \.self) { Text($0).tag($0) } }
            }
            Section("Items") {
                ForEach($rows) { $row in
                    HStack {
                        Stepper(value: $row.quantity, in: 1...99) { Text("\(row.quantity)×").monospacedDigit() }
                            .labelsHidden()
                            .fixedSize()
                        VStack(alignment: .leading) {
                            TextField("Item", text: $row.name)
                            Text("\(row.quantity)×").font(.caption2).foregroundStyle(.secondary)
                        }
                        TextField("0.00", text: $row.amount)
                            .keyboardType(.decimalPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 80)
                            .accessibilityLabel("Price")
                    }
                }
                .onDelete { rows.remove(atOffsets: $0) }
                Button { rows.append(Row(name: "", amount: "", quantity: 1)) } label: { Label("Add item", systemImage: "plus") }
            }
            Section {
                ForEach($extras) { $extra in
                    HStack {
                        Picker("Kind", selection: $extra.kind) {
                            Text("Tax").tag("tax")
                            Text("Tip").tag("tip")
                            Text("Service").tag("service")
                            Text("Discount").tag("discount")
                            Text("Other").tag("other")
                        }
                        .labelsHidden()
                        TextField(extra.isPercent ? "0" : "0.00", text: $extra.value)
                            .keyboardType(.decimalPad)
                            .multilineTextAlignment(.trailing)
                        Picker("Unit", selection: $extra.isPercent) {
                            Text("%").tag(true)
                            Text(currency).tag(false)
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 110)
                    }
                }
                .onDelete { extras.remove(atOffsets: $0) }
                Button { extras.append(ExtraRow(kind: "tip", isPercent: true, value: "")) } label: { Label("Add tax, tip or discount", systemImage: "plus") }
            } header: {
                Text("Tax, tip, service, discounts")
            } footer: {
                Text("These are shared in proportion to what each person had.")
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Items on the receipt")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } }.disabled(saving) }
        }
    }

    private func save() async {
        saving = true
        error = nil
        defer { saving = false }
        let items: [JSONValue] = rows
            .filter { !$0.name.trimmed.isEmpty || !$0.amount.trimmed.isEmpty }
            .map { row in
                var object: [String: JSONValue] = [
                    "name": .string(row.name.trimmed),
                    "amount": .string(Format.cleanAmount(row.amount)),
                    "quantity": .number(Double(row.quantity)),
                ]
                if let id = row.itemId { object["id"] = .string(id) }
                return .object(object)
            }
        let extraList: [JSONValue] = extras
            .filter { !$0.value.trimmed.isEmpty }
            .map { ["kind": .string($0.kind), ($0.isPercent ? "percent" : "amount"): .string(Format.cleanAmount($0.value))] }
        do {
            let updated = try await APIClient.shared.send("PATCH", "/api/receipts/\(receipt.id)", json: [
                "version": .number(Double(receipt.version)),
                "currency": .string(currency),
                "merchant": merchant.trimmed.isEmpty ? .null : .string(merchant.trimmed),
                "items": .array(items),
                "extras": .array(extraList),
            ], as: Receipt.self)
            onSaved(updated)
            dismiss()
        } catch {
            self.error = ErrorText.message(for: error)
        }
    }
}

struct ReceiptSaveView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let receipt: Receipt
    let onSaved: () -> Void
    @State private var payer = ""
    @State private var description = ""
    @State private var date = Date()
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                Picker("Who paid the bill", selection: $payer) {
                    ForEach(receipt.people) { Text($0.id == app.me?.id ? "You" : $0.name).tag($0.id) }
                }
                TextField("Description", text: $description)
                DatePicker("Date", selection: $date, displayedComponents: .date)
            } footer: {
                Text("Total \(Format.money(receipt.grandTotal, receipt.currency)), split by what each person had.")
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Save as an expense")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } }.disabled(saving || payer.isEmpty) }
        }
        .onAppear {
            payer = app.me?.id ?? receipt.people.first?.id ?? ""
            description = receipt.merchant ?? ""
            date = receipt.receiptDate.flatMap(Format.date(from:)) ?? Date()
        }
    }

    private func save() async {
        saving = true
        error = nil
        defer { saving = false }
        var body: [String: JSONValue] = [
            "version": .number(Double(receipt.version)),
            "payerId": .string(payer),
            "date": .string(Format.dayString(date)),
        ]
        if !description.trimmed.isEmpty { body["description"] = .string(description.trimmed) }
        do {
            _ = try await APIClient.shared.send("POST", "/api/receipts/\(receipt.id)/save", json: .object(body), as: SavedExpense.self)
            onSaved()
        } catch {
            self.error = ErrorText.message(for: error)
        }
    }
}
