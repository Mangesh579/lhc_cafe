# Item discounts and the bill discount (design, branch discount-design)

Status: **built on branch item-discounts (2026-12-27), migration 079_item_discounts.sql.** Written 2026-12-27 on branch
discount-design; the owner approved the build with the answers in section 7, and the accountant's four answers of 2026-12-27
((a), (b), Q6, Q7) are in docs/ird/accountant-answers.md. Where an answer differs from the text below, the answer wins:
the bill discount may be an amount as well as a percent (Q5), and the staff limit applies to the bill discount as a
percent of the bill as well as to an item (Q3).

The ask: when a bill is paid from Active Orders, give a discount on any single item, and also, as today, a discount on
the whole bill, on the same screen. Every discount keeps who, when and why, and shows in the Order Log, the reports and
the exports.

---

## 1. How the bill discount works today

### 1.1 Where it is given and stored

| What | Where |
|---|---|
| The screen | Active Orders > Pay (artifacts/lhc-cafe/src/pages/orders.tsx): "Additional Staff Discount %" (0 to 100), "Reward item (loyalty)" (one unit of a chosen line free), and "Reason (optional)". |
| The call | Before the payment, the dialog calls `PATCH /orders/:id/discount` with `discountPercent`, `rewardItemId`, `comment`; then `PATCH /orders/:id/payment`. Two calls, two transactions. |
| The arithmetic | `billDiscount(base, pct, rewardPrice)` in lib/payments.ts: the reward unit comes off first, then the % on the rest; `total = round2((base - reward) x (1 - pct/100))`, `discount = base - total`. |
| Storage | **Only totals.** `orders.discount_amount` (the sum of every discount ever given on the bill) and `orders.total_amount` lowered by it (pre-VAT). The reason is appended as text to `orders.notes` ("Staff discount: 10% — loyal customer", "Loyalty reward: 1 x Latte (Rs. 250.00)"). Who and when exist only in the activity log line ("Gave a discount on order #... 10% staff discount, Rs 120 off (loyal customer)"). |
| Lines | `order_items.subtotal` stays the gross (quantity x menu price). No line knows its share of the discount. |
| Other discounts in the same column | Event rewards (routes/events.ts, a free item claimed on an open bill, "Event reward (claim #n ...)") add to `discount_amount` too, and their void takes it back off. `POST /orders` accepts a `discountAmount` (any POS Add holder, no reason, no limit); no screen sends it today. |

### 1.2 Who may give it today

There is **no discount permission**. `PATCH /orders/:id/discount` needs only Change on "POS and Active Orders"
(lib/access.ts: `c("pos")`), held by default by the **admin, supervisor, staff, head chef and head barista**. Any of them
can give any percentage up to 100% (a Rs 0 bill) with the reason optional. No limit, no approval.

> This differs from the owner's brief ("the same roles that can give a bill discount today (admin and supervisor)").
> See question Q1.

### 1.3 How it flows

