import SwiftUI

/// A short side-to-side shake. Animate `shakes` up by 1 to run it once.
/// sin(n * 4π) is 0 for whole numbers, so the view rests in place between shakes.
struct ShakeEffect: GeometryEffect {
    var shakes: CGFloat
    /// How far it moves; 0 keeps the view still while the count still changes.
    var amplitude: CGFloat = 8
    var animatableData: CGFloat {
        get { shakes }
        set { shakes = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: amplitude * sin(shakes * .pi * 4), y: 0))
    }
}

/// The error for one form section, in red, under its rows.
struct FieldErrorText: View {
    let message: String?

    var body: some View {
        if let message {
            Label(message, systemImage: "exclamationmark.circle.fill")
                .font(.footnote.weight(.medium))
                .foregroundStyle(.red)
                .accessibilityLabel("Error: \(message)")
        }
    }
}

extension View {
    /// Marks a row as having an error: a red outline, and a shake each time
    /// `shake` changes (unless the person has asked for less motion).
    func fieldError(_ invalid: Bool, shake: Int) -> some View {
        modifier(FieldErrorModifier(invalid: invalid, shake: shake))
    }
}

private struct FieldErrorModifier: ViewModifier {
    let invalid: Bool
    let shake: Int
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .overlay {
                if invalid {
                    RoundedRectangle(cornerRadius: 8).stroke(.red, lineWidth: 1.5).padding(-5)
                }
            }
            // Every row counts the shakes, but only a row with an error moves.
            .modifier(ShakeEffect(shakes: CGFloat(shake), amplitude: invalid && !reduceMotion ? 8 : 0))
            .animation(reduceMotion ? nil : .linear(duration: 0.4), value: shake)
    }
}
