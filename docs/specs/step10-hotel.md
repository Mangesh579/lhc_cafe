# Step 10: Sulimha Durbar hotel reservations and management (plan, not built)

For the owner and the accountant to approve. Written 2026-12-01. No code or database was changed for this plan.

Sources read: the owner's brief of 2026-12-01; the earlier stand-alone hotel PMS write-up (`Downloads/files/HOW_IT_WORKS.md`, "the previous plan"); this repo's Room Stays code (routes/stays.ts, pages/stays.tsx, lib/stayRules.ts, lib/stayEvents.ts, schema stays.ts), migrations 012 and 019, docs/specs/room-stays.md and stays-guests-3f.md, the ledger (schema ledger.ts, lib/glPosting.ts, lib/periodLock.ts), VAT (lib/salesVat.ts, lib/taxes.ts) and invoice numbering (lib/fiscal.ts).

---

## 1. The design in one paragraph

A **reservation** is new. It holds the dates, the room, the guest, who pays, the rate and the deposits. At check-in the reservation **opens the existing stay** (`room_stays`), exactly as reception opens one today, and from then on the stay works as it does now: the folio, the café extras and room orders, the included breakfast billed to Sulimha, the stay history and the guest rename rules. At check-out the stay closes as today, the reservation becomes Checked out, the room becomes **Dirty** by itself and housekeeping gets a task. A walk-in is a reservation made and checked in in one step. Double booking is refused **by the database**. Room nights, hotel extras and deposits go on a **Sulimha folio** and a **Sulimha tax invoice** (Sulimha's own PAN, VAT switch and invoice series), and post to **Sulimha's own books**, never to LHC's.

---

## 2. What exists today, and what this plan reuses or extends

| Exists today | Reused as it is | Extended |
|---|---|---|
| `cafe_tables` with `is_room` (the 12 rooms) | Rooms stay tables, so café orders can still be charged to a room | A new `hotel_rooms` row per room table (type, housekeeping status). `cafe_tables` itself is not changed |
| `room_stays` (one open stay per room, unique index `room_stays_one_open_idx`) | The stay is still "the guest is in the room" | `reservation_id` (null for stays opened before step 10) |
| `stay_events` (insert-only history) | Every new event is written here in the same transaction | New events: `reservation_linked`, `room_changed`, `extended`, `housekeeping_override` |
| `loyalty_customers` kind `hotel_guest`, and the check-in phone-matching rules (3f, Stays-fix) | A reservation's guest is the same customer record; matching, the confirmShared question, rename/split and promotion keep working | OTA and agency **payers** are customers too (kind `agency`, new), so their receivables have a sub-ledger |
| POST /stays (check-in), PATCH /stays/:id, POST /stays/:id/close, /cancel, /bill, /history, GET /stays/rooms, /guests | Kept with the same rules and answers, so existing tests stay green | POST /stays creates a walk-in reservation first, then the stay. Close also checks the Sulimha folio and sets the room Dirty |
| Charging a café order to a stay (routes/orders.ts `roomCharge`: `breakfast` to Sulimha at Rs 800, `extra` on the guest) | Unchanged: these are **LHC** sales | None |
| FolioDialog (pages/stays.tsx), the guest's extras bill | Unchanged (LHC's extras) | The stay screen shows two parts: **LHC extras** (as today) and the **Sulimha folio** (room nights, hotel charges, deposits) |
| Ledger (accounts, journal_entries/lines, posting_days, period_closes, ledger_settings, reverse-and-repost by revision, period lock) | The same engine and rules | A **book** dimension (section 5) so Sulimha's entries never mix with LHC's |
| VAT switch (ledger_settings vat_enabled / vat_start_date, saleVatOn, the TI- series) | The same rules: start date today or later, frozen on each document | One switch per **invoice profile** |
| Exports (lib/reports/exportDocs.ts: Excel and PDF from the same functions as the screen) | Same builder and header block | A Sulimha header per invoice profile |
| Role `reception` (Room Stays page only) | Reservations, check-in and check-out, deposits, printing | New role `housekeeping` (housekeeping screen only) |