| Place | What happens to the discount today |
|---|---|
| Printed bill (pre-bill and paid bill, orders.tsx) | Lines at gross; totals show "Subtotal", "Loyalty discount" (any earlier discount, whatever it was) and "Staff discount (n%)" with the reason in italics. |
| KOT (lib/kot.ts) | Never shows a discount. With prices on it shows each line's gross and "Bill so far" (`total_amount`, already discounted). |
| VAT (lib/salesVat.ts, step 5e) | On the bill after every discount: `taxable = total_amount`, `vat = round2h(taxable x rate)`, once per invoice, frozen at payment with the TI number. |
| Tax invoice (lib/taxInvoice.ts) | Numbered lines at gross, one "Discount" line, Taxable amount, VAT, Total, amount in words. |
| Ledger posting (lib/postingRules.ts saleEntry) | Credits 4000/4010 with the **gross** of the lines by Food/Beverage, debits **4950 Discounts allowed** with `gross - pre-VAT total`, credits 2200 with the VAT. So the discount posts by itself from the totals; nothing reads the reason. |
| Reports | P&L: Gross sales, less Discounts (4950), less Sales returns. Sales register / Schedule 6 Sales Book (lib/reports/irdRegisters.ts): "Discount" column = `orders.discount_amount`, already off the taxable. Order Log: a Discount column (screen, CSV, Excel, PDF). Order profit: net sales after discount. Dashboard top items and item reports: **gross** line values (the discount is ignored per item). Operating costs (lib/opcosting.ts): revenue = total - VAT. |
| NC (complimentary) bills | Choosing NC at payment sets `discount_amount = 0`, `total_amount = ingredient cost`, no VAT: a discount and NC never coexist. |
| Hotel breakfast to Sulimha | Fixed Rs 800 x breakfasts, `discount_amount = 0`; the lines are re-priced to share the total (`allocateTotal`, lib/stayRules.ts). |
| Loyalty points (lib/receivableRules.ts loyaltyBasis) | On the pre-VAT amount paid: `(total - vat) x paid / total`. Already net of every discount. |
| Credit sales and receipts | The invoice total is after the discount; receipts allocate to it. Nothing discount-specific. |
| Item-wise credit notes (receivableRules.ts buildCreditNote) | One **uniform factor** per bill: `pre-VAT total / sum of line gross`. A credited line is worth `qty x unit price x factor`; VAT at the bill's own VAT / pre-VAT ratio. |
| Cancel a paid bill, corrections | A full or typed-amount credit (`order_corrections`), capped by the bill. The discount is inside the total. |
| Wrong customer (re-issue) | routes/receivables.ts copies `discount_amount` and `total_amount` to the new invoice. |
| Removing items, cancelling a KOT | Refused while `discount_amount > 0` ("This bill already has a discount ... Remove items before giving the discount."). |
| Table change (merge) | Adds the source's `discount_amount` to the target's. |
| Payment when VAT is off | `PATCH /payment` **takes the screen's `finalTotal`** when VAT is not in force (orders.ts, `billTotal = finalTotal ?? total_amount`). The server does not recompute the total. |

### 1.4 Weak points found (they shape the design)

1. The discount and the payment are two calls; a failure between them leaves an unpaid bill already discounted.
2. No row keeps who gave a discount, when, by what rule, or why; the reason is optional and lives in free text.
3. With VAT off, the server trusts the till's `finalTotal`.
4. Per-line value after discount is unknown, so item reports are gross and credit notes use one factor for the bill.

---

## 2. What has to change (the exact places)

