# Inline form errors

When a save fails in the add-expense or settle-up form, the error will show next to the field that caused it, not at the bottom. The form will also scroll to that field, shake it and outline it in red. The web app will show a plain message in place of codes such as "no_amount". This applies to web, iOS and Android.

_Size: L · Areas: Frontend, Mobile, Tests · Risk: low_

**What changes**

- Errors show directly under the field that caused them, such as the amount, who paid or the split
- On Save, the form scrolls to the field with the problem, shakes it and outlines it in red
- The web app says "Enter an amount above zero.", not "no_amount", and never shows a raw code again
- The same behavior on web, iOS and Android

## What is wrong now

- **Web.** [expense-dialog.tsx](apps/web/src/components/expense-dialog.tsx) keeps one `error` string. It shows that string in `<ErrorNote>` at the bottom of the scroll area (line 313), below Date, Group and Notes. Empty amount gives `FormError('no_amount')` ([split-form.ts:206](apps/web/src/lib/split-form.ts)). That code is not in `MESSAGES` ([errors.ts](apps/web/src/lib/errors.ts)), and `codeMessage` returns the raw code. `no_payer` has the same problem.
- **iOS.** [ExpenseFormView.swift:179-181](apps/ios/OpenSplit/Views/ExpenseFormView.swift) shows the error as the last `Section` of the `Form`.
- **Android.** [Forms.kt:427](apps/android/app/src/main/java/io/opensplit/app/ui/screens/Forms.kt) shows `ErrorNote(error)` at the end of the `SheetScaffold` column.
- No client has field-level error style, scroll-to-field or a shake.

## Approach

Each client maps an error code to a **form field**. The form then shows the message at that field and brings the field into view. Errors that have no field (server errors such as `version_conflict` or `offline`) go to the **top** of the form, and the form scrolls to the top.

```mermaid
flowchart LR
  Save[Tap Save] --> Check[Client validation / server reply]
  Check -->|error code| Map[fieldFor code]
  Map -->|field| Show[Red outline + message under field]
  Show --> Scroll[Scroll field to center]
  Scroll --> Shake[Shake + focus + haptic]
  Map -->|no field| Top[Message at top of form, scroll to top]
```

### Code to field map (same in all three clients)

| Field | Codes |
|---|---|
| `description` | missing description (client check) |
| `amount` | `no_amount`, `bad_amount`, `too_many_decimals`, `negative_amount`, `unsafe_integer`, `unknown_currency` |
| `people` | `no_participants`, `not_a_member`, `not_a_friend`, `actor_not_in_expense`, "Choose a group, or the friends" (iOS/Android) |
| `payer` | `no_payer`, `paid_mismatch` |
| `split` | `sum_mismatch`, `percent_total`, `zero_weights`, `adjustment_exceeds_total`, `negative_share`, `unassigned_item`, `no_items` |
| none (top) | everything else |

### Error lifecycle

- Before the first Save, nothing is red. The live "Who owes what" hint stays as it is now.
- After a failed Save, field errors come **live** from the current validation result. The red state goes away as soon as the user fixes the value.
- A server error is kept until the next Save.
- The shake runs only on a Save tap. It does not run while the user types. It respects reduced motion (web `motion-safe:`, iOS `accessibilityReduceMotion`, Android animator scale).
- The same message must not show twice. When a field error is shown, the preview panel does not repeat it.

## Web

1. [errors.ts](apps/web/src/lib/errors.ts):
   - Add `no_amount: 'Enter an amount above zero.'`, `no_payer: 'Choose who paid.'`, `unsafe_integer: 'That amount is too large.'` and `unbalanced`.
   - Change the `codeMessage` fallback from the raw code to "Something went wrong. Try again." and add a `console.warn` for the unknown code. This also covers [receipt.tsx](apps/web/src/pages/receipt.tsx) and the outbox toasts in `layout.tsx`.
2. Add `fieldFor(code)` and the `FormField` type in [split-form.ts](apps/web/src/lib/split-form.ts), next to `FormError`.
3. [ui.tsx](apps/web/src/components/ui.tsx):
   - `Input`, `Select` and `Textarea` get an optional `invalid` prop. It sets `aria-invalid`, `ring-red-500` and `aria-describedby`.
   - Add a `FieldError` component: small red text with `role="alert"` and an `id`.
   - Add a `revealError(el)` helper:
     - `scrollIntoView({ block: 'center', behavior: 'smooth' })`.
     - Focus the first input in the element with `preventScroll`.
     - Restart a `shake` class (remove the class, force a reflow, then add it again).
4. [styles.css](apps/web/src/styles.css): add `@keyframes shake` and `--animate-shake` in `@theme`, so `motion-safe:animate-shake` works.
5. [expense-dialog.tsx](apps/web/src/components/expense-dialog.tsx):
   - Replace `error: string` with `attempted: boolean`, `serverError: string | null` and a `shakeKey` counter.
   - Wrap the description/amount row, `PaidBy`, `SplitEditor` and the people row in elements with refs keyed by `FormField`.
   - Show a `FieldError` under each one. Pass `invalid` to the amount, description and payer inputs.
   - In `save()`, on failure, set `attempted`, increment `shakeKey`, and call `revealError` on the field's ref in a `useEffect` after the render.
   - Move the server error banner to the top of the form. Remove the bottom `<ErrorNote>`.
   - In `PreviewPanel`, do not print `result.error` when the field shows it.
