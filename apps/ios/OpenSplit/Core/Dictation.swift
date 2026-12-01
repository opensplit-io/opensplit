import AVFoundation
import Observation
import Speech

/// Joins what the speech recognizer reports into one text that only grows at
/// the end. After a pause, iOS often ends the utterance and starts the next
/// one from empty; replacing the field with each new result would then delete
/// everything said before the pause. Each finished utterance is kept instead.
struct DictationMerger {
    private let base: String
    private var done: [String] = []
    private var current = ""
    /// The last finished utterance. Some recognizers repeat it at the start of
    /// the next results; that repeat is dropped.
    private var echo: String?

    init(base: String) {
        self.base = base.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The field's text: what was there before, then everything said.
    var text: String {
        ([base] + done + [current]).filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// A new transcript of the utterance in progress. `finished` is true when
    /// the recognizer says the utterance ended (a pause, or the final result).
    mutating func update(_ transcript: String, finished: Bool) -> String {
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

        if !spoken.isEmpty {
            if !current.isEmpty, Self.isRestart(spoken, after: current) {
                done.append(current)
            }
            current = spoken
        }
        if finished, !current.isEmpty {
            done.append(current)
            echo = current
            current = ""
        }
        return text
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

/// Live dictation into a text field: the words appear while you speak, always
/// added after what the field already holds. It runs on the device when the
/// phone supports that. The first time, iOS asks for the microphone and for
/// speech recognition.
@MainActor
@Observable
final class Dictation {
    private(set) var isListening = false
    var error: String?

    @ObservationIgnored private let engine = AVAudioEngine()
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var merger = DictationMerger(base: "")

    /// Start listening. `prefix` is what the field already holds; spoken words are added after it.
    func start(prefix: String, onText: @escaping @MainActor (String) -> Void) async {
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

            merger = DictationMerger(base: prefix)
            task = recognizer.recognitionTask(with: request) { [weak self] result, failure in
                let spoken = result?.bestTranscription.formattedString ?? ""
                let hasResult = result != nil
                // Metadata comes with the last result of an utterance (a pause).
                let utteranceEnded = result.map { $0.isFinal || $0.speechRecognitionMetadata != nil } ?? false
                let done = (result?.isFinal ?? false) || failure != nil
                Task { @MainActor in
                    guard let self else { return }
                    if hasResult { onText(self.merger.update(spoken, finished: utteranceEnded)) }
                    if done { self.stop() }
                }
            }
        } catch {
            self.error = "The microphone could not start."
            stop()
        }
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