The previous plan was a separate app. This plan takes its ideas (the exclusion constraint, the housekeeping flow, the check-out modal, the reports) and builds them **inside** Cafe Nexus on the existing tables.

---

## 3. Facts and mismatches to confirm (do not guess)

### 3.1 The rooms
Migration 012 (run by the owner) marked these 12 tables as rooms: **103, 104, 105, 106, 201, 202, 203, 301, 302, 303, 401, 402**.

The owner's type list:

| Type | Pax | Rooms on the owner's list |
|---|---|---|
| Heritage Twin | 2 | 103, 105, 106 |
| Heritage Queen Deluxe | 2 | 104 |
| Heritage Family Deluxe | 3 | 201, 203, **303** |
| Heritage King Deluxe | 2 | 202, **303** |
| Deluxe Suite | 2 | 301, 401 |
| Legendary Suite | 2 | 402 |

**Mismatch:** 303 is listed twice (Family and King) and **302 is not listed**. That gives 11 unique rooms against 12 in the app. Probably one of the two "303" entries is 302, but I will not guess. **Question O1:** what are the types of 302 and 303? The build will refuse to save room types until every one of the 12 rooms has exactly one type. On the server, `SELECT id, table_number, name FROM cafe_tables WHERE is_room ORDER BY name;` lists the rooms as they really are.

### 3.2 Rates
No rates are known. The public pages show only "from" prices, and **none are put in the app**. Rates are a table the admin fills in, per room type and per season (section 4.3). A booking for a night with no rate set asks for the rate by hand, and that is recorded in the reservation's history.

### 3.3 Times
Check-in at 1 PM and check-out at noon are **settings**, to confirm (O2). Breakfast is included by default, cooked to order from 7 to 10 AM. A visitor's breakfast or an extra breakfast is a charge: an LHC sale at menu prices, as today.

---

## 4. Reservations (phase H1)

### 4.1 Lifecycle
```
            check-in (room clean)          check-out (folio settled or to a payer)
Confirmed ───────────────────────► Checked in ───────────────────────────► Checked out
   │  │                                │ (room → Dirty, housekeeping task)
   │  └─► Cancelled (reason; deposit refund or kept per policy)
   └────► No show (after the arrival day; rules as Cancelled)
```
- **Confirmed** is the only starting state. A reservation is never deleted.
- **Check-in** is allowed from the arrival day (an early arrival moves the dates first). The room must be **Clean** or **Inspected**. Dirty, Cleaning or Out of order needs the admin or a supervisor, with a reason (`housekeeping_override` event). Check-in opens the `room_stays` row, writes `stay_events` "opened" with the reservation id, and sets the room **Occupied**.
- **Check-out** goes through the existing close route, plus these checks: the Sulimha folio is paid, or its balance goes to a payer that has an account (OTA or agency); the LHC extras are paid, as today. In the same transaction: reservation Checked out, stay closed, room **Dirty**, housekeeping task opened.
- **No show** is set by reception after the arrival day (O3: also automatic at noon the next day?). The nights are released.
- **Cancelled** and **No show** release the nights. What happens to a deposit is a policy (O4); the money moves are in section 6.

### 4.2 Double booking: refused by the database
Each reservation keeps one row per night in **`hotel_room_nights`** (`table_id`, `night` date, `reservation_id` or `block_id`, `kind` = reservation | block | ical_hold).
- A **unique index on (table_id, night)** makes two bookings of one room on one night impossible, even when two people press Save at the same moment. Cancelling or a no-show deletes the nights in the same transaction (the reservation row keeps its history).
- I chose this over the previous plan's `EXCLUDE USING gist (daterange)` because it needs no `btree_gist` extension, it works in the PGlite tests as it does on the server, and it also covers out-of-order blocks and iCal holds through the same index. Twelve rooms × 365 nights is about 4,400 rows a year.
- The same rows hold each night's **rate**, so changing room or extending a stay changes only the affected nights.

