import Foundation

/// Plain-language text for the API's error codes (the same text as
/// apps/web/src/lib/errors.ts).
enum ErrorText {
    private static let messages: [String: String] = [
        "offline": "You seem to be offline. Check your connection and try again.",
        "purchase_other_account": "This purchase belongs to another OpenSplit account.",
        "bad_signature": "The purchase could not be checked.",
        "unknown_product": "That is not an OpenSplit purchase.",
        "wrong_app": "That is not an OpenSplit purchase.",
        "wrong_environment": "That purchase was made in a test store.",
        "unauthorized": "Please sign in again.",
        "not_found": "That no longer exists, or you do not have access to it.",
        "bad_request": "Something in the form is not right.",
        "bad_email": "That email address does not look right.",
        "code_invalid": "That code is wrong or has expired. Ask for a new one.",
        "too_many_codes": "Too many codes were sent. Wait a while and try again.",
        "code_cooldown": "A code was just sent. Check your email, or wait a minute for a new one.",
        "passkey_invalid": "The passkey could not be checked. Try again.",
        "passkey_unknown": "This passkey is not known here. Create an account or use another sign-in method.",
        "passkey_exists": "That passkey is already saved.",
        "challenge_invalid": "This took too long. Start again with a new code.",
        "state_invalid": "This sign-in took too long. Start again.",
        "link_required": "This email belongs to an account that only signs in with Apple or Google.",
        "email_taken": "An account already uses that email.",
        "email_unavailable": "That email cannot be used.",
        "turnstile_required": "Create your account with Apple or Google in the app, or with a passkey on opensplit.io.",
        "not_a_friend": "You can only add your friends here.",
        "not_a_member": "Everyone in a group expense must be in the group.",
        "actor_not_in_expense": "You must be part of an expense outside a group.",
        "not_settled": "Settle up first. This person still has a balance.",
        "nothing_owed": "This friend does not owe you anything.",
        "no_email": "This friend has no email address yet.",
        "reminded_recently": "You already sent a reminder today.",
        "version_conflict": "Someone else changed this at the same time. Your view is now up to date: check it and save again.",
        "deleted": "This expense was deleted.",
        "duplicate_user": "The same person is in there twice.",
        "receipt_saved": "This receipt is already saved as an expense.",
        "no_image": "Add a photo of the receipt first.",
        "not_a_receipt": "That photo does not look like a receipt. Try a sharper photo, or type the items.",
        "unassigned_items": "Some items have nobody yet. Claim them, or use “Split the rest evenly”.",
        "credits_required": "You are out of receipt scans. Type the items (always free), or top up in Account.",
        "needs_key": "This server has no AI key. You can still type the items.",
        "purchase_pending": "The payment is still pending. Your credits arrive when it goes through.",
        "ai_failed": "The AI could not read this. Try again, or type the items.",
        "image_too_large": "That photo is too large.",
        "invite_invalid": "This invite link is no longer valid.",
        // Money core codes
        "bad_amount": "Enter an amount above zero.",
        "too_many_decimals": "That currency does not use that many decimals.",
        "unknown_currency": "That currency is not supported.",
        "negative_amount": "Amounts cannot be negative here.",
        "no_participants": "Choose at least one person to split with.",
        "sum_mismatch": "The amounts do not add up to the total.",
        "percent_total": "The percentages must add up to 100%.",
        "zero_weights": "Give at least one person a share.",
        "adjustment_exceeds_total": "The adjustments are larger than the total.",
        "negative_share": "A discount makes someone’s share negative.",
        "unassigned_item": "Every item needs at least one person.",
        "paid_mismatch": "What people paid must add up to the total.",
        "bad_date": "That date does not exist.",
        "unsafe_integer": "That amount is too large.",
        "unbalanced": "The amounts do not balance. Check the split and who paid.",
    ]

    /// The part of the expense form an error belongs to, so it can be shown
    /// there (the same map as `fieldFor` in apps/web/src/lib/split-form.ts).
    enum FormField: String {
        case people, description, amount, payer, split
    }

    private static let fields: [String: FormField] = [
        "bad_amount": .amount,
        "too_many_decimals": .amount,
        "negative_amount": .amount,
        "unsafe_integer": .amount,
        "unknown_currency": .amount,
        "no_participants": .people,
        "not_a_member": .people,
        "not_a_friend": .people,
        "actor_not_in_expense": .people,
        "paid_mismatch": .payer,
        "sum_mismatch": .split,
        "percent_total": .split,
        "zero_weights": .split,
        "adjustment_exceeds_total": .split,
        "negative_share": .split,
        "unassigned_item": .split,
    ]

    /// The error code inside an API or money error, if it has one.
    static func code(of error: Error) -> String? {
        if let api = error as? APIError { return api.code }
        if let money = error as? MoneyErrorLike { return money.codeString }
        return nil
    }

    /// Which field an error belongs to, or nil for errors about the whole form.
    static func field(for error: Error) -> FormField? {
        code(of: error).flatMap { fields[$0] }
    }

    static func message(code: String, status: Int = 400) -> String {
        messages[code] ?? (status >= 500 ? "Something went wrong on our side. Try again." : "Something went wrong. Try again.")
    }

    static func message(for error: Error) -> String {
        if let api = error as? APIError { return message(code: api.code, status: api.status) }
        if let money = error as? MoneyErrorLike { return message(code: money.codeString) }
        return error.localizedDescription
    }
}

/// Lets ErrorText read MoneyCore errors without the views importing MoneyCore.
protocol MoneyErrorLike { var codeString: String { get } }
