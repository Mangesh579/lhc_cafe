# Step 10: Sulimha Durbar hotel reservations and management (plan, version 4)

For the owner and the accountant. Version 1 was written on 2026-12-01. Version 2 (2026-12-01) applies the owner's and the accountant's answers of 2026-12-01. Version 3 (2026-12-02) applies the owner's H2a decisions and answers of 2026-12-02. Version 4 (2026-12-03) adds the approved H4 calendar sync (section 10a). **H1 and H2a are built and run (migrations 032 and 034). H4 is approved and built (migration 038, run by the owner 2026-12-03). H2b, H2c and H3 wait for their own go-ahead.**

**Sources read:**
- the owner's brief and answers of 2026-12-01;
- the earlier stand-alone hotel PMS write-up ("the previous plan");
- the Room Stays code: routes/stays.ts, pages/stays.tsx, lib/stayRules.ts, lib/stayEvents.ts and schema stays.ts;
- migrations 012 and 019, and docs/specs/room-stays.md and stays-guests-3f.md;
- the ledger: schema ledger.ts, lib/glPosting.ts (including the posting checks and consumptionFor) and lib/periodLock.ts;
- VAT (lib/salesVat.ts, lib/taxes.ts) and invoice numbering (lib/fiscal.ts);
- the customer list's readers: routes/loyalty.ts, routes/accounts.ts, lib/receivables.ts, the statements and routes/public.ts.

---

## 0a. What changed in version 3 (owner, 2026-12-02)

| Topic | Version 2 | Version 3 |
|---|---|---|
| Invoice profiles | An `invoice_profiles` table with LHC and Sulimha rows | **No profile table.** Sulimha is the only business issuing hotel invoices, so its details stay in `hotel_settings`: name, address, **PAN 108826304** (set by migration 034), and a new VAT switch and VAT start date. LHC's invoices are untouched |
| Series | `profile_invoice_sequences`, e.g. SD-2083/84-00001 | The existing gap-free `voucher_sequences` counter: invoice **SD-2083/84-00001** (before Sulimha's VAT date), tax invoice **SD-TI-2083/84-00001** (from it), credit note **SD-CN-…**, receipt **SD-RC-…** |
| Payers | `hotel_reservation_payers` by channel | **Payment rows.** The invoice always names the guest. When the platform collects, its share is an **OTA collect** (or **agency credit**) payment against that channel: what the platform owes Sulimha (accountant to confirm) |
| Payment modes | Sulimha's cash box, four devices, bank transfer | Cash, Sulimha Nabil POS, Sulimha HBL POS, Sulimha Nabil QR, Sulimha HBL QR, **bank transfer (the receiving bank, Nabil or HBL, chosen per payment)**, OTA collect, agency credit |
| Deposit outcome | The admin or the accountant, at the cancellation | **The admin or a supervisor**, with a reason, on a cancelled booking or a no-show (keep, or refund in part or in full). Income only in H2b |
| Café extras on the room bill | Section 7: "Add to room bill", open room charges, an LHC invoice to Sulimha | **Deferred.** Café extras stay as today (credit bills on the guest, paid at LHC, check-out blocked while unpaid). The folio only **shows** them. No tax treatment now |
| Guest ID | Not covered | Nationality (a short list, or Other typed) and an ID (passport by default, citizenship, driving licence, voter ID or other) with its number. Optional on a booking; **required at check-in for every foreigner** (any nationality but Nepal) |
| Prints | Invoice PDF, "COPY" on reprint | **A4 PDFs** for the invoice, credit note, receipt and guest statement. The first print is the original; a reprint is **the admin's only**, with a reason, and says **COPY OF ORIGINAL - n** (like LHC's bills) |
| Credit notes | A cancellation | **Part credits by line** (any amount up to what is left on a line), or everything left |
| Opening balances | As at 2027-01-13 | Default 0, editable later (H2b). Sulimha's books start 1 Magh 2083 |
| Rates | Filled by the admin | Entered by the owner on the Rates screen; none seeded |
| Migration numbers | H2a 033, H2b 034, H2c 035, H3 036, H4 037 | 033 went to the IRD pack: **H2a is 034**; the later phases take the next free number when they are built |

---

## 0. What changed in version 2

| Topic | Version 1 | Version 2 (decided 2026-12-01) |
|---|---|---|
| Rooms | 302 missing, 303 listed twice | Six types, all 12 rooms placed (3.1); migration 032 seeds them |
| Rates | VAT 13% on top | **Rates are the final price.** Each rate has an "includes VAT" flag. After Sulimha registers, VAT is taken out: amount × 13 / 113 (A8, confirmed). No service charge |
| Currency | NPR only (O11) | NPR, plus **USD for foreign guests**, at the NRB selling rate of the invoice date (4.11, A6) |
| Housekeeping | Housekeeping role, automatic Dirty, optional inspection | **Reception** runs it: Start, Done, Ready. Check-out makes the room Dirty, and nothing makes it Ready by itself. Clean before check-in is ON. Inspection is off. The housekeeping role exists but is not used yet |
| OTA and agency payers | Customers of kind `agency` | Kept out of LHC's customer list completely: they are **channel rows** (4.4) |
| Stays open before step 10 | Not covered | Migration 032 gives them reservations and nights. An open stay always blocks its room, including an overstay (4.2) |
| Pages | Tabs on Room Stays | A new **Hotel** page replaces Room Stays (`/stays` redirects there). **Sulimha Accounts** is a separate page (5.3) |
| Extras on the room bill | Question O12 | Designed in section 7, with the accountant's answer A7 |
| Sulimha's books | H2, all at once | H2a money without the ledger, H2b the books engine (only after LHC's ledger is live and a month is closed), H2c the Sulimha Accounts page. They start on 1 Magh 2083 (5.4) |
| Sulimha's money | One bank pair | Its own banks, four devices (Nabil POS, HBL POS, Nabil QR, HBL QR) and its own cash box (6.1) |

---

## 1. The design in one paragraph

A **reservation** holds the dates, the room, the guest, the channel (and through it who pays), the nightly rate (NPR or USD) and, from H2a, the deposits. At check-in the reservation **opens the existing stay** (`room_stays`), exactly as reception opens one today. From then on the stay works as now: café orders charged to the room, the included breakfast billed to Sulimha, the stay history, and the rename rules. At check-out the stay closes as today, the reservation becomes Checked out, and the room becomes **Dirty**. Reception then cleans it through Start, Done and Ready.

A walk-in is a reservation made and checked in at once. The database refuses double bookings. Everything lives on the new **Hotel** page.

From H2a, room nights, hotel charges, deposits and payments go on a **Sulimha folio** and a **Sulimha invoice**, with Sulimha's own PAN, VAT switch and series. From H2b they post to **Sulimha's own book**, never to LHC's.

---

## 2. What exists today, and what this plan reuses or extends

| Exists today | Reused as it is | Extended |
|---|---|---|
| `cafe_tables` with `is_room` (the 12 rooms) | Rooms stay tables, so café orders can still be charged to a room | A `hotel_rooms` row per room table (type, housekeeping status). `cafe_tables` is not changed |
| `room_stays` (one open stay per room, unique index `room_stays_one_open_idx`) | The stay still means "the guest is in the room" | `reservation_id`. Migration 032 links every open stay to a reservation (4.2) |
| `stay_events` (insert-only history) | Every stay change is still written here, with the events it already allows | No new event names in H1: check-in through a reservation writes `opened` with the reservation id, and a room move or new dates write `edited`. Reservation changes have their own history (`hotel_reservation_events`) |
| `loyalty_customers` kind `hotel_guest`, and the phone-matching rules (3f, Stays-fix) | A reservation's guest is the same customer record. Matching, the shared-phone question, rename and split, and promotion keep working | **Not used for OTAs or agencies** (4.4) |
| POST /stays (check-in), PATCH /stays/:id, POST /stays/:id/close, /cancel, /bill, /history, GET /stays/rooms, /guests | Kept with the same rules and answers, so the existing tests stay green | **POST /stays** also writes a walk-in reservation and its nights. **PATCH** keeps the nights in step with the expected check-out. **Close** releases tonight onwards and sets the room Dirty. **Cancel** puts the room back to its previous status |
| Charging a café order to a stay (routes/orders.ts `roomCharge`: `breakfast` to Sulimha at Rs 800, `extra` on the guest) | Unchanged in H1 | From H2a, the payment step offers **Add to room bill** or **Pay now** (section 7) |
| Ledger (accounts, journal entries and lines, posting days, period closes, ledger settings, reverse-and-repost, period lock) | The same engine and rules | A **book** dimension in H2b (section 5) |
| VAT switch (ledger_settings, saleVatOn, the TI- series) | The same rules: a start date today or later, frozen on each document | One switch per **invoice profile** (H2a) |
| Exports (lib/reports/exportDocs.ts) | Same builder and header block | A Sulimha header per invoice profile |
| Role `reception` (Room Stays only) | Moves to the Hotel page | Runs housekeeping (H1). Takes desk payments (H2a) |

