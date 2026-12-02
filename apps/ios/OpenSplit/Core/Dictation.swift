import AVFoundation
import Observation
import Speech

/// Puts dictated words into a field the way the iPhone keyboard does: at the
/// cursor, or over the selected text, and never rewriting the rest.
///
/// Dictation owns one range of the field: the words of the utterance being
/// spoken now. Each new transcript replaces only that range, in the field as
/// it is now, so text the person typed or deleted is left alone. When the
/// utterance ends (a pause, or a transcript that starts over), its words stay
/// and the range starts again after them. When the person edits the field or
/// moves the cursor in the middle of an utterance, the words already shown
/// stay where they are, and only the words after them go to the new cursor.
///
/// Offsets are UTF-16 code units (`String.Index(utf16Offset:in:)`).
struct DictationMerger {
    private(set) var text: String
    /// The range dictation owns. At the start it is the selection, which the first words replace.
    private var start: Int
    private var end: Int
    private(set) var cursor: Int
    /// True once this range holds dictated words.
    private var wrote = false
    /// The transcript of the utterance in progress.
    private var current = ""
    /// Words at the start of the utterance in progress that are already in the field (shown before an edit).
    private var dropWords = 0
    /// Words of the utterance in progress that are in the range now.
    private var shownWords = 0
    /// The last finished utterance. Some recognizers repeat it at the start of
    /// the next results; that repeat is dropped.
    private var echo: String?
    /// The selection after the last write, so the field reporting it back is not taken as an edit.
    private var lastSelection: Range<Int>

    init(text: String, selection: Range<Int>? = nil) {
        self.text = text
        let length = text.utf16.count
        let range = selection ?? length..<length
        start = min(max(range.lowerBound, 0), length)
        end = min(max(range.upperBound, start), length)
        cursor = end
        lastSelection = range
    }

    /// A new transcript of the utterance in progress. `finished` is true when
    /// the recognizer says the utterance ended (a pause, or the final result).
    /// Returns the new field and cursor, or nil when the field does not change.
    mutating func update(_ transcript: String, finished: Bool) -> (text: String, cursor: Int)? {
        var spoken = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        if let echo, current.isEmpty {
            if spoken.lowercased() == echo.lowercased() {
                spoken = "" // the same utterance again
            } else if spoken.lowercased().hasPrefix(echo.lowercased() + " ") {
                spoken = String(spoken.dropFirst(echo.count)).trimmingCharacters(in: .whitespaces)
            } else if !spoken.isEmpty {
                self.echo = nil
            }
        } else if let echo, spoken.lowercased().hasPrefix(echo.lowercased() + " ") {
            spoken = String(spoken.dropFirst(echo.count)).trimmingCharacters(in: .whitespaces)
        }

        var change: (text: String, cursor: Int)?
        if !spoken.isEmpty {
            // A transcript that starts over is a new utterance: the old words stay.
            if !current.isEmpty, Self.isRestart(spoken, after: current) { finishUtterance() }
            current = spoken
            let new = Self.words(current).dropFirst(dropWords)
            if !new.isEmpty || wrote { change = write(new.joined(separator: " ")) }
        }
        if finished, !current.isEmpty {
            echo = current
            current = ""
            finishUtterance()
        }
        return change
    }

    /// The person typed, deleted or moved the cursor. The next words go to the new cursor or selection.
    mutating func userEdited(text: String, selection: Range<Int>) {
        if text == self.text, selection == lastSelection { return }
        dropWords += shownWords
        shownWords = 0
        self.text = text
        let length = text.utf16.count
        start = min(max(selection.lowerBound, 0), length)
        end = min(max(selection.upperBound, start), length)
        cursor = end
        wrote = false
        lastSelection = selection
    }

    private mutating func finishUtterance() {
        if wrote {
            start = cursor
            end = cursor
        }
        wrote = false
        dropWords = 0
        shownWords = 0
    }

