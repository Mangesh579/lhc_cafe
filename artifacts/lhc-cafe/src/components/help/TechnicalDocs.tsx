// The technical documents (Build 3 Part B, procedure 6 ढ): the user manual from docs/help/*.md, searchable and printable.
// Since help-guides they sit under Help > Technical documents. ?topic=<slug> opens one topic (the "?" links), ?docs=1 the
// whole manual; the filter box searches every topic's title and text; Print prints what is shown.
import { useMemo, useState } from "react";
import { Link, useSearch, useLocation } from "wouter";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Printer, Search } from "lucide-react";
import { HELP_TOPICS, helpHref, type HelpTopic } from "@/lib/help";
import { Markdown } from "@/components/help/Markdown";

export const DOCS = "/help?docs=1";
const matches = (t: HelpTopic, q: string) => !q || `${t.title}\n${t.body}`.toLowerCase().includes(q);

export default function TechnicalDocs() {
  const params = new URLSearchParams(useSearch());
  const [, go] = useLocation();
  const one = params.get("topic");
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => HELP_TOPICS.filter(t => (needle ? matches(t, needle) : !one || t.slug === one)), [needle, one]);
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3 print:hidden">
        <p className="text-sm text-muted-foreground">The user manual: how SulimhaDesk works, for the front desk and the accounts.</p>
        <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="mr-1.5 h-4 w-4" aria-hidden="true" />Print {needle ? "these topics" : one ? "this topic" : "the manual"}</Button>
      </div>
      <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
        <nav aria-label="Help topics" className="space-y-3 print:hidden">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input type="search" aria-label="Filter the help" placeholder="Filter, e.g. reprint" className="pl-8" value={q} onChange={e => setQ(e.target.value)} />
          </div>
          {/* on a phone the list would push the text down: a dropdown instead */}
          <select aria-label="Help topic" className="h-10 w-full rounded-md border bg-background px-2 text-sm md:hidden" value={one ?? ""}
            onChange={e => { setQ(""); go(e.target.value ? helpHref(e.target.value) : DOCS); }}>
            <option value="">The whole manual</option>
            {HELP_TOPICS.map(t => <option key={t.slug} value={t.slug}>{t.title}</option>)}
          </select>
          <ol className="hidden space-y-0.5 text-sm md:block">
            <li><Link href={DOCS} className={`flex min-h-10 items-center rounded px-2 py-1.5 hover:bg-muted ${!one && !needle ? "font-semibold" : ""}`}>The whole manual</Link></li>
            {HELP_TOPICS.map(t => {
              const hit = matches(t, needle);
              return <li key={t.slug}><Link href={helpHref(t.slug)} onClick={() => setQ("")} aria-current={one === t.slug && !needle ? "page" : undefined}
                className={`flex min-h-10 items-center rounded px-2 py-1.5 hover:bg-muted ${one === t.slug && !needle ? "bg-muted font-semibold" : ""} ${hit ? "" : "opacity-40"}`}>{t.title}</Link></li>;
            })}
          </ol>
        </nav>
        <main className="min-w-0 space-y-8">
          {shown.length === 0 && <p className="text-sm text-muted-foreground">No topic mentions "{q}". Try another word.</p>}
          {shown.map((t, n) => (
            <article key={t.slug} id={t.slug} className={`space-y-3 ${n ? "border-t pt-6 print:break-before-page print:border-0" : ""}`}>
              <h2 className="text-xl font-semibold text-balance">{t.title}</h2>
              <Markdown source={t.body} />
            </article>
          ))}
        </main>
      </div>
    </div>
  );
}