---

## 3. Facts

### 3.1 The rooms (owner, 2026-12-01)
| Type (name editable) | Pax | Rooms |
|---|---|---|
| Heritage Twin | 2 | 103, 105, 106 |
| Heritage Queen Deluxe | 2 | 104 |
| Heritage Family Room | 3 | 201, 203, 303 |
| Heritage Deluxe Room (king) | 2 | 202, 302 |
| Durbar Suite | 2 | 301, 401 |
| Legendary Suite | 2 | 402 |

That is all 12 room tables of migration 012. Migration 032 seeds the types and matches each room by `trim(cafe_tables.name)`. A room table it cannot find is skipped and shows in the check query. A room with no type shows "no type" on the Hotel page, and the admin sets it there.

### 3.2 The business
- **Name and address:** Sulimha Durbar, Sulimha-16, Pimbahal, Patan, Nepal. These are settings, used on Sulimha's invoices from H2a.
- **PAN:** **108826304** (owner, 2026-12-02), also its VAT number once registered. A setting (Hotel > Settings), set by migration 034; Sulimha's invoices are refused while it is empty.
- **VAT:** registration is expected soon. There is no service charge.
- **Rates are the final price, inclusive.** Each rate row carries **includes VAT** (default yes). Before VAT registration nothing is taken out. After it, the rate stays the same and the VAT inside it is **amount × 13 / 113**, rounded to the paisa (A8, confirmed by the accountant). The flag is frozen on each night when it is booked.
- **No rates are invented.** The admin fills the rate table per type and season. A booking may leave the rate empty ("to be set"). H2a will refuse to invoice a night with no rate.

### 3.3 Times and rules (owner, 2026-12-01)
- **Times:** check-in 1 PM and check-out noon (settings, shown on screens and printed later). Breakfast is included by default, from 7 to 10 AM.
- **Cleaning and no-shows:** clean before check-in is ON from the start. A no-show is marked by hand.
- **Deposits (v3):** on a cancelled booking or a no-show, the admin or a supervisor keeps the deposit or refunds it (part or all), with a reason. Kept deposits become income only in Sulimha's books (H2b).
- **Collect model:** each channel has a default (OTA collects, or hotel collects). It is stored on each reservation and can be changed there.
- **Other:** inspection is off, and there is no paid channel manager.

---

## 4. Reservations, calendar, housekeeping and FX rates (phase H1, being built)

### 4.1 Lifecycle
```
            check-in (room Ready, or an override)       check-out (as today)
Confirmed ─────────────────────────────────────► Checked in ─────────────────────► Checked out
   │  │                                              │  (room → Dirty; reception: Start → Done → Ready)
   │  └─► Cancelled (reason; nights released)        └─► stay cancelled as a mistake:
   └────► No show (from the day after arrival;           a walk-in → Cancelled, a booking → back to Confirmed;
                     nights released)                    the room goes back to its previous status
```
- **Confirmed** is the only starting state. A reservation is never deleted. Each change writes `hotel_reservation_events` (insert-only).
- **Check-in** is allowed from the arrival day.
  - **The room:** it must be **Ready** while "clean before check-in" is on. Otherwise only the admin or a supervisor can check in, with a reason, which is logged on the room and the reservation. A room that still has an open stay (an overstay) is refused: that guest must check out first, or the booking moves.
  - **What check-in does:** it opens the `room_stays` row with the reservation's guest, guests, breakfast and departure, writes `stay_events` "opened" with the reservation id, and sets the room **Occupied**.
- **Check-out** is the existing close route, unchanged in what it refuses. In the same transaction:
  - the reservation becomes Checked out;
  - its nights from today on are released (the guest leaves at noon);
  - the room becomes **Dirty**.
- **No show** can be set from the day after arrival, by reception, a supervisor or the admin. All the reservation's nights are released.
- **Cancel** applies to a confirmed reservation, with a reason, and releases its nights. What happens to the deposit is chosen in H2a.

### 4.2 Double booking, open stays and overstays
- **`hotel_room_nights`:** one row per room per night (`table_id`, `night`, `reservation_id` or `block_id`, `kind` = reservation | block). It also holds the night's **rate**, **currency** and **includes VAT**.
- **A unique index on (table_id, night)** makes two bookings of one room on one night impossible, even when two people press Save at the same moment. The second gets 409, and the message names the booking in the way.
  - I chose this over an `EXCLUDE USING gist` constraint because it needs no extension, behaves the same in the PGlite tests, and covers blocks too.
  - Twelve rooms make about 4,400 rows a year.
- **Past nights** (before today) are only facts. When a walk-in is entered late with an earlier check-in date, a past night already held by a checked-out reservation is skipped, not refused. From tonight on, every night must be free.
- **The open-stay backfill (migration 032):** every stay that is open when 032 runs gets:
  - a reservation (status Checked in, channel Walk-in, marked "backfilled");
  - its nights from check-in to the expected check-out (at least one night);
  - the link `room_stays.reservation_id`.
- **An open stay always blocks its room.** The availability check, a new booking and a block all refuse a room with an open stay for every night from today to the later of its expected check-out and tomorrow. So an **overstay** keeps the room blocked tonight. It shows on the calendar in red ("overstay since <date>") and in the Today list.

### 4.3 Room types, rates and channels
- **`hotel_room_types`:** name, pax (maximum guests), sort order, active.
- **`hotel_rooms`:** `table_id` (primary key) → `cafe_tables`, `room_type_id`, `status`, `prev_status`, who changed it and when.
- **`hotel_seasons`:** name, from, to. Two seasons may not overlap.
- **`hotel_rates`:** room type, season (empty = the base rate), currency (NPR or USD), the rate per night, extra bed per night, and **includes VAT**. Edited by the admin.
  - **When booking:** the season covering the night wins over the base rate, in the reservation's currency.
  - **OTA and agency bookings:** reception may type the rate, because the contract is outside the app.
  - **Direct and walk-in bookings:** a typed rate that differs from the table needs the admin. Every typed rate is recorded in the reservation's history.
- **`hotel_channels`:** code, name, kind (direct | walk_in | ota | agency), default collect model (`ota_collects` | `hotel_collects`), default commission %, active.
  - **Seeded:** Direct, Walk-in, Booking.com, Agoda, Expedia, Trip.com and Airbnb, with no commission (the owner fills it in). An agency is added as a channel of kind agency.
- **`hotel_channel_room_map`:** channel, the platform's room name, room type. In the reservation form, choosing the platform's name narrows the rooms to that type. The owner fills in the mapping.

### 4.4 Who pays: OTAs and agencies are never LHC customers
LHC's customer table (`loyalty_customers`) is read in many places that would all need an exclusion:
- the loyalty lists and member search;
- the public QR page's sign-in and phone lookup;
- the customer pickers (routes/accounts.ts);
- receivables and aging (lib/receivables.ts);
- the customer statements (4b), the archive rules and the owner view.

A new `kind = 'agency'` would need a filter in every one of these, and a single missed filter would put Booking.com in a member list or an LHC statement.

**Decision: the payer is the channel row.** Each OTA and each agency is a `hotel_channels` row, and a reservation points to its channel. LHC's customer table never holds them, so nothing in LHC needs a new filter. In H2a, the payer split and the OTA receivable are keyed by channel (`hotel_reservation_payers.channel_id`), and in H2b Sulimha's receivable sub-ledger uses the same key. The guest stays a `hotel_guest` customer, as today.

### 4.5 Guests per room
Adults + children may not exceed the room type's pax. The admin may allow one **extra bed** (+1), recorded on the reservation, and the extra-bed rate applies from H2a. A room with no type keeps today's limits (1 to 20 adults, 0 to 20 children).

### 4.6 Changes
- **New dates:**
  - A confirmed booking may change its arrival and departure; every night moves.
  - A checked-in guest changes only the departure: extend or shorten. The open stay's expected check-out follows.
  - PATCH /stays with a new check-out does the same from the Rooms view.
  - Each new night must be free.