    /// Replace the owned range with `spoken`, with a space on each side where one is needed.
    private mutating func write(_ spoken: String) -> (text: String, cursor: Int) {
        let before = String(text[..<String.Index(utf16Offset: start, in: text)])
        let after = String(text[String.Index(utf16Offset: end, in: text)...])
        let lead = !spoken.isEmpty && !before.isEmpty && !(before.last?.isWhitespace ?? true) && !",.!?;:)]}".contains(spoken.first!) ? " " : ""
        let trail = !spoken.isEmpty && (after.first.map { $0.isLetter || $0.isNumber } ?? false) ? " " : ""
        let inserted = spoken.isEmpty ? "" : lead + spoken + trail
        text = before + inserted + after
        end = start + inserted.utf16.count
        cursor = start + (spoken.isEmpty ? 0 : lead.utf16.count + spoken.utf16.count)
        wrote = true
        shownWords = Self.words(spoken).count
        lastSelection = cursor..<cursor
        return (text, cursor)
    }

    private static func words(_ text: String) -> [String] {
        text.split(whereSeparator: \.isWhitespace).map(String.init)
    }

    /// True when `new` is the start of a new utterance rather than a revision
    /// of `old`. A revision keeps the first word and rarely gets much shorter.
    static func isRestart(_ new: String, after old: String) -> Bool {
        if new.count * 2 < old.count { return true }
        return new.count < old.count && firstWord(new) != firstWord(old)
    }

    private static func firstWord(_ text: String) -> String {
        guard let word = text.split(whereSeparator: \.isWhitespace).first else { return "" }
        return word.lowercased().filter { $0.isLetter || $0.isNumber }
    }
}

/// Live dictation into a text field, like the keyboard's microphone: the words
/// appear at the cursor while you speak, or replace the selected text. It runs
/// on the device when the phone supports that. The first time, iOS asks for
/// the microphone and for speech recognition.
@MainActor
@Observable
final class Dictation {
    private(set) var isListening = false
    var error: String?

    @ObservationIgnored private let engine = AVAudioEngine()
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var merger = DictationMerger(text: "")

    /// Start listening. Words go in at `selection` in `text` (UTF-16 offsets),
    /// or at the end when there is no selection. `onText` gets the new field
    /// and the cursor, which goes after the new words.
    func start(text: String, selection: Range<Int>?, onText: @escaping @MainActor (String, Int) -> Void) async {
        error = nil
        guard await Self.authorize() else {
            error = "To dictate, allow the microphone and speech recognition for OpenSplit in Settings."
            return
        }
        guard let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(), recognizer.isAvailable else {
            error = "Dictation is not available right now. Use the microphone on the keyboard instead."
            return
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            request.addsPunctuation = true
            if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }

            let input = engine.inputNode
            input.removeTap(onBus: 0)
            input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { buffer, _ in
                request.append(buffer)
            }
            engine.prepare()
            try engine.start()
            self.request = request
            isListening = true

            merger = DictationMerger(text: text, selection: selection)
            task = recognizer.recognitionTask(with: request) { [weak self] result, failure in
                let spoken = result?.bestTranscription.formattedString ?? ""
                let hasResult = result != nil
                // Metadata comes with the last result of an utterance (a pause).
                let utteranceEnded = result.map { $0.isFinal || $0.speechRecognitionMetadata != nil } ?? false
                let done = (result?.isFinal ?? false) || failure != nil
                Task { @MainActor in
                    guard let self else { return }
                    if hasResult, let change = self.merger.update(spoken, finished: utteranceEnded) {
                        onText(change.text, change.cursor)
                    }
                    if done { self.stop() }
                }
            }
        } catch {
            self.error = "The microphone could not start."
            stop()
        }
    }

    /// The person typed, deleted or moved the cursor while dictating: the next
    /// words go to the new cursor. Dictation's own writes are ignored.
    func userEdited(text: String, selection: Range<Int>) {
        guard isListening else { return }
        merger.userEdited(text: text, selection: selection)
    }

    /// Stop listening. The last words still arrive.
    func stop() {
        if engine.isRunning {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
        }
        request?.endAudio()
        request = nil
        task = nil
        if isListening { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
        isListening = false
    }

    private static func authorize() async -> Bool {
        let speech = await withCheckedContinuation { (done: CheckedContinuation<SFSpeechRecognizerAuthorizationStatus, Never>) in
            SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) }
        }
        guard speech == .authorized else { return false }
        return await AVAudioApplication.requestRecordPermission()
    }
}
