// Help (help-guides, owner's brief 2026-12-25): plain task guides first, with a search box, listed by area. Each guide says
// "You can do this", that it goes for approval, that the login only approves it, that only the admin does it, or the permission
// it needs, with Ask admin; a guide ends with "Did this help?", whose No asks the admin
// with the guide's name filled in. The old user manual stays under "Technical documents" (?docs=1, and every ?topic= link),
// loaded only when opened. Guides: docs/guides/*.md (lib/guides.ts), searched in the browser (lib/guideSearch.ts).
import { lazy, Suspense, useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Search, CheckCircle2, Lock, ArrowLeft, Send } from "lucide-react";
import { useAccess } from "@/lib/access";
import { GUIDES, guideHref } from "@/lib/guides";
import { searchGuides, guideState, type Guide, type GuideState } from "@/lib/guideSearch";
import { Markdown } from "@/components/help/Markdown";
import { askAdmin, mayAsk } from "@/components/AskAdmin";

const TechnicalDocs = lazy(() => import("@/components/help/TechnicalDocs"));
const DOCS = "/help?docs=1";

// "do", "approval" (the login sends it for approval instead), "approves" (it only approves), "admin" (only the admin does it) or
// "needs" (lib/guideSearch.ts guideState)
function useGuideState() {
  const { can, page, role } = useAccess();
  return (g: Guide) => guideState(g, can, page, role);
}

function Status({ g, state }: { g: Guide; state: GuideState }) {
  const { role } = useAccess();
  if (state === "approval") return <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-sm font-medium text-amber-900"><Send className="h-4 w-4" aria-hidden="true" />You can do this, but it goes for approval</span>;
  if (state === "do") return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-sm font-medium text-emerald-800"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />You can do this</span>;
  // the words on the chip, and what Ask admin fills in
  const [chip, ask] = state === "approves" ? [g.approvesText, `${g.approvesText.split(".")[0]}, but I need to do this myself: ${g.title}. I need it because `]
    : state === "admin" ? (g.alsoRoles.includes("accountant") ? ["The admin or the accountant can do this.", `Please do this for me (the admin or the accountant can): ${g.title}. The details: `]
      : ["Only the admin can do this.", `Please do this for me (only the admin can): ${g.title}. The details: `])
    : [`Needs permission: ${g.needs}`, `I need ${g.needs} to do this: ${g.title}. I need it because `];
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-sm text-muted-foreground"><Lock className="h-4 w-4" aria-hidden="true" />{chip}</span>
      {mayAsk(role) && <Button size="sm" variant="outline" onClick={() => askAdmin(ask)}>Ask admin</Button>}
    </span>
  );
}

function GuideList() {
  const stateOf = useGuideState();
  const { role } = useAccess();
  const [q, setQ] = useState("");
  const found = useMemo(() => (q.trim() ? searchGuides(GUIDES, q) : GUIDES), [q]);
  const areas = useMemo(() => [...new Set(found.map(g => g.area))], [found]);
  const card = (g: Guide) => (
    <li key={g.id} className="rounded-lg border bg-card p-3 space-y-2">
      <Link href={guideHref(g.id)} data-tap className="inline-flex items-center text-base font-semibold underline-offset-4 hover:underline">{g.title}</Link>
      <p className="text-sm text-muted-foreground">For: {g.for}</p>
      <Status g={g} state={stateOf(g)} />
    </li>
  );
  return (
    <div className="space-y-4">
      <div className="max-w-xl space-y-1">
        <Label htmlFor="guide-q">What are you trying to do?</Label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input id="guide-q" type="search" autoFocus className="pl-8" placeholder="e.g. take an order, enter a supplier bill, कोठा बुक" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <p className="text-sm text-muted-foreground">Write it in your own words, in English or Nepali.</p>
      </div>
      {q.trim() && <p className="text-sm text-muted-foreground" role="status">{found.length ? `${found.length} guide${found.length > 1 ? "s" : ""} found, the best first.` : ""}</p>}
      {found.length === 0 && <div className="rounded-lg border border-dashed p-4 space-y-2">
        <p>No guide found for '{q.trim()}'.{mayAsk(role) ? "" : " Try other words."}</p>
        {mayAsk(role) && <Button variant="outline" onClick={() => askAdmin(`I could not find a guide for '${q.trim()}'. I am trying to `)}>Ask admin</Button>}
      </div>}
      {q.trim()
        ? <ul className="space-y-2">{found.map(card)}</ul>
        : areas.map(a => <section key={a} aria-labelledby={`area-${a}`} className="space-y-2">
            <h2 id={`area-${a}`} className="text-lg font-semibold">{a}</h2>
            <ul className="space-y-2">{found.filter(g => g.area === a).map(card)}</ul>
          </section>)}
    </div>
  );
}

