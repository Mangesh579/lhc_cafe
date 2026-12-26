// help-tickets: the Dashboard's count of questions waiting for the admin (for whoever sees the board: Help requests)
import { Link } from "wouter";
import { MessageCircleQuestion } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useAccess } from "@/lib/access";
import { useTicketSignal } from "@/lib/ticketSignal";

export function TicketsCard() {
  const { can } = useAccess();
  const tickets = useTicketSignal();
  if (!can("tickets") || tickets.open == null) return null;
  const n = tickets.open;
  return (
    <Card className={n ? "border-primary" : ""}>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <MessageCircleQuestion className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-muted-foreground">Questions to the admin</p>
            <p className="text-2xl font-bold">{n} <span className="text-sm font-normal text-muted-foreground">{n === 1 ? "question is" : "questions are"} waiting</span></p>
          </div>
        </div>
        <Link href="/tickets" className="inline-flex min-h-10 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted">{n ? "Answer questions" : "Open questions"}</Link>
      </CardContent>
    </Card>
  );
}