| File | Change |
|---|---|
| lib/db/src/schema/orders.ts | New table `order_discounts`; on `order_items`: `item_discount`, `bill_discount_share`, `net_amount`. |
| db/migrations/079_item_discounts.sql | The table, columns, checks, triggers, the setting (section 4). |
| db/roles/app_role.sql | `order_discounts` insert-only for the app role (protected tables 28 -> 29). |
| api-server lib/payments.ts | New pure `applyDiscounts(lines, itemDiscounts, billAmounts, billPct)` -> per-line item discount, bill share, net, the totals; `billDiscount` kept and reused for the bill part. Largest-remainder allocation (section 3.3). |
| api-server routes/orders.ts `PATCH /orders/:id/payment` | Accepts `discounts: { items: [{ orderItemId, method, value, reason }], bill: { percent, reason } | null }`; checks the permission and the limit; writes the rows, the line columns and the order totals **in the payment's transaction**; recomputes the total on the server (VAT on or off) and refuses a till total that differs (409 "The bill changed. Open it again."). |
| routes/orders.ts `PATCH /orders/:id/discount` | Kept for older tills (speed rule: old routes stay). Writes `order_discounts` rows for what it gives (the reward as an item row, the % as a bill row) and takes a % without a reason, as the older dialog's optional box allowed; the row then says "No reason given (older till)" (owner, 2026-12-28). |
| routes/orders.ts `POST /orders` | A `discountAmount` above 0 is refused ("Give discounts when the bill is paid"); no screen sends it. |
| routes/orders.ts item remove, KOT cancel, table merge | Item remove and KOT cancel keep refusing while a discount row is active on the bill. Merge moves the source's active rows by a reversing row on the source and a copy on the target ("Moved from order #n"). |
| routes/orders.ts NC at payment | Refuses discounts sent together with NC; an open bill's reward or event rows are reversed ("Bill made complimentary") as `discount_amount = 0` does today. |
| routes/orders.ts breakfast to Sulimha | Refuses item or bill discounts (the price is fixed). |
| routes/events.ts | An event reward writes a bill row (source `event_reward`); its void writes the reversing row. |
| routes/orders.ts `getOrderWithItems`, `buildOrderList` | Return each line's `itemDiscount`, `billDiscountShare`, `netAmount` and the bill's `discounts` (rows with who, when, why). Old fields unchanged. |
| lib/receivableRules.ts `buildCreditNote` | A line with `net_amount` credits at its own net per unit (`net_amount / quantity`); older lines keep the factor. VAT ratio unchanged. |
| routes/receivables.ts (Wrong customer) | Copies the line columns and the rows ("Re-issued from <invoice>", original who/when kept in the text). |
| lib/access.ts | New action `pos_item_discount` "Give item discounts" on area `pos` (section 3.6); `since` date; the route map entry for any new route. |
| A settings row | `ledger_settings.item_discount_staff_limit_pct` (NULL = off), edited with the other sales settings by the admin; ledger_settings already has row history. |
| lhc-cafe pages/orders.tsx | Pay dialog: per line "Discount" (amount or %, reason), the bill % with a required reason, live totals from the same arithmetic; the printed bill (section 3.7). |
| lhc-cafe lib/taxInvoice.ts | Lines with gross, discount, net (section 3.7). |
| lhc-cafe pages/order-log.tsx, lib/cafeReprint.ts | Discounts per line and the "Discounts" list on a bill; exports' new columns. |
| api-server lib/reports/* , routes/dashboard.ts | The Discounts report; item sales net columns (section 3.8). |
| docs/guides/orders-take-payment.md (+ a new guide "Give a discount on one item") | Steps, names and keys (helpGuides.test.ts checks them). |
| docs/ird/schema-overview.md, owner-fill-in.md section 8, pack-claims, db-role.md | The new table, insert-only, and the counts 29 / 32. |

Not touched: lib/postingRules.ts (the 4950 line already equals gross minus pre-VAT total), the Sales register's Discount
column (it reads `orders.discount_amount`, which stays the sum of all discounts), loyalty points, receipts, settlements,
the cash drawer, VAT return.

---

## 3. The proposal

### 3.1 How a discount is stored

**One insert-only table, `order_discounts`**, one row per discount given:

| Column | Meaning |
|---|---|
| id | serial |
| order_id | the bill |
| order_item_id | the line for an item discount; NULL for a bill discount |
| scope | `item` or `bill` (check: `item` has a line, `bill` has none) |
| source | `staff` (given at the till), `loyalty_reward`, `event_reward`, `legacy` (section 6) |
| method | `amount` or `percent` |
| value | what was typed: rupees, or the percentage |
| amount | the rupees it took off, to the paisa, >= 0 (a reversing row repeats the amount it reverses) |
| reason | required, 1 to 300 characters |
| reverses_id | set on a reversing row (merge, NC, event void, older route undo); NULL otherwise |
| created_by, created_at | who and when (UTC) |

Frozen on each line at payment (`order_items`, all NULL or 0 on older bills):

- `item_discount` numeric(12,2) NOT NULL DEFAULT 0: the active item rows of the line;
- `bill_discount_share` numeric(12,2): the line's part of the bill discount;
- `net_amount` numeric(12,2): `subtotal - item_discount - bill_discount_share`, pre-VAT (a check keeps them equal).

`orders.discount_amount` and `orders.total_amount` keep exactly their meaning (all discounts; pre-VAT after them), so
every reader in 1.3 works unchanged.

Why insert-only rather than editable rows with a row history: a discount is part of a tax invoice once paid, and paid
invoices are immutable here; before payment, staff discounts are not saved at all (they travel with the payment, 3.4),
so the only rows that ever need undoing are rewards and moves, which a reversing row records honestly. It is the pattern
the hotel folio (`hotel_folio_lines`) and purchase-bill corrections already use.

**Rejected:**
- *Columns only on `order_items` (amount, reason, by, at).* No room for the bill discount's who and why, the history of a
  reward undone, or two discounts on one line; the owner wants every discount kept.
- *Only `orders.notes` text, as today.* Not reportable, reason optional, no who.
- *Changing `order_items.subtotal` to the net.* Every report, the posting (gross to 4000/4010, discount to 4950) and the
  credit notes read it as gross; the P&L would lose its Discounts line.
- *Saving discounts on the open bill as they are typed.* Two writes, half-states (today's weak point 1) and a reversal
  row every time staff change their mind.

### 3.2 How item discounts and the bill discount combine

The accountant's answer (b): **item discounts first, then the bill discount on the rest.**

1. Each line's gross `g = quantity x unit price` (the line's `subtotal`).
2. Item discounts on the line: an amount (Rs, at most the line's gross) or a percent (0 to 100 of the line's gross),
   `item = round2h(g x pct / 100)`. One staff item discount per line per payment; the loyalty reward unit is an item
   discount too (source `loyalty_reward`, the unit price), so a line may carry the reward and a staff discount, together
   never more than the line. `r = g - item`.
3. Bill-level amounts already on the bill (event rewards, `legacy`) come off next, then the bill %: on `R = sum of r`
   minus those amounts, with today's `billDiscount` arithmetic, so a bill **without** item discounts comes to the same
   total to the paisa as today (a regression test, 7.1).
4. The bill-level total `D` is shared over the lines in proportion to `r` (3.3). `net = r - share`.
5. `taxable = sum of net = total_amount`; `VAT = round2h(taxable x rate)` once per invoice, as 5e; total = taxable + VAT.

The item discount is for the whole line. To discount one unit of three, type an amount (the screen says so).

**Rejected:**
- *Bill discount on the gross, item discounts after.* Against the accountant's answer, and discounts the same rupee twice.
- *Bill discount only on lines without an item discount.* Not what the accountant answered; harder to explain at the till.
- *Bill % shared by gross instead of net.* A fully discounted line would receive a share and go negative.

### 3.3 Rounding: the lines add up to the paisa

Everything in paisa (integers) inside the function:

- item percent: `round half away from zero` (the existing `round2h`);
- the bill total `D` as today (`billDiscount`);
- allocation by **largest remainder**: each line's exact share `D x r / R` in paisa, floored; the paisa still missing go
  one each to the lines with the largest remainders, ties to the lower line id (the same bill always gives the same split);
  a line with `r = 0` gets nothing; when `R = 0` there is nothing to share;
- checks in the function and in the database: every `net >= 0`; `sum(net) = total_amount`;
  `sum(item_discount + bill_discount_share) = discount_amount`.

VAT stays one figure per invoice (5e): the invoice shows the line's net, and VAT once on the taxable total.

**Rejected:** *last line takes the remainder* (`allocateTotal`, used for breakfast): simpler but can push a small last
line negative or give it an odd share; *VAT per line*: the sum of rounded line VATs can differ from 13% of the total by
paisa, against the 5e rule "once per invoice".

### 3.4 One call, server-computed

The Pay dialog sends the discounts with the payment (`PATCH /orders/:id/payment`, field `discounts`). In the payment's
transaction, with the bill locked: check the rules and permission, write the rows, freeze the line columns, set
`discount_amount` / `total_amount`, then VAT, invoice numbers, payment parts and loyalty exactly as now. The server always
computes the total itself (VAT on or off); the till's `finalTotal`, when sent, must agree within half a paisa or the
payment is refused with "The bill changed. Open it again." (fixes weak points 1 and 3 for new tills). An older till
keeps working through `PATCH /discount` + `PATCH /payment` (bill discount only, no reason needed there; proved for cash, split,
credit, NC, the room charge and the breakfast, VAT off and on, by __tests__/oldTillPay.test.ts).

### 3.5 VAT and the invoice

The accountant's answer (a): a discount may be shown on one item's line, and VAT is charged on the discounted amount.
While VAT is in force: taxable = sum of the lines' net; VAT on it, once; abbreviated or full invoice as today. While VAT
is off (PAN bills): the same numbers without VAT.

### 3.6 Permission, limit and reason

- **New page action "Give item discounts"** (`pos_item_discount`, area "POS and Active Orders"), default: **the admin and
  the supervisor**, as the owner asked. Like every Build 11 action: ticked in a bundle, hidden on the till without it, the
  server checks it (`can`), a custom bundle gets it only when ticked.
- **Staff limit** (`item_discount_staff_limit_pct`, a setting, **off** by default): when set (say 10), a login without the
  action may give an item discount of at most that percent of the line (an amount counts by its percent of the line);
  more is refused: "Up to 10% without the permission "Give item discounts". Ask a supervisor." With the setting off,
  only holders give item discounts. Holders have no limit (up to the line's gross).
- **Reason always required**, for item and for bill discounts (the owner: every discount keeps why). Quick picks on the
  screen (Loyal customer, Complaint, Staff, Manager's guest, Other with words), sent as text.
- **The bill discount's permission: changed from the owner's default, for a reason.** Today the bill discount needs
  only POS Change, so the staff, head chef and head barista give it too (1.2). Narrowing it silently would stop the
  cashiers who discount today. The build adds a second action "Give bill discounts" (`pos_bill_discount`) **given by
  default to everyone who can today** (admin, supervisor, staff, head chef, head barista), so nothing changes on the day;
  the owner can then untick roles in Users > Page access, or answer Q1 "admin and supervisor only" and the build sets
  that default instead. The loyalty reward item and event rewards stay with POS Change (they are a member's right, not a
  staff decision).

**Rejected:** *one action for both kinds* (cannot give staff the bill % without item discounts, or the reverse);
*a rupee limit* (a Rs 100 limit is large on tea, small on a group bill; a percent follows the line); *approval by a
supervisor's PIN at the till* (no PIN feature exists; the action plus the limit covers it with far less).

### 3.7 What prints and shows

| Where | Shows |
|---|---|
| Pay dialog | Each line with a "Discount" button: amount or %, reason; the line shows gross struck through and the net. Below: "Bill discount %" and reason. Totals: Items, Item discounts, Bill discount (n%), (VAT), Total. A greyed button says why ("Needs permission: Give item discounts"). |
| Printed bill (PAN bill, pre-bill) | As simple as today: each line at gross; a discounted line gets one small line under it, "Discount −Rs. 50". Totals: Subtotal, Item discounts, Bill discount (n%), Total. No reasons or names printed (they are for the books, not the guest). |
| Tax invoice (VAT on) | Each numbered line: quantity x item, **gross, discount, net** (discount = item discount + its bill share; a line with none shows 0.00). Then Taxable amount (= sum of net), VAT, Total, in words. The separate "Discount" total line goes, because it is in the lines. |
| KOT | Unchanged. Discounts are given at payment, after the KOTs; the priced KOT keeps gross lines and "Bill so far". |
| Order Log | On the bill: lines with gross, discount, net; a "Discounts" list (item or bill, amount or %, rupees, reason, who, when; reversed rows struck through with their reversal). Columns: Discount (as today, the total), and in the exports Item discounts and Bill discount. |
| Activity log | One line per payment: "Took payment for ... with discounts: Latte −Rs 50 (complaint), bill 10% −Rs 120 (loyal customer)". |
| Reports | A new **Discounts** report (Reports, the Order Log's View; Excel and PDF from the same function): every row by date, bill, invoice, item or "whole bill", kind, %/amount, rupees, reason, who; totals by person and by reason. Item and category sales get **Gross, Discount, Net** columns (net from `net_amount`; older bills by the bill's factor, flagged "estimated"). P&L, Sales register, Schedule 6 Sales Book, the ledger: unchanged figures (the Discount column already holds item + bill). |
| Exports | The Order Log CSV/Excel/PDF: Item discounts, Bill discount. The Discounts report's Excel/PDF. Data export: the IRD sales book needs no change (its discount column is the total). |

### 3.8 Bills in other states

| Bill | What happens |
|---|---|
| Split payment (cash + QR ...) | Discounts first, then the parts must equal the discounted total, as today. |
| On credit, receipts later (part-paid) | The discount is fixed on the invoice at payment; receipts allocate to the total; points follow the money paid (already pre-VAT and net). No discount after payment. |
| Paid, then corrected | Paid invoices are not edited. An item-wise credit note credits each line at its own net per unit (+ its VAT share), so crediting a discounted latte gives back what was paid for it, not the bill's average. A typed-amount correction is capped by the bill, as today. |
| Paid, then cancelled | Full credit, as today; the discount rows stay as history. |
| Wrong customer | The new invoice copies the lines' gross, discount, net and the rows ("Re-issued from ..."). |
| Open bill with a reward or event discount | Item removal and KOT cancel stay refused until it is taken off (as today). A table merge moves the rows (reversal + copy). |
| Made complimentary (NC) | Discounts cannot be sent with NC; earlier reward/event rows are reversed; NC is booked at cost as today. |
| Hotel breakfast to Sulimha | No discounts (fixed price). A room extras bill may have them. |
| Cancelled open bill | Its rows stay; the bill is not a sale. |
| Older paid bills | No rows, NULL line columns: everything reads as today; reports estimate their item net by the bill's factor. |

---

## 4. Migration outline (079_item_discounts.sql)

Idempotent, IF NOT EXISTS, needs 056/057 (stops with a clear error without them), run by the owner after a backup:

1. `CREATE TABLE IF NOT EXISTS order_discounts (...)` as 3.1, with checks: scope/line consistency; `amount >= 0`;
   `method = 'percent'` -> `value` between 0 and 100; `reason` not blank; `reverses_id` references `order_discounts(id)`.
   Index on `(order_id)` and a partial index on `(created_at)` for the report.
2. `ALTER TABLE order_items ADD COLUMN IF NOT EXISTS item_discount numeric(12,2) NOT NULL DEFAULT 0, bill_discount_share
   numeric(12,2), net_amount numeric(12,2)`, and a check: `net_amount IS NULL OR net_amount = subtotal - item_discount -
   bill_discount_share`.
3. `ALTER TABLE ledger_settings ADD COLUMN IF NOT EXISTS item_discount_staff_limit_pct numeric(5,2)` (NULL = off; check
   0 to 100).
4. Triggers: `order_discounts_row_history` (row_history_write) and `order_discounts_no_truncate`.
5. Access: the two actions are defaults in code (`acts`); for roles on custom bundles that can give a bill discount
   today, a "kept from before" row gives them `pos_bill_discount` (as 062 and 067 did), so no one loses it.
6. No backfill: older bills keep NULL columns and no rows (a `legacy` row is written only when an open bill from before
   the build is paid with an earlier discount on it, by the server).
7. The self-check at the end prints the new counts.

**App role and the pack:** `order_discounts` joins `insert_only` in db/roles/app_role.sql: **28 -> 29 protected tables**
(re-run app_role.sql, then the function). It is a tax record (the discount on a sales invoice), so the IRD pack counts it:
**28 / 31 -> 29 / 32** (history / TRUNCATE guards) in docs/ird/owner-fill-in.md section 8, pack-claims, db-role.md and the
schema overview (marked insert-only, so appRoleList.test.ts holds the file to it). `order_items` gains columns only (no
new guard). Server steps: backup, 079, app_role.sql, the function (29), the owner check (29|32), health, then deploy.

---

## 5. Tests (pnpm test, and pnpm test:pg where marked)

Pure (`applyDiscounts`, no database):
1. No item discounts: the total equals today's `billDiscount` for a table of cases (0%, 10%, 33.33%, 100%, with and
   without the reward), to the paisa.
2. Item amount and percent; percent rounding half away from zero (Rs 125 at 10% -> 12.50; Rs 0.05 cases).
3. Item first, bill after: Rs 300 latte −50, Rs 200 cake, bill 10% -> R 450, D 45, nets 225.00 / 180.00.
4. Largest remainder: three equal lines and a Rs 0.10 discount (0.04, 0.03, 0.03, lower id first); sum of nets equals
   the total for 10,000 random bills; no net below 0; same input, same split.
5. A line discounted to 0 gets no share; R = 0; 100% bill discount gives Rs 0 with VAT 0.
6. Refusals: amount above the line, percent above 100, blank reason, two staff discounts on one line, reward + staff above
   the line, discount with NC, discount on a breakfast bill.
7. VAT: taxable = sum of nets, VAT once (5e); tax invoice HTML shows gross, discount, net per line and the lines add up.
8. Credit note on a discounted line: credits its own net (+ VAT share); older lines keep the factor.
9. Posting: saleEntry unchanged: 4000/4010 gross, 4950 = item + bill discounts, balanced.

Routes (vitest with mocks, and in pnpm test:pg against real PostgreSQL):
10. Permission: staff without "Give item discounts" refused (403 text); with the limit on, under it accepted, over it
    refused; supervisor accepted; the bill action's defaults equal today's POS Change holders (accessMatrix baseline).
11. One transaction: a payment that fails (e.g. a credit without a customer) leaves no discount rows and the bill as it was;
    a double press writes the rows once.
12. A till total that differs is refused (409); VAT off now also server-computed.
13. The older route `PATCH /discount` still works and now writes rows; a % without a reason is refused.
14. Merge, NC and event void write reversing rows; the database refuses UPDATE/DELETE/TRUNCATE on `order_discounts` for
    the app role (test:pg).
15. Order Log / getOrderWithItems return the rows and line columns; the Discounts report and its Excel/PDF from the same
    function; liveSignal fingerprint moves on a paid bill with discounts.
16. appRoleList.test.ts, the pack count test and helpGuides.test.ts (the guide's labels and keys).
17. UI: popup check (popup-fit.mjs) on the Pay dialog, light and dark; page audit on Active Orders and Order Log.

---

## 6. Risks

| Risk | Mitigation |
|---|---|
| Today's bill totals change by a paisa | The bill part reuses `billDiscount`; test 1 compares a table of today's cases. |
| Lines not adding to the total | Integer paisa, largest remainder, a database check on each line and an assert in the function (test 4). |
| Staff lose the bill discount they use today | `pos_bill_discount` defaults to today's holders; custom bundles get a "kept from before" row. |
| A required reason slows the till | Quick picks; one tap plus the discount. |
| Older tills (cached build) | Old routes stay; they give bill discounts only, now with rows. |
| A new web against an older API (Vercel deploys the web first; speed rules) | An older API would ignore the `discounts` field and take the payment **without** the item discounts. So the new web shows item discounts only when the order it loaded carries the new line fields (`netAmount` key present, which only the new API sends); otherwise the Pay dialog is today's, using `PATCH /discount`. The new API also refuses a `discounts` field it cannot apply rather than ignoring it. |
| Pre-build open bills with a discount | Paid through a `legacy` row with the amount and "Given before item discounts existed", allocated like a bill discount. |
| Item reports change meaning | They gain Gross / Discount / Net columns; the existing column stays Gross and is labelled so. |
| The IRD sales book | Unchanged figures; the invoice lines now show discounts, which the accountant approved (answer a). |
| Migration number collides with another branch | Numbered when the build is merged. |
| Credit notes on bills paid before the build | Unchanged factor rule; only lines with `net_amount` use their own net. |
| A cashier gives item and bill discounts to reach a large total | The Discounts report by person and by reason; the owner page can show the day's discounts per person later (not in this build). |

---

## 7. Answers (2026-12-27)

The owner:
- **Q1.** "Give bill discounts" goes by default to everyone who can give a bill discount today: the supervisor, staff, the
  head chef, the head barista (and the admin). "Give item discounts" goes to the admin and the supervisor. Recorded as the
  default (owner, 2026-12-28): the bill discount permission is on for everyone who had it, custom bundles with POS Change
  included (079); the admin can untick a role in Users > Page access.
- **Q2.** A reason is required for both, picked from a short list: Regular guest, Complaint, Promotion, Manager approved,
  or Other with a text box.
- **Q3.** The optional staff limit is a percent of the line (and of the bill for a bill discount), off by default.
- **Q4.** Yes: the printed bill shows a small "Discount −Rs. X" line under a discounted item.
- **Q5.** Both item and bill discounts can be an amount (Rs) or a percent.

The accountant (both "as recommended"):
- **Q6.** One 4950 Discounts allowed line per invoice (food and beverage discounts together), as today.
- **Q7.** One discount figure per invoice line (the item discount plus its share of the bill discount), with the bill
  discount total shown in the footer.

Not included (say if wanted): discounts after payment (a credit note does that), a supervisor PIN at the till, the owner
page's discounts per person, discount on a hotel breakfast bill.
