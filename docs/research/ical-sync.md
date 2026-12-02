# iCal calendar sync with booking platforms: research and design

Date: 2026-12-03. Question: how should the hotel app sync room calendars with Airbnb, Booking.com, Agoda, Vrbo and
others for free, using only iCal (.ics) links? Sources are RFCs and the platforms' own help pages. Where a platform
does not document something, this note says so. The plan this serves is in `docs/specs/step10-hotel.md` section 10
(H4).

Source status: the Airbnb, Vrbo and Agoda help pages and the RFCs were read in full. Booking.com's help pages refuse
automated reads (403 / no output), so Booking.com wording below comes from the search index of its own help page.
Check it in the Extranet before building.

## 1. The iCalendar format (RFC 5545)

All quotes from https://www.rfc-editor.org/rfc/rfc5545 unless noted.

### Lines
- "Content lines are delimited by a line break, which is a CRLF sequence". (3.1)
- "Lines of text SHOULD NOT be longer than 75 octets, excluding the line break." Long lines are split by "inserting a
  CRLF immediately followed by a single linear white-space character (i.e., SPACE or HTAB)". When reading, "Any
  sequence of CRLF followed immediately by a single linear white-space character is ignored". (3.1)
- Octets, not characters: a Nepali or emoji character is 2-4 bytes in UTF-8. Never fold inside a multi-byte
  character. "The default charset for an iCalendar stream is UTF-8". (3.1.4)

### Text escaping (3.3.11)
- Backslash, comma and semicolon in TEXT "MUST be escaped with a BACKSLASH character". A newline is written `\n`
  (or `\N`). "a COLON character in a "TEXT" property value SHALL NOT be escaped". Grammar:
  `ESCAPED-CHAR = ("\\" / "\;" / "\," / "\N" / "\n")`.

### Required calendar parts
- "An iCalendar object MUST include the "PRODID" and "VERSION" calendar properties. In addition, it MUST include at
  least one calendar component." (3.6) So an empty room still needs one event, or a valid feed with zero events is
  technically non-conformant. Many importers accept zero events; see 4.2 for why we send none and handle "empty"
  carefully when importing.