- **Move to another room:**
  - For a confirmed booking, all its nights move.
  - For a checked-in guest, the nights from today move and `room_stays.table_id` changes (an `edited` event). The old room becomes Dirty, and the new room must be Ready, or the admin or a supervisor overrides with a reason.
  - Café orders are linked by `room_stay_id`, so they follow. An order still open on the old table stays on that table until it is paid.

### 4.7 Walk-in
The Rooms view keeps its check-in form, and POST /stays keeps its rules and answers. It also writes, in the same transaction:
- a walk-in reservation (channel Walk-in, status Checked in);
- its nights;
- the room status Occupied.

A Dirty room is refused for reception and allowed for the admin or a supervisor with a reason. A room that has never had a status counts as Ready.

### 4.8 Housekeeping (reception runs it)
```
 Ready ──(check-in)──► Occupied ──(check-out)──► Dirty ──Start──► Cleaning ──Done──► Cleaned ──Ready──► Ready
   ▲                                               ▲ "Report dirty" from Ready, Cleaned or Cleaning
   └───── Out of order ◄──(admin, reason)──────────┘ (back to Dirty when the admin ends it)
```
- **Who:** reception, a supervisor or the admin presses **Start**, **Done** and **Ready**.
- **Never automatic:** a room never becomes Ready by itself, and check-out always makes it Dirty.
- **Occupied** is set and cleared only by check-in, check-out, a room move or a cancelled stay.
- **Out of order:** only the admin sets it and ends it, with a reason, from any status except Occupied. When it ends, the room goes to Dirty.
- **The log:** every change writes `hotel_room_status_log` (insert-only, refused by a trigger like `stay_events`), with who, when, from, to and the reason.
- **No separate task table:** a Dirty room *is* the task.
- **Starting status (migration 032):** Occupied if the room has an open stay, otherwise Ready ("clean").
- **Tracked rooms:** housekeeping tracks the rooms that have a `hotel_rooms` row. Migration 032 gives one to all 12 rooms. A room table marked as a room later gets one when the admin sets its type in Settings, or with its first manual status change. Until then, check-in and check-out leave it untracked (it counts as Ready).
- **A stay cancelled as a mistake** puts the room back to the status it had before check-in (`prev_status`).
- **Blocks:** blocking dates for repairs or an owner's use (`hotel_room_blocks`, admin, with a reason) writes `kind = block` nights, so a block cannot overlap a booking and the calendar shows it. The room status itself is set separately.
- **The housekeeping role** is added to the role list. It sees only the Housekeeping tab, and nobody needs it yet.

### 4.9 Screens (H1): the Hotel page
`/hotel` replaces Room Stays. `/stays` redirects there, and the stay folio stays at `/stays/:id`. Reception's login opens the Hotel page whatever address is typed.

Tabs:
- **Today:** arrivals (with Check in), departures, in house, overdue arrivals, overstays, and rooms Dirty or Out of order.
- **Rooms:** today's room cards, plus each room's housekeeping colour and type.
- **Calendar:** one row per room, 14 nights across (with earlier and later buttons), coloured by booked, in house, checked out, block and overstay.
  - Clicking a free night opens a new booking, and clicking a booked night opens the reservation.
  - Drag-and-drop is left out: on phones and tablets it is error-prone. Move and change-dates buttons with a confirmation are used instead.
- **Reservations:** a list with filters (upcoming, in house, past, cancelled) and the reservation dialog with its history and actions.
- **Housekeeping:** big buttons per room for a phone.
- **History** and **Guests:** as today.
- **Settings** (admin): room types and rooms, seasons and rates, channels and the room-name map, times and clean before check-in.
- **USD rates** (admin and accountant; others read only).

USD prices show their NPR amount at the latest stored rate, marked **"estimate until invoiced"**.

### 4.10 API (H1)
- `GET /hotel/today`, `GET /hotel/calendar?from=&days=`, `GET /hotel/availability?from=&to=`
- `GET /hotel/reservations?view=`, `POST /hotel/reservations`, `GET /hotel/reservations/:id`, `PATCH /hotel/reservations/:id` (guests, breakfast, notes, reference, commission, collect model)
- `POST /hotel/reservations/:id/dates`, `…/:id/move`, `…/:id/check-in`, `…/:id/cancel`, `…/:id/no-show`
- `GET /hotel/housekeeping`, `POST /hotel/rooms/:tableId/status`, `POST /hotel/blocks`, `POST /hotel/blocks/:id/release` (frees nights from today)
- `GET /hotel/setup`; `POST /hotel/room-types`, `PATCH /hotel/room-types/:id`, `PATCH /hotel/rooms/:tableId`; `POST`/`PATCH /hotel/seasons`, `/hotel/rates`, `/hotel/channels`; `POST`/`DELETE /hotel/channel-room-map`; `PATCH /hotel/settings`
- `GET /hotel/fx`, `POST /hotel/fx` (manual entry), `POST /hotel/fx/fetch` (fetch now)

### 4.11 USD and the Nepal Rastra Bank rate
- **The source:** NRB's free FOREX API, with no key: `https://www.nrb.org.np/api/forex/v1/rates?page=1&per_page=1&from=YYYY-MM-DD&to=YYYY-MM-DD`. The app stores USD **buy** and **sell** per 1 USD in `fx_rates` (currency, day, buy, sell, source nrb | manual, reason, who, when).
- **Fetching:**
  - The API process stores today's rate automatically, retrying every hour until it has it.
  - At start-up it refills the last 7 days.
  - Admins and accountants can press "Fetch now".
- **Manual entry:** only for a day NRB cannot give, by the accountant or the admin, with a reason. A day that already has an NRB rate cannot be overwritten.
- **Which rate (A6, accountant):** the **SELLING** rate of the **invoice date**.
  - The app looks in its stored rates first. For a date it does not have, it fetches that day from NRB (H2a, at invoice time).
  - A weekend or holiday with no rate uses the **latest earlier rate**, marked **"carried from <date>"**.
- **On documents (H2a):**
  - an invoice always shows NPR, with the USD amount and the rate for information;
  - the rate and its date are frozen on each document;
  - an exchange difference goes to the Exchange difference account (6.1).
- **In H1:** a USD reservation shows its NPR estimate at the latest stored selling rate. Nothing is frozen until H2a.

---

## 5. Two businesses, two sets of books (H2b and H2c, not built)

Sulimha Durbar has its own PAN and soon its own VAT registration. Its room revenue, deposits and OTA receivables **are not LHC's**, and must never appear in LHC's trial balance, P&L, VAT return or Balance Sheet.

### 5.1 The book approach (A1)
- **`books`:** `lhc` and `sulimha`, each with its own start date, lock days, opening balances and month closes.
- **`accounts.book`:** Sulimha's chart uses its own codes with an `S` prefix (e.g. S4000), so the existing primary key (code) is kept.
- **The other tables:** `journal_entries.book`, `posting_days.book`, `period_closes.book`, and **ledger settings per book**. Every existing row becomes `lhc`.
- **The biggest risk:** every ledger query needs the book filter. A test proves that LHC's trial balance, P&L, Balance Sheet and VAT return are **identical** before and after, on the full Poush 2083 month test (accountsMonth.test.ts). H2b ships only **after LHC's ledger is live and at least one month is closed**, so the comparison runs on real figures too.

### 5.2 Intercompany (automatic mirror entries)
- **Breakfast:** when LHC posts its breakfast invoice to Sulimha (Dr LHC 1300 Sulimha / Cr 4020), Sulimha's book gets **Dr S5100 Breakfast cost / Cr S2400 Payable to LHC**.
- **Café charges on the room bill:** when LHC invoices them to Sulimha (section 7), Sulimha's book gets **Dr S5110 Café charges re-billed / Cr S2400**. Sulimha's own guest invoice credits S4300 Café charges recovered.
- **Card money for café bills:** money taken on Sulimha's four devices (LHC's **1280** Receivable - Sulimha) gets the matching **S2410 Collected for LHC** on Sulimha's side. When Sulimha transfers it: Dr S2410 / Cr Sulimha bank.
- **Settlement:** when Sulimha pays LHC, LHC records its receipt as today and Sulimha's book gets Dr S2400 / Cr bank. The posting checks compare S2400 + S2410 with LHC's receivable from Sulimha.

### 5.3 The Sulimha Accounts page (H2c; admin and accountant)
A separate page with its own menu, in the style of Tally: Vouchers · Day Book · Ledgers · Trial Balance · P&L · Balance Sheet · Chart · Settlements · Month close, and later VAT and TDS. It uses the same engine with `book = 'sulimha'`.

