// Build 4 / B4: the tables and fixtures shared by rowHistory.test.ts (PGlite) and dbProtectionPg.test.ts (a real PostgreSQL)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const TRACKED = ["hotel_reservations", "hotel_room_nights", "hotel_rates", "hotel_settings", "hotel_charge_items", "hotel_rooms", "hotel_room_types", "hotel_seasons",
  "hotel_channels", "hotel_channel_room_map", "hotel_room_blocks", "fx_rates", "hotel_payments", "hotel_platform_settlements", "hotel_commissions", "hotel_device_settlements",
  "hotel_cash_counts", "hotel_service_requests", "account_change_requests"];
// void-only or decided-once tables: their guard allows one kind of update and no delete
export const GUARDED: Record<string, string> = {
  hotel_payments: "status = 'void', void_reason = 'test', voided_by = 't', voided_at = now()",
  hotel_platform_settlements: "status = 'void', void_reason = 'test', voided_by = 't', voided_at = now()",
  hotel_device_settlements: "status = 'void', void_reason = 'test', voided_by = 't', voided_at = now()",
  hotel_cash_counts: "status = 'void', void_reason = 'test', voided_by = 't', voided_at = now()",
  hotel_commissions: "status = 'void', void_reason = 'test', voided_by = 't', voided_at = now()",
  account_change_requests: "status = 'approved', decided_by = 't', decided_at = now(), decision_note = 'ok'",
};
const OVERRIDE: Record<string, Record<string, string>> = {
  hotel_payments: { reservation_id: "1", kind: "'payment'", mode: "'cash'" },
  hotel_platform_settlements: { received_as: "'bank'", bank: "'nabil'" },
  hotel_commissions: { mode: "'billed'" },
  account_change_requests: { book: "'sulimha'", kind: "'rename'" },
  hotel_settings: { id: "2" }, // row 1 is the live settings row, made by migration 032
};
export const PROTECTED = ["hotel_invoices", "hotel_invoice_lines", "hotel_credit_notes", "hotel_credit_note_lines", "hotel_folio_lines", "hotel_print_log", "hotel_payments",
  "hotel_reservations", "hotel_reservation_events", "hotel_room_nights", "hotel_room_status_log", "hotel_platform_settlements", "hotel_platform_settlement_lines",
  "hotel_commissions", "hotel_device_settlements", "hotel_cash_counts", "account_change_requests", "audit_log", "journal_entries", "journal_lines", "voucher_sequences", "row_history"];
export const B4_MIGRATIONS = ["019_hotel_guests.sql", "032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "044_hotel_platform_settlements.sql",
  "045_hotel_usd_numbers_bundles.sql", "046_ledger_books.sql", "047_sulimha_chart.sql", "051_hotel_counter_sales.sql", "056_row_history.sql", "057_truncate_guard.sql", "058_billing_who_when.sql"];
export const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");

// a row with every NOT NULL column filled from its type (and the overrides above); returns the key value
export async function insertRow(query: (s: string) => Promise<any[]>, t: string): Promise<string> {
  const cols = await query(`SELECT column_name AS c, udt_name AS u FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${t}' AND is_nullable = 'NO' AND column_default IS NULL ORDER BY ordinal_position`);
  const val = (c: string, u: string) => OVERRIDE[t]?.[c] ?? ({ int4: "1", int8: "1", numeric: "1", date: "'2027-01-15'", bool: "true", timestamp: "now()", timestamptz: "now()" } as Record<string, string>)[u] ?? `'x ${c}'`;
  const extra = Object.entries(OVERRIDE[t] ?? {}).filter(([c]) => !cols.some(x => x.c === c));
  const names = [...cols.map(x => x.c), ...extra.map(([c]) => c)], vals = [...cols.map(x => val(x.c, x.u)), ...extra.map(([, v]) => v)];
  const key = t === "hotel_rooms" ? "table_id" : "id";
  const [r] = await query(`INSERT INTO ${t} (${names.join(", ")}) VALUES (${vals.join(", ")}) RETURNING ${key}::text AS k`);
  return r.k;
}
// an ordinary change: a text column that is not a guarded field gets " (edited)"
export async function editSql(query: (s: string) => Promise<any[]>, t: string, key: string): Promise<string> {
  const k = t === "hotel_rooms" ? "table_id" : "id";
  if (GUARDED[t]) return `UPDATE ${t} SET ${GUARDED[t]} WHERE ${k} = ${key}`;
  const [c] = await query(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${t}' AND udt_name = 'text' AND column_name NOT IN ('book') ORDER BY ordinal_position LIMIT 1`);
  if (c) return `UPDATE ${t} SET ${c.c} = COALESCE(${c.c}, '') || ' (edited)' WHERE ${k} = ${key}`;
  const [n] = await query(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${t}' AND udt_name IN ('int4', 'numeric') AND column_name <> '${k}' ORDER BY ordinal_position LIMIT 1`);
  return `UPDATE ${t} SET ${n.c} = COALESCE(${n.c}, 0) + 1 WHERE ${k} = ${key}`;
}