- In a VEVENT, `DTSTAMP` and `UID` are required (grammar in 3.6.1: "The following are REQUIRED, but MUST NOT occur
  more than once. dtstamp / uid").

### All-day dates and the checkout night
- Date values are `YYYYMMDD`, e.g. `19970714`. (3.3.4)
- All-day events "have a DATE value type for the "DTSTART" property instead of the default value type of DATE-TIME.
  If such a "VEVENT" has a "DTEND" property, it MUST be specified as a DATE value also." They "can span more than one
  date". (3.6.1)
- "The "DTSTART" property ... specifies the inclusive start of the event." "The "DTEND" property ... specifies the
  non-inclusive end of the event." With a DATE DTSTART and no DTEND or DURATION, "the event's duration is taken to be
  one day". (3.6.1)
- RFC example: an event "from June 28th, 2007 to July 8th, 2007 inclusively" has DTEND July 9th, "since the "DTEND"
  property specifies the non-inclusive end". (3.6.1)
- For a hotel: DTSTART = check-in date, DTEND = checkout date. Nights blocked = DTSTART up to DTEND minus one day.

### Times and time zones (3.3.5)
- Three DATE-TIME forms: floating ("not bound to any time zone in particular"), UTC (suffix `Z`), and local time with
  `TZID`. "The form of date and time with UTC offset MUST NOT be used."
- `VALUE=DATE` values have no time zone at all. That is what we want: a night is a calendar date at the hotel.

### Identity, revisions, cancellation
- UID: "the persistent, globally unique identifier for the calendar component." "The generator of the identifier MUST
  guarantee that the identifier is unique." RECOMMENDED form: something unique on the left of `@`, a domain on the
  right. (3.8.4.7)
- SEQUENCE: "When a calendar component is created, its sequence number is 0. It is monotonically incremented ... each
  time the "Organizer" makes a significant revision". (3.8.7.4)
- STATUS for events: `TENTATIVE`, `CONFIRMED`, `CANCELLED` ("Indicates event was cancelled."). (3.8.1.11)
- In practice the platforms below never say they send STATUS:CANCELLED. A cancelled booking just leaves the feed.

### RFC 7986 extras
https://www.rfc-editor.org/rfc/rfc7986
- `NAME`: "specifies the name of the calendar." Example `NAME:Company Vacation Days`. (5.1)
- `REFRESH-INTERVAL`: "a suggested minimum interval for polling for changes of the calendar data", type DURATION,
  example `REFRESH-INTERVAL;VALUE=DURATION:P1W`. (5.7)
- `SOURCE`: "a URI where calendar data can be refreshed from." (5.8)
- None of the platform pages say they read these. They are harmless to add to our export.

### Polite polling (RFC 9110)
https://www.rfc-editor.org/rfc/rfc9110
- If-None-Match makes a request conditional on the server's entity tag not matching. (13.1.2)
- If-Modified-Since: "Transfer of the selected representation's data is avoided if that data has not changed."
  "A recipient MUST ignore If-Modified-Since if the request contains an If-None-Match header field". (13.1.3)
- 304: the request "would have resulted in a 200 (OK) response if it were not for the fact that the condition
  evaluated to false", so the client reuses what it has. (15.4.5)
- So: store `ETag` and `Last-Modified` per feed, send both back, treat 304 as "unchanged, fetch succeeded".

## 2. What each platform documents

### Airbnb
Source: "Sync your home host calendar to other websites", https://www.airbnb.com/help/article/99
- Import refresh: the calendar "automatically updates every 3 hours". A Refresh button exists; requests to the other
  site are limited, so you may have to wait for the next automatic update.
- Import range: "We import up to 2 years of data."
- Import link must end in `.ics`; "other URLs won't work."
- An imported calendar cannot be paused; disconnect and reconnect instead.
- Export: nights you block, or that are booked on Airbnb, are blocked on the other calendar. Preparation time,
  advance notice and minimum-stay blocks also appear.
- Caveats on the same page: nights blocked on another calendar "may or may not be blocked on Airbnb"; connected
  calendars "may automatically update at different times".
- Not documented by Airbnb: the event text. Third-party PMS guides report that since December 2019 bookings export as
  `SUMMARY:Reserved` with a DESCRIPTION holding a reservation URL and the guest phone's last 4 digits, and that other
  blocks export as `Airbnb (Not available)`. Not a primary source; treat as observed behaviour that can change.
  (iPRO guide: https://iprosoftware.freshdesk.com/support/solutions/articles/4000207739)
- Not documented: how a cancellation appears. Assume the event disappears.

### Booking.com
Source: Partner Help, "How to import or export a calendar",
https://partnerhelp.booking.com/hc/en-us/articles/115005213509 (search-index wording, page not readable by tools)
- Where: Extranet, Rates & Availability (or Calendar), "Sync calendars", per room.
- Eligibility (from the page): "20 room types or less", "a maximum of 1 unit per room type", no "XML connectivity
  services like property management systems or channel managers", and "a maximum of 1 active rate plan".
- Export options: "You can decide to only sync bookings, or sync bookings and the days you are closed."
- Import: each imported calendar has "Sync now" and "Remove"; "We automatically import any synced calendars, but you
  can manually sync your imported calendars by clicking Import now."
- Timing: "Individual reservations made on other platforms won't sync immediately with your Booking.com calendar, and
  vice versa." No interval is given on the official page that we could read.
- Not documented by Booking.com: the event SUMMARY text (third parties report "CLOSED - Not available"), and how a
  cancellation appears.
- Impact here: 12 rooms. If a room type on Booking.com has more than one unit, iCal is not offered for it. Using iCal
  means listing each physical room as its own room type with one unit (an inference from the rule above; check the
  effect on the listing with the owner).

### Agoda
Source: Agoda Partner Hub, "How do I connect my Agoda calendar with other websites?",
https://partnerhub.agoda.com/how-do-i-connect-my-agoda-calendar-with-other-websites/
- "Calendar Connection is available for room types where the number of rooms is equal to 1 room."
- Export: Calendar, Calendar connections, "Copy calendar link" for the room type.
- Import: paste into "Other website link", name it, Import. Repeat per site.
- Refresh: "Calendar connections automatically refresh several times a day." Manual "Refresh connections" exists.
- If a room type grows from 1 room to several, "the calendar connection may be automatically deactivated".
- Agoda's developer docs warn that a channel manager plus Calendar Sync conflict: updates "would get overridden by the
  Cal Sync updates and would cause allotment errors" (overbooking).
  https://developer.agoda.com/supply/docs/how-to-identify-if-an-overbooking-is-caused-by-connectivity-issues-or-manual-override
- Not documented: event text, cancellation format.

### Vrbo (Expedia Group)
Source: "Sync your calendars with Vrbo", https://help.vrbo.com/articles/How-do-I-import-my-iCal-or-Google-calendar
- Import: "Calendars sync every 30 minutes"; new imports "may take up to 20 minutes to appear"; manual refresh exists.
- "You can import up to five calendars per property." Link must be `https://` ("If the URL starts with webcal,
  change it to https").
- Imported events block availability for dates booked elsewhere. They are not reservations.
- Export: Calendar, Settings, Availability, Calendar sync, "Export calendar". Contains blocked dates; tentative
  bookings only if "Include tentative bookings" is on, and "You should only include tentative bookings when exporting
  to a private calendar."
- Do not import a platform's own exported calendar back into itself ("you may experience payment issues").

### Expedia (hotels) and Trip.com
- Expedia hotel connectivity is through the Connectivity Partner Program, not iCal:
  https://developers.expediagroup.com/supply/lodging/cpp/overview . Expedia Group's iCal one-pager covers Vrbo only:
  https://go2.expediagroup.com/rs/443-YYQ-410/images/en_GB_2023-iCal-1Pager.pdf . No hotel iCal doc was found.
- Trip.com: no official eBooking iCal documentation found. Treat both as manual entry.

## 3. Limits to accept

- Polling, not push. Delays stack: Airbnb up to 3 h, Vrbo 30 min, Agoda "several times a day", Booking.com
  unspecified, plus our 15 min. A room can be sold twice in that window. (Sources in section 2.)
- Feeds carry dates only. No guest name, price or commission is documented in any platform feed above.
- Cancellations are not documented as STATUS:CANCELLED anywhere above. Expect the event to vanish.
- Platforms mix bookings and plain blocks (Airbnb exports prep-time and min-stay blocks; Booking.com can export
  "closed" days; Vrbo exports "blocked dates"). Only SUMMARY text, which is undocumented, can tell them apart.
- Echo loops: we export a block, the platform imports it, then re-exports it as its own "Not available" block, which
  we import back. Agoda and Vrbo warn against round-trips (sections 2.3, 2.4).

## 4. Recommendation for this app

### 4.1 Import: matching rules
- Key = (feed id, UID). Never match by dates alone. A UID is only unique within one platform's feed.
- New UID: create an iCal hold on each night DTSTART .. DTEND-1, and a "to complete" reservation for reception
  (channel = the feed's platform, room = the feed's room). Store SUMMARY and DESCRIPTION raw for reception.
- Same UID, new dates: move the hold. If the old hold already became a full reservation, do not move it; raise an
  alert instead.
- Vanished UID = cancellation, but only after it is missing from 2 consecutive successful fetches (N = 2, about
  30 min). Then release the hold and alert reception. If reception already completed the reservation, never delete it;
  flag "cancelled on platform?" for a human.
- What counts as a successful fetch: HTTP 200 with `BEGIN:VCALENDAR` and `END:VCALENDAR`, parses cleanly, under the
  size cap. A 304 counts as success with "no change". Anything else is a failed fetch and changes nothing.
- Empty-feed guard: if a feed that had 3+ future events suddenly has 0, hold all releases and alert, even on 200.
- Classify by SUMMARY (best effort, undocumented): "Reserved" or a reservation-looking text = booking; "Not
  available", "CLOSED", "Blocked" = block. Both block nights. Only bookings create a "to complete" reservation; blocks
  create a hold only. Keep the rule list editable and log unknown SUMMARY values.
- Ignore our own echoes: skip any event whose UID ends with our domain, and skip a block whose dates exactly match one
  of our own exported events for that room.
- Ignore past events (DTEND before today) and anything beyond 2 years (Airbnb's import window).
- Double booking: if an imported night overlaps any confirmed reservation or another feed's hold for the same room,
  do not drop either. Create both, mark the room-night "CONFLICT", show a red banner on the dashboard and the calendar,
  and notify the owner. Loud by default.

### 4.2 Export: what we publish
- One feed per room, URL `/api/public/ical/<secret>/<room>.ics` (as the spec says), `Content-Type: text/calendar;
  charset=utf-8`.
- One VEVENT per reservation or block, all-day: `DTSTART;VALUE=DATE` = check-in, `DTEND;VALUE=DATE` = checkout.
- `SUMMARY:Not available` for everything. No guest name, phone, price, channel or room notes. No DESCRIPTION.
- UID stable for the life of the reservation: `res-<reservationId>@sulimhadurbar.com`, `blk-<blockId>@...`. On a
  date change keep the UID, bump SEQUENCE, update DTSTAMP. On cancel, drop the event.
- Do not re-export holds that came from a platform's own feed back to that same platform (echo loop). Holds from
  platform A should go to platform B's feed.
- Add `NAME:Room 101` and `REFRESH-INTERVAL;VALUE=DURATION:PT15M` (harmless; not read by any documented platform).
- Send an `ETag` (hash of the body) and honour If-None-Match with 304.
- A room with nothing booked: send a valid VCALENDAR with no VEVENT. RFC 5545 wants at least one component, but an
  empty feed is the honest answer; test it on each platform before go-live.

### 4.3 Polling politeness
- Every 15 minutes per feed, with jitter (0-60 s) so 12 rooms x 4 platforms do not fire at once.
- Send If-None-Match and If-Modified-Since. Timeout 15 s connect+read. Follow up to 3 redirects, https only.
- Size cap 2 MB; abort beyond it.
- Backoff on failure: 15, 30, 60 min, then hourly. Alert after 3 h of failures (Airbnb's own refresh period), since a
  dead feed means silent double-booking risk.
- Set a plain `User-Agent` such as `SulimhaDurbar-PMS/1.0`. Store last success, last error and event count per feed.

### 4.4 Parsing pitfalls
- Unfold first (remove CRLF + one space/tab; also accept bare LF), then split lines, then unescape TEXT.
- Property names and parameters are case-insensitive; values may carry parameters (`DTSTART;VALUE=DATE:...`).
- DATE vs DATE-TIME: if a platform sends DATE-TIME, convert to the hotel date in Asia/Kathmandu (UTC+05:45) before
  taking the date. Floating times: treat as hotel local time.
- No DTEND: one night (RFC rule for DATE). DURATION instead of DTEND: add it.
- Multi-night events: expand to every night DTSTART .. DTEND-1. DTEND equal to DTSTART: treat as one night and log.
- Ignore RRULE events (log them); booking feeds should not use them.
- Use a maintained parser (e.g. `node-ical` or `ical.js`) rather than hand-rolled regex, but keep these rules in our
  own mapping code with tests.

## 5. Sample feeds

### Our export (illustrative; follows RFC 5545 exactly)
```
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Sulimha Durbar//Hotel PMS 1.0//EN
CALSCALE:GREGORIAN
NAME:Room 101
REFRESH-INTERVAL;VALUE=DURATION:PT15M
BEGIN:VEVENT
UID:res-4812@sulimhadurbar.com
DTSTAMP:20261203T091500Z
DTSTART;VALUE=DATE:20261220
DTEND;VALUE=DATE:20261223
SEQUENCE:0
SUMMARY:Not available
END:VEVENT
END:VCALENDAR
```
(Nights of 20, 21, 22 Dec blocked; checkout 23 Dec.)

### Airbnb style (illustrative; format NOT documented by Airbnb, shape from third-party reports)
```
BEGIN:VEVENT
DTSTART;VALUE=DATE:20261220
DTEND;VALUE=DATE:20261223
SUMMARY:Reserved
UID:<opaque id>@airbnb.com
DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/details/<code>\nPhone Number (Last 4 Digits): 1234
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20270105
DTEND;VALUE=DATE:20270106
SUMMARY:Airbnb (Not available)
UID:<opaque id>@airbnb.com
END:VEVENT
```
Documented: blocked/booked nights are exported, prep time and min-stay blocks included (help article 99).

### Booking.com style (illustrative; SUMMARY text NOT documented)
```
BEGIN:VEVENT
DTSTART;VALUE=DATE:20261220
DTEND;VALUE=DATE:20261223
UID:<opaque id>@booking.com
SUMMARY:CLOSED - Not available
END:VEVENT
```
Documented: export holds bookings only, or bookings plus closed days, by your choice.

### Vrbo / Agoda
Documented only as "blocked dates" (Vrbo) and bookings that block dates (Agoda). No event text is documented; use the
generic DATE event shape above and classify by SUMMARY with logging.

## 6. Security

- Export URL holds a random secret: 32 bytes from a CSPRNG, base64url (256 bits). Store only its hash. Compare in
  constant time.
- One secret per (room, platform) export, so one leaked link can be rotated without touching the others. "Rotate"
  issues a new link; the old one returns 404 at once.
- The feed exposes nothing but busy dates (4.2). Even a leaked link shows only occupancy.
- Rate-limit the public route per IP, log reads (last read time per link, as the spec says), no directory listing,
  `Cache-Control: private, max-age=300`.
- Import URLs from platforms are secrets too (they contain tokens). Store them like passwords: never in logs or error
  messages; show only the host in the UI.

## 7. Open questions for the owner
- Booking.com and Agoda need one unit per room type for iCal. Is splitting into 12 single-room types acceptable?
- N = 2 missed fetches before releasing a cancelled hold (about 30 min). Faster but riskier: N = 1.
- Who receives the "CONFLICT" alert: owner only, or owner and reception?