6. [settle-dialog.tsx](apps/web/src/components/settle-dialog.tsx): use the same pattern. Show "Choose two different people." under the from/to pickers. Show a server `bad_amount` error under the amount.

## iOS

1. [ErrorText.swift](apps/ios/OpenSplit/Core/ErrorText.swift): add `FormField` (enum) and `field(for code:)`, the same map as the web.
2. Add `Views/FieldErrorModifiers.swift`:
   - A `ShakeEffect: GeometryEffect`.
   - A `.fieldError(_ message: String?, shake: Int)` modifier that adds a red overlay border or red row tint, a red footnote and the shake.
3. [ExpenseFormView.swift](apps/ios/OpenSplit/Views/ExpenseFormView.swift):
   - Wrap the `Form` in a `ScrollViewReader`. Give each section an `.id(FormField)`.
   - Change `error: String?` to `fieldError: (FormField?, String)?` plus a `shakeCount`.
   - In `save()`, map the error. Then call `withAnimation { proxy.scrollTo(field, anchor: .center) }`, increment `shakeCount`, and move `@FocusState` to the amount or description field.
   - Add `.sensoryFeedback(.error, trigger: shakeCount)`.
   - Show the message in the section footer of that field, in red. Remove the bottom error `Section`. Show general errors in a top `Section`.
   - Recompute the field error live after the first failed Save, the same as the web.
4. [SettleUpView.swift](apps/ios/OpenSplit/Views/SettleUpView.swift): show the server error at the amount when the code maps to `amount`. Otherwise show it at the top.

## Android

1. [Text.kt](apps/android/app/src/main/java/io/opensplit/app/core/Text.kt): add the `FormField` enum and `fieldFor(code)`. For a `MoneyError`, read the code from `error.code.code`.
2. [Scaffolds.kt](apps/android/app/src/main/java/io/opensplit/app/ui/Scaffolds.kt): `SheetScaffold` gets an optional `scrollState: ScrollState = rememberScrollState()` parameter. The default keeps all other screens unchanged.
3. [Components.kt](apps/android/app/src/main/java/io/opensplit/app/ui/Components.kt):
   - `Panel` gets an optional `error: String?` parameter. It shows a red border and red footer text.
   - Add a `Modifier.shake(trigger: Int)` that uses an `Animatable` horizontal offset.
4. [Forms.kt](apps/android/app/src/main/java/io/opensplit/app/ui/screens/Forms.kt):
   - Give each panel (amount/description, With, Paid by, Split) a `BringIntoViewRequester`.
   - On a failed `save()`, set the field error and call `requester.bringIntoView()` in `scope.launch`.
   - Increment the shake trigger and call `LocalHapticFeedback.performHapticFeedback(...)`.
   - Move the general `ErrorNote` to the top. Apply the same pattern to `SettleUpSheet`.

## Tests

- [split-form.test.ts](apps/web/src/lib/split-form.test.ts): add `fieldFor` cases.
- Add a test that every `FormError` code and every money-core code has an entry in `MESSAGES`. This catches the next `no_amount` problem.
- Add a web e2e test in `apps/web/e2e`:
  1. Add an expense with a description and no amount, then tap Save.
  2. Check that the amount input has `aria-invalid="true"` and that "Enter an amount above zero." shows near the input.
- Build iOS (`xcodebuild`) and Android (`./gradlew assembleDebug`), and do a manual check on both.

## Note on work in progress

The open "Free open-source Splitwise" build claims these files. It now waits only on a GitHub push approval. Approval of this plan can queue behind it. The edits do not overlap with its open items (store products, receipt evaluation).

## Todos

- [ ] errors.ts: add no_amount, no_payer, unsafe_integer, unbalanced messages; codeMessage falls back to a generic message + console.warn instead of the raw code
- [ ] split-form.ts: add FormField type and fieldFor(code) map; unit tests for it, plus a test that every FormError and core MoneyError code has a MESSAGES entry
- [ ] ui.tsx: invalid prop on Input/Select/Textarea (aria-invalid, red ring, aria-describedby), FieldError component, revealError(el) helper (scrollIntoView center, focus preventScroll, restart shake); styles.css: @keyframes shake + --animate-shake
- [ ] expense-dialog.tsx: attempted/serverError/shakeKey state, field refs on description+amount row, people row, PaidBy, SplitEditor; inline FieldError per field; reveal on failed save; server errors at top; remove bottom ErrorNote; PreviewPanel does not repeat a field error
- [ ] settle-dialog.tsx: inline errors for same-person (under pickers) and amount codes; general errors at top
- [ ] Add Playwright test: Save with empty amount -> amount input aria-invalid and 'Enter an amount above zero.' next to it; run pnpm test and typecheck for apps/web
- [ ] iOS: FormField + field(for:) in ErrorText.swift; ShakeEffect + fieldError modifier; ExpenseFormView with ScrollViewReader ids, red footer per section, scrollTo + shake + focus + sensoryFeedback(.error); general errors at top; SettleUpView same; build with xcodebuild
- [ ] Android: FormField + fieldFor in Text.kt; SheetScaffold optional scrollState param; Panel error param (red border/footer) + Modifier.shake; Forms.kt BringIntoViewRequester per panel, bringIntoView + shake + haptic on failed save, general ErrorNote at top; SettleUpSheet same; ./gradlew assembleDebug
