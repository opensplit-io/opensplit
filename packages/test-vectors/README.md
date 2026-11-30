# OpenSplit money-math test vectors

These JSON files are the contract for OpenSplit's money math. The TypeScript
code in `packages/core` runs them with Vitest. The Swift port (iOS) and the
Kotlin port (Android) must run the same files and get the same results, cent
for cent. If a port disagrees with a vector, the port is wrong.

Do not edit an expected value to make a port pass. If a rule must change,
change it here first, with a note in the commit, then change every port.

## Rules every port must follow

1. **Integers only.** Every amount is an integer in the currency's minor unit
   (cents for USD, yen for JPY, fils for KWD, satoshi for BTC). No floating
   point anywhere in money math. Intermediate products use 64-bit or big
   integers.
2. **Exponents.** Most currencies have 2 decimals. Exponent 0: BIF BYR CLP DJF
   GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF. Exponent 3: BHD IQD JOD
   KWD LYD OMR TND. BTC has 8.
3. **Parsing amounts.** Input is a plain decimal string: optional `-`, digits,
   optional `.` and digits. Surrounding spaces are trimmed. No thousands
   separators, no symbols, no leading or trailing dot. More decimals than the
   currency allows is the error `too_many_decimals`, never a silent round.
4. **Percentages and shares** are decimal strings with at most 4 decimals,
   scaled to integers (`"33.3333"` becomes `333333`).
5. **Largest remainder.** To split `T` by weights `w`, every part gets
   `floor(T * w_i / sum(w))`. The leftover units go one at a time to the parts
   with the largest remainder `(T * w_i) mod sum(w)`. Ties go to the lower
   index. A negative `T` is split as `|T|` and each part is negated.
6. **Percent of an amount** (`percentOf`, used for "tax 8.875%") rounds half
   away from zero.
7. **Itemized split.** Each item is split between its claims by weight (default
   weight `1`). Then each extra, in the given order, is split in proportion to
   each person's item subtotal (not their running total). A discount is a
   negative extra. People are ordered by their first claim.
8. **Reimbursement** is an equal split with every paid and owed amount negated.
   The expense total is negative.
9. **Expense lines** are ordered: the split's people first (in split order),
   then payers who are not in the split (in payer order). A line whose paid and
   owed are both zero is left out. `net = paid - owed`. For every expense,
   `sum(net) = 0`.
10. **Balances** are sorted by currency, then by user id (plain byte order).
    Zero balances are left out.
11. **Simplify debts** runs per currency, currencies in sorted order. Repeat:
    pick the debtor with the largest debt and the creditor with the largest
    credit (ties: the smaller user id), transfer the smaller of the two, until
    nobody is left.
12. **Pairwise debts** (simplify OFF): for each expense, every debtor's debt is
    split across that expense's creditors by largest remainder, weighted by
    each creditor's net. Pairs are netted and sorted by currency, `from`, `to`.
13. **Monthly and yearly repeats** keep the start day and clamp to the last day
    of a shorter month. A repeat from Jan 31 goes Feb 28, Mar 31, Apr 30.
14. **CSV** follows RFC 4180 with CRLF line ends. A text field that starts with
    `=`, `+`, `-`, `@`, tab or CR gets a leading `'` (formula injection guard).
    Amount columns are never prefixed.

## Files

| File | What it checks |
| --- | --- |
| `vectors/money.json` | parsing, formatting, `percentOf` |
| `vectors/allocate.json` | largest-remainder allocation |
| `vectors/expenses.json` | every split type, multiple payers, errors |
| `vectors/itemized.json` | itemized per-person breakdown (items, each extra) |
| `vectors/balances.json` | net balances, pairwise debts, simplify debts |
| `vectors/recurrence.json` | repeat dates |
| `vectors/csv.json` | CSV quoting and export |

A case either has `expect` (the result) or `error` (an error code from
`packages/core/src/errors.ts`). Amounts in `expect` are minor units; amounts in
inputs are decimal strings, exactly as a user would type them.
