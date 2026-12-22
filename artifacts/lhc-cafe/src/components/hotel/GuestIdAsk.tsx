// Owner, 2026-12-07: at check-in the main guest's ID (type and number) is needed for every guest. When Check in is pressed
// and it is missing, this dialog opens right there (nationality, ID type, ID number; known values filled in; the first
// empty field focused). Saving resends the check-in with the ID, which the server saves in the same transaction.
// One host per page (<GuestIdAskHost />); any check-in path calls askGuestId() and waits for the answer (null = cancelled).
import { Why } from "@/components/ui/why";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { GuestIdFields, emptyGuestId, guestIdBody, isForeign, type GuestId } from "@/components/hotel/GuestIdFields";

type Ask = { title: string; value: GuestId; resolve: (v: ReturnType<typeof guestIdBody> | null) => void };
const hosts: ((a: Ask) => void)[] = []; // the latest mounted host answers (the Rooms tab mounts one inside the Hotel page's)

export function askGuestId(title: string, known: Partial<{ nationality: string | null; idType: string | null; idNo: string | null }> = {}): Promise<ReturnType<typeof guestIdBody> | null> {
  const value: GuestId = { ...emptyGuestId(), nationality: known.nationality ?? "", idType: known.idType || (isForeign(known.nationality) ? "passport" : "citizenship"), idNo: known.idNo ?? "" };
  const show = hosts[hosts.length - 1];
  if (!show) return Promise.resolve(null);
  return new Promise(resolve => show({ title, value, resolve }));
}

export function GuestIdAskHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [v, setV] = useState<GuestId>(emptyGuestId());
  useEffect(() => { const h = (a: Ask) => { setV(a.value); setAsk(a); }; hosts.push(h); return () => { hosts.splice(hosts.indexOf(h), 1); }; }, []);
  // focus the first empty field once the dialog is drawn
  useEffect(() => {
    if (!ask) return;
    const t = setTimeout(() => document.getElementById(!ask.value.nationality.trim() ? "ask-nat" : "ask-idn")?.focus(), 50);
    return () => clearTimeout(t);
  }, [ask]);
  const done = (r: ReturnType<typeof guestIdBody> | null) => { ask?.resolve(r); setAsk(null); };
  const ok = !!v.idType && !!v.idNo.trim();
  return (
    <Dialog open={!!ask} onOpenChange={o => { if (!o) done(null); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{ask?.title ?? "The guest's ID"}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">The main guest's ID is needed to check in. Children need none.</p>
        <form onSubmit={e => { e.preventDefault(); if (ok) done(guestIdBody(v)); }} className="space-y-3">
          <GuestIdFields idPrefix="ask" value={v} onChange={setV} required />
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => done(null)}>Back</Button>
            <Button type="submit" disabled={!ok}>Save and check in</Button>
              <Why text={!ok && "Choose the ID type and type its number first."} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
