import Foundation

/// One WebSocket to /api/live. The server only says "something changed"; the
/// app then reloads what is on screen. Reconnects with a growing delay.
final class LiveUpdates: @unchecked Sendable {
    private var task: URLSessionWebSocketTask?
    private var delay: TimeInterval = 1
    private var stopped = false
    private var pingTimer: Timer?
    private let onChange: @Sendable () -> Void

    init(onChange: @escaping @Sendable () -> Void) {
        self.onChange = onChange
    }

    func start() {
        stopped = false
        connect()
    }

    func stop() {
        stopped = true
        pingTimer?.invalidate()
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
    }

    private func connect() {
        guard !stopped, let token = APIClient.shared.token else { return }
        var components = URLComponents(url: APIClient.shared.url("/api/live"), resolvingAgainstBaseURL: false)!
        components.scheme = components.scheme == "https" ? "wss" : "ws"
        var request = URLRequest(url: components.url!)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let task = URLSession.shared.webSocketTask(with: request)
        self.task = task
        task.resume()
        receive(on: task)
        DispatchQueue.main.async { [weak self] in
            self?.pingTimer?.invalidate()
            self?.pingTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
                self?.task?.send(.string("ping")) { _ in }
            }
        }
    }

    private func receive(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self, task === self.task else { return }
            switch result {
            case .success(let message):
                self.delay = 1
                if case .string(let text) = message, text.contains("changed") { self.onChange() }
                self.receive(on: task)
            case .failure:
                self.retry()
            }
        }
    }

    private func retry() {
        guard !stopped else { return }
        let wait = delay
        delay = min(delay * 2, 30)
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in self?.connect() }
    }
}
