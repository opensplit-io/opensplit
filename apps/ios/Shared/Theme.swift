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

/// Size of the capsule buttons. Both styles read `.controlSize`, so a primary
/// and a secondary button side by side are always the same height.
private struct CapsuleMetrics {
    let font: Font
    let horizontal: CGFloat
    let vertical: CGFloat

    init(_ size: ControlSize) {
        switch size {
        case .mini, .small: (font, horizontal, vertical) = (.subheadline.weight(.semibold), 12, 8)
        case .large, .extraLarge: (font, horizontal, vertical) = (.body.weight(.semibold), 22, 14)
        default: (font, horizontal, vertical) = (.body.weight(.semibold), 18, 11)
        }
    }
}

/// Icon and title close together, so two capsules fit side by side on a phone.
private struct CapsuleLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon
            configuration.title
        }
    }
}

/// The main button: a banana-yellow capsule with black text. White text on
/// yellow is hard to read, which is what `.borderedProminent` would give.
struct BananaButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.controlSize) private var controlSize

    func makeBody(configuration: Configuration) -> some View {
        let m = CapsuleMetrics(controlSize)
        configuration.label
            .labelStyle(CapsuleLabelStyle())
            .font(m.font)
            .minimumScaleFactor(0.8)
            .foregroundStyle(Theme.onBanana)
            .padding(.horizontal, m.horizontal)
            .padding(.vertical, m.vertical)
            .background(Theme.bananaGradient, in: Capsule())
            .overlay(Capsule().strokeBorder(.white.opacity(0.35), lineWidth: 0.5))
            .shadow(color: Theme.banana.opacity(configuration.isPressed ? 0.15 : 0.35), radius: 10, y: 3)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(isEnabled ? 1 : 0.45)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

/// The second button next to a banana one: the same capsule and size, tinted
/// instead of filled, with yellow text.
struct BananaSecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.controlSize) private var controlSize

    func makeBody(configuration: Configuration) -> some View {
        let m = CapsuleMetrics(controlSize)
        configuration.label
            .labelStyle(CapsuleLabelStyle())
            .font(m.font)
            .minimumScaleFactor(0.8)
            .foregroundStyle(Theme.banana)
            .padding(.horizontal, m.horizontal)
            .padding(.vertical, m.vertical)
            .background(Theme.banana.opacity(configuration.isPressed ? 0.28 : 0.18), in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.banana.opacity(0.25), lineWidth: 0.5))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(isEnabled ? 1 : 0.45)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == BananaButtonStyle {
    static var banana: BananaButtonStyle { BananaButtonStyle() }
}

extension ButtonStyle where Self == BananaSecondaryButtonStyle {
    static var bananaSecondary: BananaSecondaryButtonStyle { BananaSecondaryButtonStyle() }
}
