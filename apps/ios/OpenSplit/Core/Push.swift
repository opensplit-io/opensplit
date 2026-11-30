import UIKit
import UserNotifications

/// Asks for notification permission after sign-in and sends the APNs token to
/// the API (PUT /api/me/push-token).
enum PushRegistration {
    private static let tokenKey = "apnsToken"

    static func requestAndRegister() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, _ in
            guard granted else { return }
            DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    static func didRegister(_ deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        UserDefaults.standard.set(token, forKey: tokenKey)
        #if DEBUG
            let environment = "sandbox"
        #else
            let environment = "production"
        #endif
        Task {
            try? await APIClient.shared.send("PUT", "/api/me/push-token", json: ["platform": "apns", "token": .string(token), "environment": .string(environment)])
        }
    }

    static func unregister() async {
        guard let token = UserDefaults.standard.string(forKey: tokenKey) else { return }
        try? await APIClient.shared.send("DELETE", "/api/me/push-token", json: ["token": .string(token)])
        UserDefaults.standard.removeObject(forKey: tokenKey)
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushRegistration.didRegister(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // The simulator and unsigned builds cannot register; the app works without push.
    }

    // Show a notification while the app is open, too.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }
}