### 4.3 Room types, rates and channels
- **`hotel_room_types`:** name, max pax, active.
- **`hotel_rooms`:** `table_id` (unique) → `cafe_tables`, `room_type_id`, `housekeeping_status`, sellable.
- **`hotel_seasons`:** name, from, to (no overlaps). **`hotel_rates`:** room_type_id, season_id or none (the base rate), rate per night, extra adult or child rate, confirmed by. Edited by the admin. Front desk may type a rate for OTA and agency channels (the contract is outside the app); for direct and walk-in bookings the rate must match the table unless the admin overrides it. Every override is recorded.
- **`hotel_channels`:** code, name, kind (direct | walk_in | ota | agency), payer customer id (OTA and agency), collect model (`ota_collects` | `hotel_collects`, O5), default commission %.
- **`hotel_channel_room_map`:** channel, the platform's room name (e.g. "Heritage Deluxe", "Executive Double", "Luxury Room", "Presidential Suite"), room type. When reception enters an OTA booking, the platform's room name fills in the type. The mapping itself is the owner's to fill in (O6).

### 4.4 Who pays
**`hotel_reservation_payers`:** one row per payer (the guest, a platform, an agency), each with a share: a fixed amount, a %, or "the rest". There is always exactly one "rest" payer, the guest by default. The OTA's booking reference is required and is unique per channel. The commission is typed per booking (pre-filled from the channel's %) and may be corrected when the payout arrives.

### 4.5 Changes
- **Extend or shorten:** adds or removes nights (the unique index checks each new night). The open stay's `check_out` follows, with an `extended` event.
- **Change room:** future nights move to the new room. An in-house guest's `room_stays.table_id` changes too, with a `room_changed` event. Café orders are linked by `room_stay_id`, so they follow. The old room becomes Dirty, and the new room must be Clean.
- **Change dates before arrival:** all nights move.
- **Additional charges** (H2): laundry, airport pickup, extra bed, late check-out, damages. These are Sulimha folio lines from a charge list the admin edits, each marked VAT-able or not.

### 4.6 Walk-in
The Rooms tab keeps its check-in form. Saving it creates a walk-in reservation (channel `walk_in`, arrival today) and checks it in, in one transaction. Today's tests for POST /stays keep passing unchanged.

### 4.7 Housekeeping (state machine)
```
 Clean ──(check-in)──► Occupied ──(check-out: automatic)──► Dirty
   ▲                                                          │ housekeeping "Start"
   │                                                          ▼
 Inspected ◄──(supervisor "Inspect", optional)── Clean ◄── Cleaning ("Done")
 Out of order ◄──► (admin, with a block for the dates and a reason)
```
- Only check-out sets **Dirty**, and it does so automatically. **Only staff** (housekeeping, supervisor, admin) move a room out of Dirty. Reception can only report a room as Dirty.
- Every change writes **`hotel_room_status_log`** (insert-only, with a trigger like `stay_events`): who, when, from, to, and a reason when one is needed.
- An Out-of-order block writes `kind = block` nights, so it cannot overlap a booking. A block that collides is refused and the screen names the reservation to move.
- Whether to inspect before Ready is a setting (O7).

