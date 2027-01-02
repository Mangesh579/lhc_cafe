// reprint-approval: the Dashboard's count of reprint requests waiting, for whoever approves them
import { Link } from "wouter";
import { Printer } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useAccess } from "@/lib/access";
import { useTicketSignal } from "@/lib/ticketSignal";

// the menu is closed most of the time, so the waiting count also shows next to its button
export function ReprintsWaiting() {
  const n = useTicketSignal().reprints?.waiting;
  return n ? <Link href="/reprint-requests" className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-muted"><Printer className="h-4 w-4" aria-hidden="true" />{n}<span className="sr-only">{n === 1 ? "reprint request" : "reprint requests"} waiting</span></Link> : null;
}

export function ReprintsCard() {
  const { can } = useAccess();
  const n = useTicketSignal().reprints?.waiting;
  if (!can("reprints", "reprint_approve") || n == null) return null;
  return (
    <Card className={n ? "border-primary" : ""}>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <Printer className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-muted-foreground">Reprint requests</p>
            <p className="text-2xl font-bold">{n} <span className="text-sm font-normal text-muted-foreground">{n === 1 ? "request is" : "requests are"} waiting</span></p>
          </div>
        </div>
        <Link href="/reprint-requests" className="inline-flex min-h-10 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted">{n ? "Approve or reject" : "Open reprint requests"}</Link>
      </CardContent>
    </Card>
  );
}
