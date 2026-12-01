# Feature parity checklist

This list records what Splitwise does, taken from a walk-through of the Splitwise
web app (secure.splitwise.com) on 2026-11-29, plus the Splitwise Pro feature list.
Every row is something OpenSplit must do, free, for everyone.

The walk-through was read-only, with one exception: one real cash settle-up was
recorded, with the account owner's approval, to see the settle-up flow end to end.

Legend: `[ ]` not built, `[x]` built and tested. "Better" notes are places where
OpenSplit plans a better UX than Splitwise. Items marked _(not checked)_ come from
public docs and still need a live check.

## 1. Navigation and dashboard

- [ ] Left navigation: Dashboard, Recent activity, filter by name, All expenses,
  Groups (+ add), Friends (+ add).
- [ ] Groups and friends settled for more than 30 days are hidden, with a
  "Show »" link.
- [ ] **Invite friends** box: email field and **Send invite**.
- [ ] Summary bar: **total balance**, **you owe**, **you are owed**.
- [ ] Two columns: **YOU OWE** and **YOU ARE OWED**, one row per person with the
  amount. Empty state: "You are not owed anything".
- [ ] Toggle **view as list** / **view chart** _(chart view not checked)_.
- [ ] Settled state replaces the columns: "You're all settled up. Awesome!" plus a
  hint to add an expense.
- [ ] Buttons on every main page: **Add an expense**, **Settle up**.
- Not copied: the "Get Splitwise Pro" ad panel and "Splitwise Pay" (payments need
  a money-transmitter license; OpenSplit uses payment links instead).

## 2. Add an expense

- [ ] **With you and:** people picker (friends; choosing a group fills its members).
- [ ] Description, currency, amount. Category icon next to the description opens
  the category picker _(category list not checked)_.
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

## 3. Settle up

- [ ] "Choose a payment method": **Record a cash payment**, **Venmo**, **PayPal**,
  with a note that the payment service's terms apply.
- [ ] Cash payment form: payer avatar → recipient avatar, "**You** paid
  **Name**" (both names are pickers), amount pre-filled with the full balance,
  date, image/notes, group, Cancel / Save.
- [ ] After save: the balance becomes zero, the dashboard shows the settled state,
  and the payment appears in Recent activity, the group, and All expenses.
- [ ] A payment is filed into the group that holds the debt. (Observed: the form
  showed "No group", but the saved payment appeared in the group where the
  balance came from.)
- Better: OpenSplit shows the group the payment goes to before save, shows the
  fewest payments, and adds deep links for Cash App, Revolut, UPI and Monzo with
  the amount filled in.

## 4. Recent activity

- [ ] Feed of events, newest first, with relative dates (Today, Yesterday,
  weekday, then "Nov 20") and **Show more** paging.
- [ ] Each event says who did what, in which group, and what it means for you:
  "You get back $X", "You owe $X", "You paid $X". Amounts can be in other
  currencies ("You owe EUR9.83").
- [ ] Event types seen:
  - expense added / updated (deleted is assumed)
  - payment recorded ("You paid X in “Group”")
  - member added to / removed from a group
  - all expenses in a group converted to one currency
  - "simplify debts" turned on in a group, with a "See how it works" link
- [ ] Unread state _(not checked)_.

## 5. All expenses

- [ ] "Your total balance" panel ("You are all settled up").
- [ ] Month sections; each row shows date, category icon, description, group
  name, who paid and the total, and your part ("you lent X $Y", "X lent you $Y",
  "not involved").
- [ ] Payments appear as rows ("A paid B $X in “Group”").
- [ ] Payments between other people show as "not involved".
- [ ] **Show more** paging.

## 6. Group page

- [ ] Header: group avatar, name, member count, Add an expense, Settle up.
- [ ] Month sections and **View printable summary**.
- [ ] Expense rows as in All expenses, with a delete icon on hover.
- [ ] **Expense detail** (expands inline):
  - receipt image or category icon, description, amount
  - "Added by X on date", **Edit expense**
  - one line per person: "A paid $X and owes $Y", "B owes $Y"
  - "Spending by category: Group :: Category" with a 3-month bar chart and
    "View more charts"
  - **Notes and comments** with a comment box and **Post**