### 4.8 Screens (H1)
The **Room Stays** page gets tabs: **Rooms** (as today, with each room's housekeeping colour) · **Calendar** · **Reservations** · **Housekeeping** · **History** · **Guests** · **Settings** (admin).
- **Calendar:** one row per room, 14 or 30 nights across, with Today's arrivals and departures above it. Colours: confirmed, in house, checked out, block, iCal hold. Click an empty night to book; click a bar to open the reservation. Drag-and-drop waits until a later phase, because phones and tablets make it error-prone. H1 uses Move and Extend buttons with a confirmation.
- **Reservation form:** dates, room (only free rooms are offered), guests, channel, booking reference, platform room name (fills the type), rate, payers, notes, and the guest (search, or new with the 3f matching).
- **Housekeeping:** room cards with big buttons (Start, Done, Inspect, Report dirty), designed for a phone.

### 4.9 API (H1)
- `GET /hotel/calendar?from=&days=`, `GET /hotel/availability?from=&to=`
- `POST /hotel/reservations`, `GET/PATCH /hotel/reservations/:id`, `POST …/:id/move`, `…/:id/extend`, `…/:id/check-in`, `…/:id/cancel`, `…/:id/no-show`
- `GET /hotel/housekeeping`, `POST /hotel/rooms/:tableId/status`, `GET/POST /hotel/blocks`, `DELETE /hotel/blocks/:id` (only a future block)
- `GET/PUT /hotel/room-types`, `/hotel/rooms`, `/hotel/seasons`, `/hotel/rates`, `/hotel/channels`, `/hotel/channel-room-map`
- POST /stays (walk-in) and POST /stays/:id/close are extended as described in section 2.

---

## 5. Two businesses, two sets of books (phase H2, the main accounting decision)

Sulimha Durbar has its own PAN and VAT registration. Its room revenue, its guests' deposits and its OTA receivables **are not LHC's**, and must never appear in LHC's trial balance, P&L, VAT return or Balance Sheet. Today the ledger holds one business only (accounts keyed by code, and one ledger_settings row).

**Recommendation: a "book" on the ledger.**
- **`books`:** `lhc` and `sulimha`, each with its own start date, lock days and opening balances.
- **`accounts.book`:** Sulimha's chart uses its own codes with an `S` prefix (e.g. S4000), so the existing primary key (code) is kept.
- **`journal_entries.book`**, **`posting_days.book`**, **`period_closes.book`**, and **ledger_settings per book.** Every existing row is `lhc`.
- Every report, Post a day, the month close and the period lock take a book. The screens get a **book switch** (LHC / Sulimha), shown only to people who may see Sulimha's books.
- **Biggest risk:** each existing ledger query needs the book filter. A test checks that LHC's trial balance, P&L, Balance Sheet and VAT return come out identical before and after the change, on the full Poush 2083 month test (accountsMonth.test.ts).

**Intercompany (automatic mirror entries):**
- When LHC posts its breakfast invoice to Sulimha (Dr LHC 1300 Sulimha / Cr 4020), Sulimha's book gets **Dr S5100 Breakfast cost / Cr S2400 Payable to LHC**.
- When Sulimha pays LHC, LHC already records a receipt. Sulimha's book gets Dr S2400 / Cr bank.
- The card settlements LHC already tracks (1280 Receivable - Sulimha) get the matching payable on Sulimha's side (O8: does Sulimha want this mirrored, or kept by its own accountant?).

**Alternative (not recommended):** a separate database and app instance for Sulimha. That means two logins, no shared calendar or rooms, and twice the deployments.

**Question A1 (accountant):** approve the book approach and Sulimha's starting chart (section 6.1). Should LHC's accountant also keep Sulimha's books in this app?

---

## 6. Folio, invoice and posting (phase H2)

### 6.1 Sulimha's starting chart (draft, codes for the accountant)
| Code | Name |
|---|---|
| S1100 | Cash - front desk |
| S1200 / S1210 | Bank - Nabil / Bank - HBL (O9: Sulimha's real banks) |
| S1250 / S1260 | Card receivable - Sulimha Nabil POS / HBL POS |
| S1270 | QR receivable |
| S1300 | Guests receivable (sub-ledger: customer) |
| S1310 | OTA and agency receivable (sub-ledger: customer) |
| S1450 | Input VAT |
| S2100 | Payables (commission to hotel-collect OTAs, suppliers) |
| S2200 | Output VAT payable |
| S2360 | Advance deposits (sub-ledger: customer) |
| S2400 | Payable to LHC |
| S3000 / S3050 / S3200 | Owner's capital / Opening balance equity / Retained earnings |
| S4000 | Room revenue |
| S4100 | Other hotel income (pickup, laundry, extra bed, late check-out) |
| S4200 | Damages recovered |
| S4900 / S4950 | Room returns (credit notes) / Discounts allowed |
| S5100 | Breakfast cost (from LHC) |
| S6900 | OTA and agency commission |
| S7000 | Bank and card charges |
| S7050 | Cash short/over |

### 6.2 Invoice profiles
- **`invoice_profiles`:** legal name, address, PAN, VAT registered, VAT number, `vat_enabled`, `vat_start_date`, invoice prefix, the book it posts to.
- Two rows to start: **LHC** (its current details, which keep the current series and switch untouched) and **Sulimha Durbar**.
- **`profile_invoice_sequences`:** (profile, fiscal year, kind) → last number. It is gap-free, taken inside the invoice transaction, like `nextTaxInvoiceNumber`. Sulimha's series, e.g. `SD-2083/84-00001`, is separate from LHC's.
- **The profile is chosen per invoice:** the hotel check-out invoice defaults to Sulimha. Only the admin may pick another, with a reason.
- **VAT per profile works like the café's:** switched on by the admin with the VAT number, a start date today or later, the rate confirmed by the accountant, and "SWITCH ON VAT" typed. The decision is frozen on each invoice. Sulimha has no VAT today, so Sulimha invoices carry none until its switch is on.

### 6.3 The folio
- **`hotel_folio_lines`:** reservation, date, kind (room night | charge | discount), description, quantity, amount, VAT-able, created by.
  - Room-night lines come from the nights' rates; the rest are added by reception.
  - A line is never edited once invoiced. Before that, a correction is a negative line with a reason.
- **`hotel_payments`:** reservation, kind (deposit | payment | refund), payer, mode (cash, card machine, QR, bank transfer), reference, amount, who, when.
  - The mode list is Sulimha's (O9). LHC's cash drawer is never touched.
- **`hotel_invoices` + `hotel_invoice_lines`:** issued once at check-out (or earlier at the guest's request), with the profile, number, VAT frozen, the payer split, and status active | cancelled.
  - A cancellation is a **hotel credit note** (own series), never an edit, like the café's.
  - PDF: built on the server with the existing export builder, under the profile's header. Reprints say "COPY", and each reprint is logged (like bill_print_logs).

### 6.4 Posting (next day, the café's style: one entry per document, reverse-and-repost by revision, period lock per book)
| Event | Entry in Sulimha's book |
|---|---|
| Deposit received before check-in | Dr S1100/S12xx/S125x/S1270 · Cr **S2360 Advance deposits** (guest) |
| Check-out invoice | Dr **S1300** guest share, Dr **S1310** OTA/agency share (gross) · Cr **S4000** room nights, **S4100** charges, **S4200** damages, **S2200** VAT (when VAT is on) |
| Deposit applied to the invoice | Dr S2360 · Cr S1300 (guest) |
| Payment at check-out | Dr money · Cr S1300 (guest) |
| OTA collects from the guest: payout arrives (net) | Dr bank (net) + Dr **S6900 commission** · Cr **S1310** OTA (gross) |
| Hotel collects; OTA bills its commission later | Dr S6900 · Cr **S2100** OTA (supplier). When paid: Dr S2100 · Cr bank |
| Refund of a deposit | Dr S2360 (or S1300) · Cr money |
| Credit note | Dr S4000/S4100 + S2200 · Cr S1300/S1310 |
| Card machine settlement | Dr bank + S7000 fee · Cr S125x (like the café's) |

- **Revenue timing:** recognised on the invoice, at check-out, like the café's one entry per invoice. **A2 (accountant):** for a stay that runs over a BS month end, also accrue the nights already slept at the month end (Dr S1300/S1310 accrued / Cr S4000, reversed on the 1st)? My recommendation is yes, so the monthly P&L is right.
- **A change after the day is posted** reverses and re-posts on the day of the change. Locked or closed days refuse changes, as the café's do.
- **The posting checks** (like the café's): S1300 and S1310 equal their customer balances; S2360 equals deposits held; S2400 equals LHC's receivable from Sulimha.

---

## 7. Reports and commissions (phase H3)

Each report is a screen plus Excel and PDF, built from the same function, under the Sulimha header:
- occupancy % per night and per month, ADR, RevPAR, room revenue by room type;
- arrivals, departures and in-house lists (printable for the morning);
- reservations by channel, cancellations and no-shows;
- **commission by channel and month**, and an **OTA/agency receivable aging** with each expected payout and the bookings it covers;
- **Record payout:** one payout settles several bookings (like receipt allocation), and the commission difference is shown before saving;
- deposits held, and guest balances;
- housekeeping log, and rooms out of order;
- Sulimha's Day Book, General Ledger, Trial Balance, P&L and Balance Sheet, using the existing reports with the book switch.

---

## 8. OTA sync: what is possible for free (phase H4)

| Platform | Direct API for one hotel? | Cost / gate | iCal |
|---|---|---|---|
| **Booking.com** | **No.** Its FAQ says: "We don't accept direct connections from individual properties right now, but you can connect via a channel manager." The APIs are for Connectivity Partners, and the page also says new partner integrations are paused. [connect.booking.com](https://connect.booking.com/), [developers.booking.com](https://developers.booking.com/connectivity/docs) | No fee is stated for the API itself, but partner onboarding is required | Import and export under Rates & Availability → Sync calendars. Some guides say the option appears only for properties with **≤ 20 room types and one unit per room type**, which our hotel (several rooms per type) may not meet. [Hospitable](https://help.hospitable.com/en/articles/8709568-check-for-and-disconnect-an-imported-ical-from-booking-com), [PriceLabs](https://help.pricelabs.co/portal/en/kb/articles/how-to-sync-your-airbnb-and-booking-com-calendars) |
| **Agoda** | **No.** The YCS API is for Channel Manager Partners. [developer.agoda.com](https://developer.agoda.com/supply/docs/introduction) | Partner onboarding | YCS → Calendar → Calendar connections. It needs "not connected to a channel manager". [Hosthub](https://help.hosthub.com/en/articles/6731068-use-icalendars-to-sync-with-your-agoda-listing) |
| **Expedia** | **No.** It works through the Connectivity Partner Program, with an API licence and certification (virtual cards, PCI where applicable), at Expedia's sole discretion. [Expedia CPP](https://developers.expediagroup.com/supply/lodging/cpp/overview) | Partner programme | Documented for **Vrbo** (vacation rentals), not found for hotels in Partner Central. [Vrbo](https://help.vrbo.com/articles/How-do-I-import-my-iCal-or-Google-calendar) |
| **Trip.com** | **No public route found.** Connections are enabled by Trip.com's team for its connectivity partners. [Smoobu](https://support.smoobu.com/hc/en-us/articles/38213700277778-How-do-I-connect-Trip-com-to-Smoobu), [SabeeApp](https://www.sabeeapp.com/migrated/knowledge-base/connection-to-ctrip-trip.com) | Account manager | **No source found** that Trip.com offers iCal itself |
| **Airbnb** | No public API for a single host (connections are through software partners) | – | Import and export. It "automatically updates every 3 hours", with a manual Refresh, and the refreshes are rate-limited. [Airbnb help](https://www.airbnb.com/help/article/99) |

**Recommendation (free):**
1. **Manual entry is the core:** reception types each OTA booking with its reference, the platform room name (mapped to our type) and the commission. The unique reference per channel stops a booking being entered twice.
2. **iCal per room where the platform allows it (H4):**
   - **Export:** `https://api.sulimhadurbar.com/api/public/ical/<secret>/<room>.ics`, with one busy block per booked or blocked range. No guest names and no prices.
   - **Import:** each platform's link per room or listing, read every 30 minutes by the API. A new event makes an **iCal hold** night (orange on the calendar: "Agoda hold: enter the booking"); an event that disappears releases its hold, unless reception has already turned it into a reservation.
   - Each link has its own secret, can be replaced (revoking the old one), and logs its last read.

**Limits of iCal (to accept):**
- **Delay:** Airbnb about 3 hours; other platforms poll on their own timers of one to several hours. There is still a window for double bookings, so the reservation form warns when a hold exists.
- **Dates only:** no guest, price, commission, or who pays. Reception still enters those.
- **Platform rules:** Booking.com's option may not be offered for multi-unit room types, Agoda needs channel-manager mode off, and Expedia (hotels) and Trip.com show no iCal.
- **One-way per link:** two-way sync needs an import and an export on each side.

**Not planned:** any paid service. A **channel manager** (a certified partner that connects all five platforms with live two-way sync) is the only route to real-time availability, prices and bookings. It is a monthly cost, and the owner must approve it before anything is planned (O10).

---

## 9. Who does what

| | Admin | Supervisor | Reception | Housekeeping (new) | Accountant | Head barista, staff |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Calendar, reservations: view | ✔ | ✔ | ✔ | – | ✔ | – |
| Create, change, cancel, no-show | ✔ | ✔ | ✔ | – | – | – |
| Check in / check out (as today) | ✔ | ✔ | ✔ | – | – | – |
| Override the rate on a direct or walk-in booking | ✔ | – | – | – | – | – |
| Check in to a room that is not clean | ✔ | ✔ | – | – | – | – |
| Housekeeping: start, done, inspect | ✔ | ✔ | report dirty only | ✔ | – | – |
| Out-of-order blocks | ✔ | – | – | – | – | – |
| Deposits, payments at the desk | ✔ | ✔ | ✔ | – | ✔ | – |
| Refunds, credit notes, payouts, commissions | ✔ | – | – | – | ✔ | – |
| Invoice profiles, the Sulimha VAT switch | ✔ (switch) | – | – | – | ✔ (details) | – |
| Room types, rates, seasons, channels, mapping | ✔ | – | – | – | view | – |
| Sulimha's books and reports | ✔ | – | – | – | ✔ | – |

LHC's own screens are unchanged. Reception still sees no LHC amounts other than the guest's extras bill.

---

## 10. Phases

### H1: reservations, calendar, housekeeping, walk-in
- **Migration 032_hotel_reservations.sql:**
  - tables `hotel_room_types`, `hotel_rooms`, `hotel_seasons`, `hotel_rates`, `hotel_channels`, `hotel_channel_room_map`, `hotel_reservations`, `hotel_reservation_payers`, `hotel_room_nights` (unique table_id + night), `hotel_room_blocks`, `hotel_room_status_log` (insert-only trigger);
  - columns `room_stays.reservation_id` and `hotel_settings` check-in and check-out times;
  - customer kind `agency`.
  - Idempotent; no existing row changes. The rooms and types are filled from the screen after O1 is answered.
- **Routes:** section 4.9.
- **Screens:** section 4.8.
- **Tests:**
  - two bookings on one night of one room: one wins, the other gets 409, including two at the same moment;
  - a block cannot overlap a booking;
  - extend, move and change-room keep the index;
  - check-in opens the stay with its reservation id, and every stay rule test still passes;
  - check-out sets the room Dirty and opens a task;
  - Dirty → Clean only by staff, and reception gets 403;
  - check-in to a Dirty room needs an override with a reason;
  - a walk-in is one transaction;
  - the OTA reference is unique per channel;
  - cancel and no-show release the nights;
  - the status log is insert-only;
  - roles.
- **Risks:** POST /stays now also writes a reservation (kept answer-compatible, and the 3f and Stays-fix tests guard it); the calendar on a phone.
- **Hand checks:**
  - book two rooms;
  - try a double booking from two devices;
  - make a walk-in, check in, check out;
  - the room turns Dirty; housekeeping cleans it on a phone;
  - the Rooms tab and café room orders behave as before.

### H2: folio, deposits, invoice, ledger
- **Migration 033_hotel_folio_books.sql:**
  - `books`, and `book` on accounts, journal_entries, posting_days and period_closes;
  - ledger_settings per book (every existing row `lhc`);
  - Sulimha's chart (S-codes, inactive until the accountant confirms);
  - `invoice_profiles`, `profile_invoice_sequences`;
  - `hotel_folio_lines`, `hotel_payments`, `hotel_invoices`, `hotel_invoice_lines`, `hotel_credit_notes`.
- **Routes:**
  - folio lines;
  - deposits, payments and refunds;
  - `POST /hotel/reservations/:id/invoice`, `GET …/invoice.pdf` (reprint = COPY);
  - credit note;
  - invoice profiles and the VAT switch;
  - the book switch on Post a day, reports, the month close and lock.
- **Screens:** the stay and reservation folio (Sulimha part next to the LHC extras), the check-out modal (folio, deposits, payers, LHC extras status, payment), the invoice print, the profile settings.
- **Tests:**
  - **LHC's books are identical before and after** (accountsMonth.test.ts extended);
  - a Sulimha month: deposits, invoice with OTA share, commission, payout, credit note, VAT switched on mid-month, reverse-and-repost, lock;
  - the intercompany mirror for breakfasts;
  - the invoice series is gap-free under concurrency and separate per profile;
  - an invoice never edits;
  - check-out refused with an unpaid guest share.
- **Risks:** the book filter missing from a query (this is the main one; every ledger function gets a test); the invoice layout needs Sulimha's accountant.
- **Hand checks:**
  - deposit → check-in → charges → invoice PDF → payment → next-day posting;
  - Sulimha's trial balance balances; LHC's trial balance is unchanged;
  - reprint says COPY.

### H3: reports and commissions
- **Migration 034_hotel_payouts.sql:** `hotel_payouts`, `hotel_payout_allocations`.
- **Routes and screens:** section 7, with Excel and PDF.
- **Tests:**
  - occupancy, ADR and RevPAR on a hand-worked month;
  - a payout over three bookings with a commission difference;
  - the aging buckets;
  - each export matches its screen.
- **Hand checks:** the accountant compares one month with his own sheet.

### H4: iCal
- **Migration 035_hotel_ical.sql:** `hotel_ical_feeds` (export secrets, per room), `hotel_ical_imports` (url, channel, room, last read, last error).
- **Routes:**
  - the public `.ics` export (rate-limited, no personal data);
  - the import job in the API process (every 30 minutes; one run at a time);
  - the settings screen.
- **Tests:**
  - the export has no guest data;
  - an import makes holds and releases removed ones;
  - a hold blocks a booking with a clear message;
  - a broken feed shows its error and never deletes reservations.
- **Risks:** platform delays (section 8); a platform changing its feed.
- **Hand checks:** connect Airbnb (or whichever platform offers it) for one room; book there; the hold appears within the platform's delay.

---

## 11. Questions

**For the owner**
- **O1** The types of rooms **302 and 303** (the list names 303 twice and leaves out 302).
- **O2** Check-in 1 PM and check-out noon: confirm. Is there a fee for early check-in or late check-out?
- **O3** No-show: set by reception only, or automatically at noon the day after arrival?
- **O4** Cancellation and no-show policy for deposits: keep, refund in part, or refund in full (per channel)?
- **O5** For each platform: does the OTA collect from the guest and pay us out, or does the guest pay at the hotel and the OTA bill its commission?
- **O6** The platform room names for each of the five platforms, and our type for each.
- **O7** Inspection before a room is Ready: wanted?
- **O8** Card money on Sulimha's machines for café bills (already tracked by LHC as 1280): mirror it in Sulimha's books automatically?
- **O9** Sulimha's banks, card machines and QR, and whether the front desk has its own cash box (it must not be LHC's drawer).
- **O10** A paid channel manager: not planned. Say if you want a cost comparison later.
- **O11** Prices in NPR only, or USD for foreign guests too? (The previous plan had both. I recommend NPR only until asked.)
- **O12** Should a guest be able to put LHC café extras on the Sulimha folio and pay everything at the hotel desk? Today extras are paid to LHC before check-out. If yes, Sulimha collects for LHC and owes it the money (S2400).

**For the accountant**
- **A1** Separate books per business (section 5), and Sulimha's starting chart (6.1).
- **A2** Accrue room nights at a BS month end for in-house guests?
- **A3** VAT on room nights and charges once Sulimha is registered: 13% on top, and is any charge exempt? Is there TDS on OTA commission, and does the OTA charge VAT on its commission (input VAT)?
- **A4** Who keeps Sulimha's books in this app, and from which date (its own start date and opening balances)?
- **A5** Does an OTA payout in USD or with bank charges need its own lines (exchange difference, S7000)?

---

## 12. What stays as it is
- Café orders charged to a room: breakfast billed to Sulimha at Rs 800 (VAT added once LHC is registered), and extras as LHC credit invoices on the guest.
- The stay history, the guest rename and split rules, the points rules, promotion to member, archiving.
- LHC's ledger, VAT, invoice series, reports and exports. Their numbers are proven unchanged by test before H2 ships.

Nothing is built until this plan is approved.
