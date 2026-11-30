# Feature parity checklist

This list records what Splitwise does, taken from a read-only walk-through of the
Splitwise web app (secure.splitwise.com) on 2026-11-29, plus the Splitwise Pro
feature list. Every row is something OpenSplit must do, free, for everyone.

Status: **partial**. The walk-through stopped when the browser connection dropped.
Sections marked _(not yet checked)_ come from the plan and public docs, and still
need a live check.

Legend: `[ ]` not built, `[x]` built and tested. "Better" notes are places where
OpenSplit plans a better UX than Splitwise.

## 1. Dashboard (checked)

- [ ] Summary bar: **total balance**, **you owe**, **you are owed**.
- [ ] Two columns: **YOU OWE** (people you owe, with amount) and **YOU ARE OWED**.
  Empty state: "You are not owed anything".
- [ ] Toggle **view as list** / **view chart**.
- [ ] Buttons: **Add an expense**, **Settle up**.
- [ ] Left navigation: Dashboard, Recent activity, filter by name, All expenses,
  Groups (+ add), Friends (+ add).
- [ ] Groups and friends settled for more than 30 days are hidden, with a
  "Show »" link.
- [ ] **Invite friends** box: email field and **Send invite**.
- Not copied: the "Get Splitwise Pro" ad panel and "Splitwise Pay" (payments need
  a money-transmitter license; OpenSplit uses payment links instead).

## 2. Add an expense (checked)

- [ ] **With you and:** people picker (friends; choosing a group fills its members).
- [ ] Description, currency, amount. Category icon next to the description
  (the receipt icon opens the category picker _(category list not yet checked)_).
- [ ] Sentence summary: "Paid by **you** and split **equally**." with a live
  preview: "($X/person)" or "(You owe nothing)".
- [ ] **Date** picker (calendar).
  - [ ] **Repeats:** Just this once, Weekly, Fortnightly, Monthly, Yearly.
  - [ ] **Reminder:** No reminder, On the day of, 1 day early, 3 days early,
    5 days early, 1 week early, 2 weeks early.
- [ ] **Add image/notes:** attach an image or a PDF, and free-text notes.
- [ ] **Group** picker: "Non-group expenses" or one group.
- [ ] Cancel / Save.

### 2.1 Paid by

- [ ] One payer (any member).
- [ ] **Multiple people:** an amount for each payer.
- [ ] Checkbox **"Each person paid for their own share"**.

### 2.2 Split options

Three modes at the top:

- [ ] **Split the expense**
- [ ] **You owe the full amount**
- [ ] **They owe the full amount**

Seven split types:

| Icon | Split type | Behavior |
| --- | --- | --- |
| `=` | Split equally | A checkbox per person; split between the checked people |
| `1.23` | Exact amounts | An amount per person; shows the remaining amount |
| `%` | Percentages | A percent per person; TOTAL row with "% left" |
| shares | Shares | A share count per person (default 1); shows each "Total share: $X" |
| `+/-` | Adjustment | "+$" per person on top of an equal split |
| receipt | **Reimbursement** | "Each person gets back": a checkbox per person |
| list | **Itemized** | Item rows (description, amount, who had it), Subtotal, **+ Tax** (%), **+ Tip** (%), Grand total, per-person totals |

- [ ] All seven types, with the same math (see `packages/test-vectors`).
- Better: Splitwise opens the itemized split as a bare full-screen panel. OpenSplit
  puts it inline, fills it from a scanned receipt, and shows a "remaining to
  assign" bar for exact, percent and share splits.

## 3. Settle up (partly checked)

- [ ] "Choose a payment method": **Record a cash payment**, **Venmo**, **PayPal**.
- [ ] Disclaimer that the payment service's terms apply.
- [ ] Cash payment form _(not yet checked: payer, recipient, amount, date, group, note)_.
- Better: OpenSplit shows the fewest payments, and adds deep links for Cash App,
  Revolut, UPI and Monzo, with the amount filled in.

## 4. Not yet checked live

These come from the plan and Splitwise's public docs. Each needs a live check.

- [ ] Recent activity feed (unread state, comments, payments, edits, deletes).
- [ ] All expenses list (filters, export).
- [ ] Expense detail: comments, edit history, delete and restore.
- [ ] Group page: balances, members, simplify debts switch, whiteboard, group
  type (home, trip, couple, other), cover image, invite link, leave and delete
  rules, CSV export.
- [ ] Friend page: balance, shared expenses, remind, remove (only when settled).
- [ ] Account settings: name, email, phone, avatar, default currency, time zone,
  language.
- [ ] Notification settings (email and push for each event).
- [ ] Category list (Splitwise category tree).
- [ ] Currency list (100+).

## 5. Splitwise Pro features (free in OpenSplit)

From the Splitwise Pro page and help center (2026). Not live-checked, because
the account is not on Pro.

- [ ] Unlimited expenses (Splitwise free: 4 a day).
- [ ] No ads.
- [ ] Receipt scanning.
- [ ] Itemization from a scanned receipt.
- [ ] Currency conversion.
- [ ] Charts and graphs.
- [ ] Expense search.
- [ ] Default split settings for a group.
- [ ] JSON backup (and OpenSplit adds restore).
- [ ] Transaction import (OpenSplit: CSV/OFX/QFX file import, because bank sync
  through Plaid costs money).

## 6. Sign-in (OpenSplit differs on purpose)

Splitwise offers email and password, Google and Apple. OpenSplit offers **only
Apple, Google and passkeys**, and never stores a password. An emailed code only
confirms the creation or recovery of a passkey.