function GuideView({ g }: { g: Guide }) {
  const stateOf = useGuideState();
  const { role } = useAccess();
  const [helped, setHelped] = useState<"yes" | null>(null);
  const state = stateOf(g);
  const related = g.related.map(id => GUIDES.find(x => x.id === id)).filter((x): x is Guide => !!x);
  return (
    <article className="max-w-3xl space-y-4">
      <Link href="/help" data-tap className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden="true" />All guides</Link>
      <div className="space-y-2">
        <h2 className="text-2xl font-serif font-bold text-balance">{g.title}</h2>
        <p className="text-sm text-muted-foreground">For: {g.for}</p>
        <p className="text-sm">Permission needed: {g.needs}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Status g={g} state={state} />
          {(state === "do" || state === "approval") && <Link href={g.page} data-tap className="inline-flex items-center text-sm font-medium underline underline-offset-4">Open the page</Link>}
        </div>
      </div>
      {g.before && <p className="rounded-md border bg-muted/50 px-3 py-2 text-sm"><span className="font-semibold">Before you start:</span> {g.before}</p>}
      <Markdown source={g.body} />
      {related.length > 0 && <section aria-labelledby="related" className="space-y-1">
        <h3 id="related" className="pt-3 text-base font-semibold">Related guides</h3>
        <ul className="list-disc pl-6">{related.map(r => <li key={r.id}><Link href={guideHref(r.id)} data-tap className="inline-flex items-center underline underline-offset-4">{r.title}</Link></li>)}</ul>
      </section>}
      <section aria-labelledby="helped" className="rounded-lg border p-3 space-y-2">
        <h3 id="helped" className="font-semibold">Did this help?</h3>
        {helped === "yes"
          ? <p className="text-sm" role="status">Thank you. Good luck with the work.</p>
          : <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={() => setHelped("yes")}>Yes, it helped</Button>
              {mayAsk(role)
                ? <Button variant="outline" onClick={() => askAdmin(`The guide "${g.title}" did not help me. I was trying to `)}>No, ask the admin</Button>
                : <span className="text-sm text-muted-foreground">If not, ask the person who gave you this login.</span>}
            </div>}
      </section>
    </article>
  );
}

export default function Help() {
  const params = new URLSearchParams(useSearch());
  const docs = params.has("docs") || params.has("topic");
  const id = params.get("guide");
  const guide = id ? GUIDES.find(g => g.id === id) : undefined;
  const tab = (href: string, label: string, on: boolean) => (
    <Link href={href} aria-current={on ? "page" : undefined}
      className={`inline-flex min-h-10 items-center rounded-md border px-4 text-sm font-medium ${on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>{label}</Link>
  );
  return (
    <div className="mx-auto max-w-5xl p-4 md:p-6 space-y-4">
      <div className="space-y-1 print:hidden">
        <h1 className="text-2xl font-serif font-bold text-balance">Help</h1>
        <p className="text-sm text-muted-foreground">Short guides for everyday tasks, step by step.</p>
      </div>
      <nav aria-label="Help sections" className="flex flex-wrap gap-2 print:hidden">
        {tab("/help", "Task guides", !docs)}
        {tab(DOCS, "Technical documents", docs)}
      </nav>
      {docs
        ? <Suspense fallback={<p className="text-sm text-muted-foreground">Loading the documents…</p>}><TechnicalDocs /></Suspense>
        : id && !guide ? <p>This guide is not there any more. <Link href="/help" className="underline">See all guides</Link>.</p>
        : guide ? <GuideView g={guide} /> : <GuideList />}
    </div>
  );
}