- [ ] Right panel, five tabs:
  1. **Group balances:** "Simplify debts is ON/OFF" with help, each member
     "owes $X" / "gets back $X" / "settled up", "View details »".
  2. **Upcoming expenses:** recurring expenses; empty state "You have not added
     any recurring expenses yet".
  3. **Trends this month:** Total you paid for, Your total share, Payments made,
     Payments received, Total change in balance, "View full charts".
  4. **Whiteboard:** a free-text note for the group ("landlord's address,
     emergency contact info").
  5. **Settings:** Edit group settings, Hide items not involving me, Send a
     balance reminder, Export as spreadsheet.

### 6.1 Edit group settings

- [ ] Group name.
- [ ] Members: name and email, remove (×), "+ Add a person", tip to use an
  invite link.
- [ ] Group type (seen: Trip).
- [ ] Trip dates on/off (Splitwise: only in the mobile app).
- [ ] Advanced: **Simplify group debts?** switch.
- [ ] Cancel, **delete group**.
- [ ] Group cover image _(not checked)_.

## 7. Friend page

- [ ] "Your balance" panel.
- [ ] Friend name, email, and a status label (seen: "unsubscribed").
- [ ] Add an expense, Settle up.
- [ ] Shared expenses list; when settled: "You and X are all settled up" with
  **Show settled expenses**.
- [ ] Remind and remove friend _(not checked)_.

## 8. Account settings

- [ ] Change avatar.
- [ ] Name, email, phone number (with "Confirm your phone number").
- [ ] Default currency for new expenses: about 160 currencies, including BTC.
- [ ] Time zone (full list).
- [ ] Language: English, Deutsch, Español, Français, Bahasa Indonesia, Italiano,
  日本語, Nederlands, Polski, Português (Brasil), Português (Portugal), Svenska,
  ภาษาไทย, and an emoji "language".
- [ ] Connect a Google account.
- [ ] Notifications (email), each on/off:
  - Groups and friends: added to a group; added as a friend.
  - Expenses: expense added; edited/deleted; commented on; expense due;
    someone pays me.
  - News: monthly activity summary; major news; tips.
- [ ] Privacy & security: Your apps, Recent visits, Log out on all devices,
  Manage your blocklist, "Allow Splitwise to suggest me as a friend".
- [ ] Advanced: Undelete group, Merge with another account, Close your account.
- Differs on purpose: no password field (see section 10).

## 9. Splitwise Pro features (free in OpenSplit)

From the Splitwise Pro page and help center (2026). Not live-checked, because
the account is not on Pro.

- [ ] Unlimited expenses (Splitwise free: 4 a day).
- [ ] No ads.
- [ ] Receipt scanning. **Receipt credits (3 free, then $20 once for 100) or own
  AI key**, because each scan has a real AI cost. Credits can be shared with a
  group (off by default).
- [ ] Itemization from a scanned receipt (credits or own key). Typing an itemized
  split by hand and claiming items stay free.
- [ ] OpenSplit extra: everyone claims their own items live on their own phone,
  shared dishes, paint mode, assign in words (free on a receipt already read).
- [ ] Currency conversion (a group-wide "convert all expenses to one currency"
  action was seen in Recent activity).
- [ ] Charts and graphs ("View full charts", "View more charts").
- [ ] Expense search.
- [ ] Default split settings for a group.
- [ ] JSON backup (and OpenSplit adds restore).
- [ ] Transaction import (OpenSplit: CSV/OFX/QFX file import, because bank sync
  through Plaid costs money).

## 10. Sign-in (OpenSplit differs on purpose)

Splitwise offers email and password, Google and Apple. OpenSplit offers **only
Apple, Google and passkeys**, and never stores a password. An emailed code only
confirms the creation or recovery of a passkey.

## 11. Still to check

- Category list and icons.
- Dashboard chart view and the full charts page.
- Expense delete and restore, and the edit history.
- Group cover image, invite link flow, "Send a balance reminder" email.
- The mobile apps (trip dates, receipt scanning, push notifications).
