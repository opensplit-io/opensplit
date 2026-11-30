import SwiftUI

/// The iOS app's look: banana yellow on black, to match the app icon
/// (scripts/make-glass-icon.py). A branding trial for the iPhone only: the web
/// app and packages/brand/brand.json keep their colours, so Brand.swift still
/// generates from brand.json unchanged.
enum Theme {
    /// #FFD52E: buttons, the tab bar, links, selected items.
    static let banana = Color(red: 1.000, green: 0.835, blue: 0.180)
    /// #F5B300: the deep end of the banana gradient.
    static let bananaDeep = Color(red: 0.961, green: 0.702, blue: 0.000)
    /// Text and symbols on a banana background.
    static let onBanana = Color.black
    /// #6BDB78: money coming to you.
    static let owed = Color(red: 0.420, green: 0.859, blue: 0.471)
    /// #FF7A59: money you owe.
    static let owe = Color(red: 1.000, green: 0.478, blue: 0.349)

    static let bananaGradient = LinearGradient(colors: [banana, bananaDeep], startPoint: .top, endPoint: .bottom)
}

/// The main button: a banana-yellow capsule with black text. White text on
/// yellow is hard to read, which is what `.borderedProminent` would give.
struct BananaButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(Theme.onBanana)
            .padding(.horizontal, 18)
            .padding(.vertical, 11)
            .background(Theme.bananaGradient, in: Capsule())
            .overlay(Capsule().strokeBorder(.white.opacity(0.35), lineWidth: 0.5))
            .shadow(color: Theme.banana.opacity(configuration.isPressed ? 0.15 : 0.35), radius: 10, y: 3)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(isEnabled ? 1 : 0.45)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == BananaButtonStyle {
    static var banana: BananaButtonStyle { BananaButtonStyle() }
}