| Screen | Exists for LHC today | For Sulimha |
|---|---|---|
| Day Book, General Ledger, Cash and Bank Books, Trial Balance, drill-down (4a) | Yes | **Reused with a book switch** |
| P&L and Balance Sheet with comparison (4b) | Yes | **Reused**, with a Sulimha layout (room revenue lines) |
| Excel and PDF of every report (4c) | Yes | **Reused**, under the Sulimha header |
| Post a day, period lock, admin reopen, month close (3b to 3d) | Yes | **Reused with a book switch** |
| Opening balances draft (3a) | Yes | **Reused**, as at 2027-01-13 |
| Accountant's JV (3a) | Yes, journal vouchers only | **Extended into manual vouchers**: receipt, payment, contra and journal, with a voucher series per type |
| Chart of accounts | Expense map and labels only; codes are fixed by migrations | **New:** chart editing (add, rename, deactivate, groups), Sulimha book only |
| Ledger statement per party (customer, OTA, supplier) | Customer and supplier statements (4b) | **New** for OTAs and agencies (by channel); suppliers reuse 4b |
| Bank reconciliation | Not built (step 4 decision) | **New:** match bank lines to entries, with an unreconciled list |
| Card and QR settlements | Yes (LHC's machines) | **Reused for Sulimha's four devices** |
| VAT return, TDS payable and receivable (5b to 5f) | Yes | **Reused with a book switch** once Sulimha registers |
| Expenses and petty cash, suppliers and purchase bills, supplier payments, debit notes | Yes | **Reused with a book field** (a Sulimha bill never touches LHC's drawer or stock) |
| Fixed assets | Equipment page, at cost (no depreciation for LHC) | **New register** for Sulimha (cost, date, account), with depreciation if the accountant wants it for Sulimha |
| Payroll (step 7) | Yes | **Reused with a book field**, built **last** |

Sulimha's expenses, suppliers, fixed assets and staff payroll are all in scope (owner, 2026-12-01), with payroll built last.

### 5.4 Start date and earlier documents
- **The start date:** Sulimha's books start on **1 Magh 2083 (2027-01-14)**. It is stored as a setting (`hotel_settings.sulimha_books_start`) and not enforced until H2b. Opening balances are given as at **2027-01-13**.
- **Before that date:** hotel invoices and payments are recorded in the app from H2a but **not posted**. The books engine selects only documents dated on or after the book's start date, exactly as LHC's engine ignores anything before Poush 1, 2083 (`ledger_settings.start_date`).
  - The posting checks compare the book with documents from the start date only.
  - Deposits held at the start and guests' or OTAs' unpaid balances at the start go into the opening balances. The app can pre-fill them from its own records, as LHC's draft does.
- **If the date is moved earlier later:** documents between the new and the old date become postable. Posting runs day by day from the new start date, and the opening balances must be re-stated as at the day before the new date.
  - This is allowed only while no Sulimha month is closed. After that, the date is fixed, and a change needs the admin and a reopened period.
  - Moving it later after posting is refused.

---

## 6. Folio, invoice and posting (H2a money, H2b posting)

### 6.1 Sulimha's starting chart (draft; the accountant confirms the codes)
| Code | Name |
|---|---|
| S1100 | Cash - front desk (Sulimha's own cash box, never LHC's drawer) |
| S1200 / S1210 | Bank - Sulimha Nabil / Bank - Sulimha HBL |
| S1250 / S1260 | Card receivable - Sulimha Nabil POS / Sulimha HBL POS |
| S1270 / S1275 | QR receivable - Sulimha Nabil QR / Sulimha HBL QR |
| S1300 | Guests receivable (sub-ledger: customer) |
| S1310 | OTA and agency receivable (sub-ledger: channel) |
| S1450 | Input VAT |
| S1600 | Fixed assets (sub-accounts by the accountant) |
| S2100 | Payables (suppliers, commission to hotel-collect OTAs) |
| S2200 | Output VAT payable |
| S2250 | TDS payable |
| S2300 | Salary payable |
| S2360 | Advance deposits (sub-ledger: customer) |
| S2400 / S2410 | Payable to LHC / Collected for LHC (café card money) |
| S3000 / S3050 / S3200 | Owner's capital / Opening balance equity / Retained earnings |
| S4000 | Room revenue |
| S4100 | Other hotel income (pickup, laundry, extra bed, late check-out) |
| S4200 | Damages recovered |
| S4300 | Café charges recovered (re-billed to guests) |
| S4900 / S4950 | Room returns (credit notes) / Discounts allowed |
| S5100 / S5110 | Breakfast cost (from LHC) / Café charges re-billed (from LHC) |
| S6000 | Salaries |
| S6900 | OTA and agency commission |
| S7000 | Bank and card charges |
| S7050 | Cash short/over |
| S7200 | Exchange difference (gain or loss) |

### 6.2 Sulimha's details, VAT switch and series (H2a, v3)
- **No profile table.** Sulimha's name, address and PAN stay in `hotel_settings`; migration 034 adds `sulimha_vat_enabled`, `sulimha_vat_start_date` and who switched it. LHC's own series, switch and invoices are untouched.
- **The VAT switch** works like the café's: the admin only, "SWITCH ON VAT" typed, a start date today or later, the PAN set. It is written to the audit log. Once a Sulimha tax invoice exists, the switch and the date are fixed.
- **The series** use the existing gap-free `voucher_sequences` counter (types SD, SDTI, SDCN, SDRC per fiscal year), taken inside the document's transaction after every check has passed, so a refused document never uses a number:
  - **SD-2083/84-00001:** an invoice dated before Sulimha's VAT date (no VAT; the amount is non-taxable);
  - **SD-TI-2083/84-00001:** a tax invoice dated on or after it;
  - **SD-CN-…:** a credit note; **SD-RC-…:** a receipt for a deposit or payment Sulimha receives.
- **VAT on a line (A8):** a rate that includes VAT keeps its amount, and VAT = amount × 13 / 113, net = amount − VAT, to the paisa, line by line. A night or charge booked as "VAT not included" gets 13% on top. Before the VAT date there is no VAT at all. The decision is frozen on the invoice.

### 6.3 The folio, payments and invoices (H2a, built)
- **The folio** of a booking (Hotel > booking > **Folio and invoice**) shows:
  - **nights:** read from `hotel_room_nights` (rate, currency, includes VAT); a night with no rate cannot be invoiced, and **Set rate** prices every night not invoiced yet (on a direct or walk-in booking, a rate that differs from the rate table needs the admin);
  - **charges:** `hotel_folio_lines` (charge | discount | correction), from the admin's charge list (`hotel_charge_items`) or typed; insert-only: a mistake before invoicing is **reversed** by a new line with a reason (a supervisor, the accountant or the admin); a **discount** needs one of them too;
  - **café bills on the room:** shown only, with what is still unpaid at the café; never in Sulimha's balance;
  - **deposits and payments**, **invoices** and **credit notes**, and the totals: invoiced (open), not invoiced yet, paid, balance; the platform's share; the deposit held.
- **`hotel_payments`:** kind deposit | payment | refund | forfeit; the mode; the bank for a transfer; the channel for OTA collect and agency credit; the amount in NPR (US dollars received may be noted); a reference; the receipt number (none for the platform's share). LHC's drawer is never touched. A payment above what the guest owes is refused (take it as a deposit). Only the admin **voids** a payment, with a reason; nothing else about it ever changes (a trigger).
- **Refunds and kept deposits:** the admin or a supervisor, with a reason, up to the money held. Keeping a deposit is only for a cancelled booking or a no-show.
- **`hotel_invoices` + `hotel_invoice_lines`:** reception, a supervisor, the accountant or the admin issues the invoice (at check-out, or earlier when the guest asks). It takes every night and charge not invoiced yet, dated today, and freezes the buyer (the guest by default; a company name, PAN and address can be typed), Sulimha's details, the booking's channel and reference, the lines with their VAT, and the USD rate. Insert-only: never edited; a mistake is a credit note.
  - **USD (A6):** a USD night is converted at NRB's selling rate of the invoice date; a day not stored is fetched once, and a day with no rate uses the latest earlier one ("carried from"). With no rate at all a USD invoice is refused. Every invoice shows USD for information when a rate is stored.
- **`hotel_credit_notes` + lines (SD-CN-):** the accountant or the admin, with a reason, any amount up to what is left on each line, or everything left. A credited part takes VAT × 13 / 113; the rest of a line takes exactly the VAT it had left. A fully credited night or charge goes back on the folio, to be invoiced again at the right rate or released by changing the dates.
- **Invoiced nights are kept:** shortening, a date change, a cancellation, a no-show or checking out early cannot drop a night that is on an invoice; the message asks for a credit note first. A room move keeps the same nights in the new room.
- **Check-out** (the Rooms tab or the folio's Check out): refused until every night slept and every charge is invoiced and the guest owes nothing on the invoices; a guest who paid more is refunded first. **The admin** may check out with a balance unpaid, with a reason (logged on the stay). A booking with nothing on its folio (no priced night, charge, payment or invoice) checks out as before. Unpaid café extras keep blocking as today.
- **Prints (A4 PDF, `hotel_print_log`, insert-only):** the first print of an invoice, credit note or receipt is the original (copy 0, anyone at the desk); a reprint is the admin's, with a reason, and says **COPY OF ORIGINAL - n**, numbered per document even when two are printed at the same moment. The **guest statement** (not a tax invoice) can be printed any time; every print is logged.
- **Registers** (Hotel > **Sulimha registers**, the admin and the accountant; Excel and PDF under Sulimha's own header): the **sales register** (every SD-, SD-TI- and SD-CN- document; credit notes negative on their own date; invoices before the VAT date as non-taxable), **payments by mode**, and **deposits held**. They are separate from LHC's Reports.
- **Collect model:** stored per reservation. For **OTA collects**, the OTA's share is an OTA collect payment; for **hotel collects**, the guest pays the hotel and the OTA bills its commission later (H2b, below).

### 6.4 Posting (H2b; the café's style: one entry per document, reverse-and-repost by revision, period lock per book)
| Event | Entry in Sulimha's book |
|---|---|
| Deposit received before check-in | Dr S1100 / S12xx / S125x / S127x · Cr **S2360** (guest) |
| Check-out invoice | Dr **S1300** guest share, Dr **S1310** channel share (gross) · Cr **S4000** nights, **S4100** charges, **S4200** damages, **S4300** café charges, **S2200** VAT (amount × 13 / 113 when VAT is on) |
| Deposit applied | Dr S2360 · Cr S1300 |
| Payment at check-out | Dr money · Cr S1300 |
| OTA collects: payout arrives (net) | Dr bank (net) + Dr **S6900** + Dr/Cr **S7200** for an exchange difference · Cr **S1310** (gross) |
| Hotel collects; OTA bills its commission | Dr S6900 · Cr **S2100** (OTA). When paid: Dr S2100 · Cr bank |
| Refund of a deposit | Dr S2360 (or S1300) · Cr money |
| Credit note | Dr S4000 / S4100 / S4300 + S2200 · Cr S1300 / S1310 |
| Device settlement | Dr bank + S7000 fee · Cr S125x / S127x |
| A USD document paid at a different rate | The difference to **S7200** |

- **Revenue timing:** on the invoice, at check-out. **A2 (open):** accrue the nights already slept at a BS month end (Dr S1300 / S1310 accrued / Cr S4000, reversed on the 1st)? I recommend yes.
- **A change after the day is posted** reverses and re-posts on the day of the change. Locked days refuse changes.
- **The posting checks:**
  - S1300 and S1310 equal their sub-ledgers;
  - S2360 equals the deposits held;
  - S2400 + S2410 equal LHC's receivable from Sulimha;
  - S1100 equals the cash box count.

---

## 7. Café extras on the room bill (design kept for later; **deferred by the owner, 2026-12-02**)

**v3:** not built in H2a. Café extras stay as today: credit bills on the guest, paid at LHC, and check-out is refused while they are unpaid (the admin's close moves them to Sulimha). The Sulimha folio shows them for information only, with no tax treatment. The design below waits for the accountant's A7a to A7e and the owner's go-ahead.

### 7.1 The flow
1. **At the café:** an in-house guest's café bill reaches the payment step. Today it can only become a credit invoice on the guest, to be paid at LHC before check-out. From H2a the step offers:
   - **Pay now:** a normal sale, paid at LHC. Visitors always pay now.
   - **Add to room bill:** only for a room with an open stay.
2. **The open room charge:** "Add to room bill" makes the bill an **open room charge** on the stay. The order is closed for the table, its stock is used at order time as today, and it gets `room_charge_status = 'open'`. It is **not a sale yet**: no invoice number, no TI number, no VAT and no receivable.
3. **On the folio:** the Hotel folio shows the bill as **"Café charges (LHC)"** at the same amounts, item by item.
4. **The guest pays at the hotel desk** (check-out, or earlier). In the same transaction:
   - **LHC issues its invoice.** It names **Sulimha Durbar as the buyer** (Sulimha's PAN), is dated the payment day, and freezes VAT and the TI number at that moment under LHC's rules on that day. It is a credit sale on Sulimha's customer account (like the Rs 800 breakfast). The open charge becomes `invoiced`.
   - **Sulimha's invoice** to the guest includes the same amount as "Café charges (LHC)".
   - **Sulimha owes LHC** that amount. It settles on a schedule the accountant sets (**default monthly**), by bank transfer, recorded in LHC's Receivables as today.

### 7.2 How open room charges appear in LHC
- **Alerts:** they are excluded from the "unpaid order" alerts and the Active Orders list, because the table is free. They are listed on the stay and on a Room charges list for the admin and the accountant.
- **The N-day warning:** after **N days** (setting, default 7) an open charge shows on the Owner page and the Hotel page, with the room, guest, amount and age.
- **Day posting:** an open charge is not a sale, so it posts nothing on its order day. The sale and its consumption cost post on the invoice day.
- **The stock check:** LHC's stock check (1400/1410 against the system's stock) would then differ by the cost of open charges, because the stock left the shelf earlier. The check gets a named reconciling line, **"Used by open room charges"**, so the difference is explained, not hidden. A7b below asks whether to post the cost on the order day instead.
- **The period lock:** nothing is posted on the order day, so a long stay never needs a locked day reopened. The invoice day is always today.
  - **The catch:** a charge ordered in month M and invoiced in month M+1 puts both the sale and the cost in M+1. At a month end the open charges are listed with their totals for the accountant (A7c).
- **VAT:** VAT is decided on the **payment day**, as for any café sale. A charge ordered before LHC's VAT start date and paid after it carries VAT. That is the effect of A7, flagged in A7d.

### 7.3 The guest leaves without paying
- **Who closes:** the admin closes the stay with a reason (as today).
- **What is invoiced:** every open room charge is invoiced in that transaction to **Sulimha Durbar**, dated the close day. Sulimha owes LHC, and Sulimha recovers the money from its guest itself.
- **The schedule:** these join Sulimha's balance and are settled on the accountant's schedule (default monthly).

### 7.4 LHC's check-out rule
Today the close route refuses while the guest's extras (credit invoices on the guest) are unpaid. From H2a:
- **old-style extras** already invoiced to the guest keep that rule;
- **open room charges** do not block a check-out at the hotel desk, because the desk check-out invoices them (7.1, step 4) in the same transaction;
- a reception close **without** the desk payment is refused while open room charges exist, except for the admin (7.3).

New café bills can no longer be put on the guest as a credit invoice: they use Add to room bill.

### 7.5 Open points for the accountant
- **A7a:** is the invoice to Sulimha, rather than to the guest, right for VAT, given that the guest is the one who consumes?
- **A7b:** post the cost (5000/5010) on the order day, or (as planned) with the sale on the invoice day, using the reconciling line?
- **A7c:** accrue open room charges at a BS month end?
- **A7d:** VAT for a charge ordered before LHC's VAT start date and paid after it: confirm "VAT by payment day".
- **A7e:** the settlement schedule (default monthly) and whether Sulimha withholds TDS on these payments.

---

## 8. Links with the rest of the app (H2a and H3 unless marked H1)
- **Breakfast:**
  - A reservation with breakfast produces a **daily expected count** (adults + children in house tonight, for tomorrow morning). It shows on the Hotel page's Today tab (**H1**) and on a kitchen card (H2a).
  - From the Hotel page, **one tap** bills today's breakfasts for a room through the existing breakfast billing (H2a).
  - The Owner page warns when an in-house night has **no breakfast billed** by 11 AM (H2a).
- **Extras on the room bill:** section 7.
- **The Owner view and the daily email (H2a):** occupancy tonight, arrivals and departures, Dirty rooms, unpaid guest balances, overdue OTA payouts (H3), overdue arrivals, rooms out of order, and open room charges older than N days.
- **Sulimha's four devices** and LHC's **1280** mirror: 5.2.
- **Sulimha's own cash box:** S1100, counted at a desk close (H2a). It is never LHC's drawer.
- **Guest statement and reprint log:** 6.3.

---

## 9. Reports and commissions (H3)
Each report is a screen plus Excel and PDF, built from the same function, under the Sulimha header:
- occupancy % per night and per month, ADR, RevPAR, and room revenue by room type;
- arrivals, departures and in-house lists (printable for the morning);
- reservations by channel, cancellations and no-shows;
- **commission by channel and month**, and an **OTA and agency receivable aging** with each expected payout and the bookings it covers;
- **Record payout:** one payout settles several bookings, in NPR or USD, with the commission difference shown before saving and any exchange difference;
- deposits held and guest balances;
- the housekeeping log and rooms out of order.

---

## 10. OTA sync: what is possible for free (H4)

| Platform | Direct API for one hotel? | Cost / gate | iCal |
|---|---|---|---|
| **Booking.com** | **No.** Its FAQ: "We don't accept direct connections from individual properties right now, but you can connect via a channel manager." The APIs are for Connectivity Partners, and new partner integrations are paused. [connect.booking.com](https://connect.booking.com/), [developers.booking.com](https://developers.booking.com/connectivity/docs) | Partner onboarding | Under Rates & Availability → Sync calendars. Some guides say it is offered only for **≤ 20 room types and one unit per room type**, which this hotel may not meet. [Hospitable](https://help.hospitable.com/en/articles/8709568-check-for-and-disconnect-an-imported-ical-from-booking-com), [PriceLabs](https://help.pricelabs.co/portal/en/kb/articles/how-to-sync-your-airbnb-and-booking-com-calendars) |
| **Agoda** | **No.** The YCS API is for Channel Manager Partners. [developer.agoda.com](https://developer.agoda.com/supply/docs/introduction) | Partner onboarding | YCS → Calendar → Calendar connections, only when not connected to a channel manager. [Hosthub](https://help.hosthub.com/en/articles/6731068-use-icalendars-to-sync-with-your-agoda-listing) |
| **Expedia** | **No.** Connectivity Partner Program, with licence and certification. [Expedia CPP](https://developers.expediagroup.com/supply/lodging/cpp/overview) | Partner programme | Documented for **Vrbo**, not found for hotels. [Vrbo](https://help.vrbo.com/articles/How-do-I-import-my-iCal-or-Google-calendar) |
| **Trip.com** | **No public route found.** It is enabled for connectivity partners only. [Smoobu](https://support.smoobu.com/hc/en-us/articles/38213700277778-How-do-I-connect-Trip-com-to-Smoobu), [SabeeApp](https://www.sabeeapp.com/migrated/knowledge-base/connection-to-ctrip-trip.com) | Account manager | **No source found** |
| **Airbnb** | No public API for a single host | – | Import and export, "automatically updates every 3 hours". [Airbnb help](https://www.airbnb.com/help/article/99) |

**The free approach:**
1. **Manual entry is the core.** Reception types each OTA booking with its reference, which is unique per channel (enforced from H1), the platform room name and the commission.
2. **iCal per room where the platform allows it (H4):**
   - **Export:** `https://api.sulimhadurbar.com/api/public/ical/<secret>/<room>.ics`, busy blocks only, with no names or prices.
   - **Import:** each platform's link, read every 30 minutes. A new event makes an **iCal hold** night. An event that disappears releases its hold, unless reception has made it a reservation.
   - Each link has its own secret, can be replaced, and logs its last read.

**The limits to accept:**
- **Delays:** hours (Airbnb about 3 hours), so double bookings remain possible in that window.
- **Dates only:** a feed carries no guest, price or commission.
- **Platform rules:** Booking.com and Agoda have their own conditions, and Expedia (hotels) and Trip.com offer no feed.

**Not planned:** any paid service. A channel manager is the only route to live two-way sync, and the owner decided against it (2026-12-01).

## 10a. H4: free iCal calendar sync (version 4, approved by the owner 2026-12-03)

Research: docs/research/ical-sync.md (primary sources only). No paid service, no scraping, no new dependency.

### 10a.1 The owner's answers and changes (2026-12-03)
1. **Listings are not restructured.** Only the platforms whose rules fit are synced (Airbnb, Vrbo; Booking.com and Agoda only where a room type already has one unit); the rest stay manual. The owner checks each extranet and says which.
2. **Which platforms:** the owner checks each extranet; a feed is added per room and platform in Settings → Calendar sync.
3. **Cancellations:** an event is released after **2 missed successful fetches**, and **only for future events** (change B).
4. **Alerts:** the owner and the supervisor by email for double bookings and dead feeds (the addresses are a setting, plus ADMIN_ALERT_EMAIL); reception sees the banner.
5. **Platform blocks (change A):** see 10a.3.
6. **Export links:** one per room per platform (a leaked link is revoked alone).
7. **Check-in is refused** until an imported booking is completed (the guest's name; the ID for a foreigner, as at every check-in).
- **A. Unrecognised events:** a per-feed setting. **Hold** (default): the nights are held as a platform hold, flagged for reception, with a one-tap "Not a booking, ignore" (and "It is a booking", which makes it a booking to complete). **Log only:** nothing is held. Recognised platform rule blocks (Airbnb's "Airbnb (Not available)", preparation time, minimum stay) are logged only. Our own echoes are always ignored.
- **B.** An imported booking whose start date is today or earlier is never cancelled or released automatically, nor is an event beyond the feed's visible window (the latest date the feed still shows). Only future events can go missing.
- **C. SSRF guard:** every feed fetch and every redirect is refused when the host resolves to localhost, a private, link-local, CGNAT, multicast or reserved address, or a cloud metadata address; the connection then goes to the checked address only (no second DNS answer). Tested.
- **D.** The Today page and the daily email list "bookings to complete" and "arrivals today still to complete". The manual quick-add of a platform booking stays the one short New booking form; the booking reference stays unique per platform.

### 10a.2 Tables (migration 038_hotel_ical.sql, only adds)
- **hotel_ical_exports:** one secret link per room and platform. The token (32 random bytes, base64url) is shown once; only its SHA-256 and last 4 characters are kept. Revoked at/by, last read, read count. One live link per (room, platform).
- **hotel_ical_feeds:** one import link per room and platform: the URL (a secret: never logged, the screen shows the host), the unrecognised-events setting (hold | log), active, ETag and Last-Modified, last fetch, last success, last error, failures in a row, failing since, alerted at, next fetch, event count, the visible window.
- **hotel_ical_events:** one row per (feed, UID): raw summary and description, start and end dates, kind (booking | block | rule | echo), the platform reference, status (active | missing | gone | ignored), missed fetches, its reservation or hold, first and last seen.
- **hotel_ical_conflicts:** room, night, the imported event, what already held the night, found at, emailed at, resolved by/at with a note. One row per (event, night).
- **hotel_reservations (+):** source (app | ical), to_complete, ical_event_id, platform_alert and platform_alert_at ("Cancelled on the platform?" or "the platform shows other dates").
- **hotel_room_blocks (+):** ical_event_id (a platform hold).
- **hotel_settings (+):** ical_alert_emails; ical_guest_id (the shared placeholder guest "Platform guest (to complete)", archived, never billed).

### 10a.3 The poller (in the API process, like the NRB job)
- Every minute it claims the due feeds with `FOR UPDATE SKIP LOCKED` (one process per feed per turn), fetches each, and sets the next fetch 15 minutes later plus up to 60 seconds of spread. It never runs in tests.
- **Fetch:** https only, port 443, no user name in the URL, at most 3 redirects (each checked again), 15-second timeout, 2 MB cap, `If-None-Match` and `If-Modified-Since` (304 = success), User-Agent "SulimhaDurbar-PMS/1.0". The SSRF guard of change C on every hop.
- **Failures:** back-off 15, 30, 60 minutes, then hourly. After 3 hours failing, one email (owner and supervisor) and a red line on the Today page and the daily email. A failed fetch changes nothing.
- **Parser** (ours, no dependency): line unfolding, escaped text, CRLF or LF, all-day DATE and DATE-TIME (UTC "Z", TZID or floating, all read as the Nepal date), a missing DTEND (one night), DURATION, multi-night events, STATUS:CANCELLED treated as absent, RRULE events ignored and logged.
- **Classify** (by SUMMARY, best effort; the platforms do not document it):
  - **echo:** UID ending "@sulimhadurbar.com" (ours coming back), or an unrecognised event whose dates exactly match a booking or block we export to that platform: ignored;
  - **booking:** "Reserved", "Booked", a reservation URL or code in the description: a reservation **to complete** on the feed's room and platform, with the dates, nights without a rate, the platform reference when the description has one, and the placeholder guest. A reservation already entered by hand with the same reference, or the same room, platform and dates, is linked instead;
  - **rule:** "Airbnb (Not available)", preparation time, minimum stay: logged only;
  - **block** (everything else, such as Booking.com's "CLOSED - Not available"): the feed's setting (hold, the default, or log).
- **Changed dates:** a booking still to complete (arriving after today) moves; a completed one is flagged for reception; a hold moves.
- **Missing events:** an event absent from 2 successful fetches in a row, starting after today and inside the feed's visible window: a booking still to complete with no money and no invoice is cancelled and its nights released (reception sees it in the history); a completed, paid or invoiced one is flagged "Cancelled on the platform?" (Keep or Cancel); a hold is released. **Empty-feed guard:** a feed that had 3 or more future events and comes back with none releases nothing and counts as a failure.
- **Double booking:** a night already held is never taken from anyone. The imported booking is still created (the nights it could not take are listed), a conflict row is written, and it shows red on the Today page, on the Owner page and in the daily email, with an immediate email to the owner and supervisor, until someone resolves it with a note. Two platforms selling the same night is a conflict too.

### 10a.4 The export feed
`GET /api/public/ical/<token>/room-<name>.ics` (a public route, rate-limited per IP, the token redacted from the request log). A wrong or revoked token gets 404. One all-day event per booking or block: check-in is the start, check-out the end (not blocked); SUMMARY "Not available" only (no name, phone, price or channel). Stable UID `res-<id>@sulimhadurbar.com` / `blk-<id>@sulimhadurbar.com`, SEQUENCE rising with each change, ETag and 304, `Cache-Control: private`, NAME and REFRESH-INTERVAL. Nights of that platform's own bookings (typed or imported) and of holds from that platform's feed are left out, so nothing loops. Each read updates "last read".

### 10a.5 Routes
| Route | Area |
|---|---|
| GET /hotel/ical (links, feeds, status, open conflicts) | hotel_desk view or hotel_setup |
| POST /hotel/ical/exports, /:id/rotate, /:id/revoke | hotel_setup |
| POST /hotel/ical/feeds, PATCH /hotel/ical/feeds/:id, POST /hotel/ical/feeds/:id/fetch, PATCH /hotel/ical/settings | hotel_setup |
| GET /hotel/ical/feeds/:id/events | hotel_desk view or hotel_setup |
| POST /hotel/ical/conflicts/:id/resolve, POST /hotel/ical/events/:id/ignore, POST /hotel/ical/events/:id/booking | hotel_desk edit |
| POST /hotel/reservations/:id/complete, POST /hotel/reservations/:id/platform-alert | hotel_desk edit |
| GET /hotel/today (+ the calendar-sync lists) | hotel_desk view |

### 10a.6 Screens
- **Hotel → Settings → Calendar sync** (admin): one row per room; per platform the export link (Create, Copy once, Rotate, Revoke, last read) and the import link (paste, unrecognised events Hold or Log, Fetch now, status "OK 10:15 · 3 events" or the error and "failing since"); the alert emails.
- **Hotel → Today:** a red double-booking banner (Resolve with a note); "Arrivals today still to complete"; "Bookings to complete" (Complete); "Platform holds to check" (Not a booking, ignore / It is a booking); "Cancelled on the platform?"; "Sync problem" for failing feeds.
- **Reservation dialog:** "From <platform> (calendar sync), to complete", the platform's raw text, the Complete form (name, phone, email, nationality, ID), and Keep or Cancel for a platform alert. Check-in is refused until it is completed.
- **Owner page and daily email:** conflicts and dead feeds (red), arrivals today to complete (red), bookings to complete, holds to check, platform alerts.

### 10a.7 Roles
| | Admin | Supervisor | Reception | Accountant |
|---|:-:|:-:|:-:|:-:|
| Links: create, rotate, revoke; feeds; fetch now; alert emails | ✔ | grid | grid | – |
| Sync status and conflicts | ✔ | ✔ | ✔ | ✔ (view) |
| Complete an imported booking, resolve a conflict, ignore a hold, Keep or Cancel a platform alert | ✔ | ✔ | ✔ | – |
| The export feed | anyone with the secret link (busy dates only) | | | |

### 10a.8 Limits accepted
- Sync is slow (Airbnb up to 3 hours, Vrbo 30 minutes, Booking.com unstated, plus our 15 minutes): double bookings remain possible in that window; they are shown loudly, never prevented.
- Booking.com and Agoda offer iCal only for room types with one unit; Expedia hotels and Trip.com have no feed and stay manual.
- Feeds carry dates only: reception completes the guest and the rate.
- A cancellation is seen only when the event disappears (about 30 minutes after the platform drops it).
- Bookings and blocks are told apart by undocumented text; Booking.com, Agoda and Vrbo bookings arrive as unrecognised blocks and are held for reception ("It is a booking"). Booking.com's export should be set to "bookings only".

---

## 11. Who does what

| | Admin | Supervisor | Reception | Accountant | Housekeeping (unused) | Others |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Hotel page: view, calendar, reservations | ✔ | ✔ | ✔ | ✔ | – | view Rooms (as today) |
| Create, change, cancel, no-show, check in and out | ✔ | ✔ | ✔ | – | – | – |
| A typed rate that differs from the table (direct, walk-in) | ✔ | – | – | – | – | – |
| An extra bed above the pax | ✔ | – | – | – | – | – |
| Check in to a room that is not Ready (with a reason) | ✔ | ✔ | – | – | – | – |
| Housekeeping: Start, Done, Ready, Report dirty | ✔ | ✔ | ✔ | – | ✔ | – |
| Out of order, blocks | ✔ | – | – | – | – | – |
| Room types, rates, seasons, channels, mapping, hotel settings | ✔ | – | – | view | – | – |
| USD rates: fetch now, manual entry | ✔ | – | – | ✔ | – | view |
| Folio, charges, deposits and payments, issue an invoice, first print, guest statement (H2a) | ✔ | ✔ | ✔ | ✔ | – | – |
| Discounts, reversing a charge (H2a) | ✔ | ✔ | – | ✔ | – | – |
| Keep a deposit, refunds (H2a, v3) | ✔ | ✔ | – | – | – | – |
| Credit notes (H2a) | ✔ | – | – | ✔ | – | – |
| Void a payment, reprint a document, the charge list, the Sulimha VAT switch (H2a) | ✔ | – | – | – | – | – |
| Sulimha registers (H2a) | ✔ | – | – | ✔ | – | – |
| OTA payouts (H3) | ✔ | – | – | ✔ | – | – |
| Sulimha Accounts (H2c) | ✔ | – | – | ✔ | – | – |

LHC's own screens are unchanged. Reception still sees no LHC amounts other than the guest's extras bill.

---

## 12. Phases

### H1: reservations, calendar, housekeeping, walk-in, USD rates (being built; no ledger change)
- **Migration 032_hotel_reservations.sql** (idempotent, only adds):
  - **tables:** `hotel_room_types`, `hotel_rooms`, `hotel_room_status_log` (insert-only trigger), `hotel_seasons`, `hotel_rates`, `hotel_channels`, `hotel_channel_room_map`, `hotel_reservations`, `hotel_reservation_events` (insert-only trigger), `hotel_room_blocks`, `hotel_room_nights` (unique table_id + night), `fx_rates`;
  - **columns:** `room_stays.reservation_id`, and on `hotel_settings` the check-in and check-out times, clean before check-in (on), Sulimha's name, address and PAN, the books start (2027-01-14) and the open room charge warning days (7);
  - **seeds:** the six room types, the rooms matched by name, the seven channels, the starting room statuses;
  - **the open-stay backfill** (4.2).
  - **Not touched:** the ledger, invoices, VAT and LHC's customers.
- **Routes:** 4.10. **Screens:** 4.9. **Job:** the NRB fetch in the API process (not in tests).
- **Tests:**
  - two bookings on one night of one room, including two at the same moment: one wins, the other gets 409;
  - a block cannot overlap a booking;
  - new dates and a room move keep the index;
  - check-in opens the stay with its reservation id, and every existing stay test passes unchanged;
  - a walk-in is one transaction;
  - check-out makes the room Dirty and it is never Ready on its own; reception can Start, Done and Ready;
  - check-in to a Dirty room needs the admin or a supervisor and a reason;
  - the OTA reference is unique per channel;
  - cancel and no-show release the nights;
  - the status log and reservation history are insert-only;
  - the pax cap and the admin's extra bed;
  - the roles;
  - the backfill makes an in-house guest's room unavailable, and an overstay still blocks;
  - the USD conversion and the carried-forward flag, manual entry and the NRB parse;
  - migration 032 runs twice without change.
- **Risks:**
  - POST /stays and the close route now write more (the existing stay tests guard them);
  - the calendar on a phone (a horizontal scroll with a sticky room column).
- **Hand checks:** at the end of the build report.

### H2a: folio, deposits, payments, invoices, credit notes, registers (no ledger change; built 2026-12-02)
- **Migration 034_hotel_folio.sql** (idempotent, only adds; NOT run yet):
  - `hotel_settings`: `sulimha_vat_enabled` (off), `sulimha_vat_start_date`, who and when; `sulimha_pan` = 108826304 where empty;
  - `hotel_reservations`: `nationality`, `id_type`, `id_no`;
  - tables: `hotel_charge_items`, `hotel_folio_lines`, `hotel_payments`, `hotel_invoices`, `hotel_invoice_lines`, `hotel_credit_notes`, `hotel_credit_note_lines`, `hotel_print_log`;
  - triggers: the documents, their lines, the folio lines and the print log are insert-only; a payment can only be voided.
  - **Not touched:** LHC's invoices, series, VAT and ledger; `orders` (no room-charge column: section 7 is deferred).
- **Routes:**
  - `GET /hotel/reservations/:id/folio`; `POST …/folio-lines`; `POST /hotel/folio-lines/:id/reverse`; `POST …/rate`;
  - `POST …/payments` (deposit or payment); `POST …/refund`; `POST …/forfeit`; `POST /hotel/payments/:id/void`;
  - `POST …/invoice`; `GET /hotel/invoices/:id`; `POST /hotel/invoices/:id/credit-notes`;
  - prints: `POST /hotel/invoices/:id/print`, `/hotel/credit-notes/:id/print`, `/hotel/payments/:id/print`, `/hotel/reservations/:id/statement` (each logs the print and returns the PDF);
  - `GET`/`POST`/`PATCH /hotel/charge-items`; `PATCH /hotel/settings` (the VAT switch);
  - `GET /reports/hotel-sales-register`, `/reports/hotel-payments`, `/reports/hotel-deposits`, and their Excel and PDF exports;
  - changed: check-in and the walk-in (`POST /stays`) check the guest's ID; `POST /stays/:id/close` runs the folio check; `POST /stays/:id/cancel` refuses a stay with money on its folio; dates, cancel and no-show keep invoiced nights.
- **Screens:** the booking's **Folio and invoice** dialog (with Check out); nationality and ID on the booking, Edit and the walk-in form; Hotel > **Sulimha registers**; Hotel > Settings > **Sulimha's VAT** and **Extra charges**.
- **Tests** (hotel2a.test.ts, 24): the VAT split to the paisa; the gap-free series under two invoices at once, separate from LHC's; a refusal takes no number; before and after the VAT date (SD- then SD-TI-), 13% on top of a rate without VAT; USD at the invoice date's rate, carried, frozen, refused without a rate; the insert-only and void-only triggers; part credits by line, never more than is left, the VAT of the rest; the reprint rule and numbering at the same moment; receipts, statement and credit note PDFs; deposits and their outcome by role; OTA collect; check-out refused until invoiced and paid, the admin's close with a reason, a stay with an empty folio; invoiced nights kept; the foreign guest's ID; café extras shown only; the roles; the sales register apart from LHC's; migration 034 twice.
- **Not in H2a:** section 7 (Add to room bill), the kitchen breakfast count, one-tap breakfast billing, the Owner page and email lines (section 8), and any posting.

### H2b: the books engine (only after LHC's ledger is live and one LHC month is closed)
- **Owner's note (2026-12-02), for H2b:** the OTA's commission is paid with a third party's card. Record it as an expense **paid by a third party** ("due to the relative"), with the OTA's commission invoice attached.
- **Opening balances** default to 0 and are editable later; Sulimha's books start 1 Magh 2083.
- **Migration (next free number) books:** `books`; `book` on accounts, journal_entries, posting_days and period_closes; ledger settings per book; Sulimha's chart (inactive until the accountant confirms).
- **Work:** the posting of section 6.4, the intercompany mirrors (5.2), and the start date rule (5.4).
- **Tests:**
  - **LHC's books are identical before and after** (accountsMonth.test.ts extended);
  - a Sulimha month (deposits, an invoice with an OTA share, a payout with commission and an exchange difference, a credit note, VAT switched on mid-month, reverse-and-repost, lock);
  - the mirrors;
  - documents before the start date never post.

### H2c: the Sulimha Accounts page
- **Migration (next free number) sulimha_accounts:** voucher series per type, chart editing fields, bank reconciliation lines, fixed asset register, `book` on expenses, suppliers, purchase bills and payroll.
- **Screens:** section 5.3. Payroll for Sulimha comes last.

### H3: reports and commissions
- **Migration (next free number) hotel_payouts:** `hotel_payouts`, `hotel_payout_allocations`.
- **Work:** section 9.
- **Tests:** occupancy, ADR and RevPAR on a hand-worked month; a payout over three bookings with a commission and an exchange difference; the aging; each export matches its screen.

### H4: iCal (approved 2026-12-03, built; section 10a)
- **Migration 038_hotel_ical.sql:** exports, feeds, events, conflicts (run by the owner 2026-12-03).
- **Work:** section 10a.
- **Tests:** the export has no guest data; imports make and release holds; a hold blocks a booking; a broken feed never deletes reservations.

---

## 13. Questions

**Answered on 2026-12-01:**
- **Owner:** O1 the rooms; O2 the times; O3 no-show by hand; O4 the deposit outcome is chosen at the cancellation; O5 the collect model per reservation with the channel's default; O7 inspection off; O8 and O9 Sulimha's banks, devices, cash box and the 1280 mirror; O10 no channel manager; O11 USD; O12 extras on the room bill.
- **Accountant:** A6 the selling rate of the invoice date; A7 Sulimha as the buyer, invoiced when the guest pays; A8 VAT taken out of the rate.

**Answered on 2026-12-02 (owner, H2a):** O14 Sulimha's PAN 108826304; the series SD-, SD-TI-, SD-CN-, SD-RC-; the collect modes when Sulimha collects (cash, Sulimha Nabil POS, Sulimha HBL POS), with OTA collect and agency credit as payments against the platform; the receiving bank per transfer (Nabil or HBL); café extras unchanged and shown only; the ID types and nationality list, an ID required for every foreigner; A4 PDFs; a deposit taken before Sulimha's VAT date for a stay invoiced after it gets VAT on the invoice date; part credits by line; reprints by the admin only; opening balances 0, editable later.

**Still open for the owner:**
- **O6** The platform room names for each platform, and our type for each (Settings → Channels).
- **O13** The commission % per channel (Settings → Channels).
- **O15** Rates per room type and season, NPR and USD (Settings → Rates); none are seeded.

**Still open for the accountant:**
- **A1** Approve the book approach (5.1) and the starting chart (6.1).
- **A2** Accrue room nights at a BS month end?
- **A3** Is any hotel charge VAT-exempt? TDS on OTA commission? Does the OTA charge VAT on its commission?
- **A4** Who keeps Sulimha's books in this app (5.3).
- **A5** Bank charges on OTA payouts in USD (S7000 or S7200).
- **A7a to A7e** (7.5), now for the deferred section 7.
- **A9 (v3):** the OTA-collected booking: the invoice names the guest and the platform's share is a receivable from the platform. Confirm.
- **A10 (v3):** a kept (forfeited) deposit: income without an invoice, or does it need one once Sulimha charges VAT?

---

## 14. What stays as it is
- **Café orders charged to a room:** breakfast billed to Sulimha at Rs 800 (VAT added once LHC is registered). Extras stay credit invoices on the guest until H2a replaces new ones with Add to room bill.
- **The stay rules:** the stay history, the guest rename and split rules, the points rules, promotion to member and archiving.
- **LHC's books:** LHC's ledger, VAT, invoice series, reports and exports. Their numbers are proven unchanged by test before H2b ships.
