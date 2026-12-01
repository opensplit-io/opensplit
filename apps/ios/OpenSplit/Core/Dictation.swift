import AVFoundation
import Observation
import Speech

/// Live dictation into a text field: the words appear while you speak. It runs
/// on the device when the phone supports that. The first time, iOS asks for the
/// microphone and for speech recognition.
@MainActor
@Observable
final class Dictation {
    private(set) var isListening = false
    var error: String?

    @ObservationIgnored private let engine = AVAudioEngine()
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?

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

            let lead = prefix.trimmingCharacters(in: .whitespacesAndNewlines)
            task = recognizer.recognitionTask(with: request) { [weak self] result, failure in
                let spoken = result?.bestTranscription.formattedString
                let done = (result?.isFinal ?? false) || failure != nil
                Task { @MainActor in
                    if let spoken, !spoken.isEmpty { onText(lead.isEmpty ? spoken : "\(lead) \(spoken)") }
                    if done { self?.stop() }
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
