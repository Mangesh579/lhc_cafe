// Step 10 H2a (owner, 2026-12-02): nationality from a short list (or Other, typed), and the guest's ID: passport by default,
// citizenship, driving licence, voter ID or other, with its number. Optional on a booking; at check-in the main guest's ID
// is needed for every guest, Nepali or foreign (owner, 2026-12-07; the server checks it; GuestIdAsk asks for it).
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const NATIONALITIES = ["Nepal", "India", "China", "Bangladesh", "Sri Lanka", "Bhutan", "United States", "United Kingdom", "Canada", "Australia", "Germany", "France",
  "Netherlands", "Spain", "Italy", "Japan", "South Korea", "Thailand", "Malaysia", "Israel"];
export const ID_TYPES: [string, string][] = [["passport", "Passport"], ["citizenship", "Citizenship"], ["driving_licence", "Driving licence"], ["voter_id", "Voter ID"], ["other", "Other ID"]];
export const isForeign = (n: string | null | undefined) => !!n?.trim() && !["nepal", "nepali", "nepalese", "np"].includes(n.trim().toLowerCase());
export type GuestId = { nationality: string; idType: string; idNo: string };
export const emptyGuestId = (): GuestId => ({ nationality: "", idType: "passport", idNo: "" });
// what the server stores: an ID type only with a number
export const guestIdBody = (g: GuestId) => ({ nationality: g.nationality.trim() || null, idType: g.idNo.trim() ? g.idType : null, idNo: g.idNo.trim() || null });

const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";

export function GuestIdFields({ value, onChange, idPrefix, required = false }: { value: GuestId; onChange: (g: GuestId) => void; idPrefix: string; required?: boolean }) {
  const listed = value.nationality === "" || NATIONALITIES.includes(value.nationality);
  const star = required ? " *" : "";
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1"><Label htmlFor={`${idPrefix}-nat`}>Nationality</Label>
          <select id={`${idPrefix}-nat`} className={SELECT} value={listed ? value.nationality : "__other"} onChange={e => onChange({ ...value, nationality: e.target.value === "__other" ? " " : e.target.value })}>
            <option value="">Not asked yet</option>{NATIONALITIES.map(n => <option key={n} value={n}>{n}</option>)}<option value="__other">Other…</option>
          </select></div>
        {!listed && <div className="space-y-1"><Label htmlFor={`${idPrefix}-nat-o`}>Country</Label><Input id={`${idPrefix}-nat-o`} value={value.nationality.trimStart()} onChange={e => onChange({ ...value, nationality: e.target.value || " " })} autoFocus /></div>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1"><Label htmlFor={`${idPrefix}-idt`}>ID type{star}</Label>
          <select id={`${idPrefix}-idt`} className={SELECT} value={value.idType} onChange={e => onChange({ ...value, idType: e.target.value })}>{ID_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor={`${idPrefix}-idn`}>ID number{star}</Label><Input id={`${idPrefix}-idn`} value={value.idNo} onChange={e => onChange({ ...value, idNo: e.target.value })} /></div>
      </div>
      {!required && !value.idNo.trim() && <p className="text-xs text-muted-foreground">The main guest's ID is asked for at check-in.</p>}
    </div>
  );
}
