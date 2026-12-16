// In-app Help (Build 3 Part B, procedure 6 ढ): the user manual from docs/help/*.md, searchable and printable.
// ?topic=<slug> opens one topic (the "?" links); the filter box searches every topic's title and text; Print prints what
// is shown (one topic, the filtered topics, or the whole manual). The Markdown is rendered to React elements here (no HTML
// is injected): headings, paragraphs, lists, tables, **bold**, *italic*, `code`, and [owner fill-ins] marked.
import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearch, useLocation } from "wouter";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Printer, Search } from "lucide-react";
import { HELP_TOPICS, helpHref, type HelpTopic } from "@/lib/help";

function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\])/g;
  let last = 0, m: RegExpExecArray | null, i = key;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={i++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={i++} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith("[")) out.push(<mark key={i++} className="rounded bg-amber-100 px-1 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" title="To be filled in by the owner">{t}</mark>);
    else out.push(<em key={i++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type List = { ordered: boolean; items: { text: string; sub: List | null }[] };
function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0, k = 0;
  const LI = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
  // a list from line i at this indent; a deeper-indented item starts a sub-list of the item before it
  const listAt = (indent: number): List => {
    const list: List = { ordered: /^\d/.test(lines[i].trim()), items: [] };
    while (i < lines.length) {
      const m = lines[i].match(LI);
      if (!m || m[1].length < indent) break;
      if (m[1].length > indent && list.items.length) { list.items[list.items.length - 1].sub = listAt(m[1].length); continue; }
      list.items.push({ text: m[3], sub: null }); i++;
    }
    return list;
  };
  const renderList = (l: List): ReactNode => {
    const Tag = l.ordered ? "ol" : "ul";
    return <Tag key={k++} className={`${l.ordered ? "list-decimal" : "list-disc"} space-y-1 pl-6`}>
      {l.items.map((it, n) => <li key={n} className="text-pretty">{inline(it.text)}{it.sub ? renderList(it.sub) : null}</li>)}</Tag>;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      if (level > 1) blocks.push(level === 2 ? <h3 key={k++} className="pt-3 text-base font-semibold text-balance">{inline(h[2])}</h3> : <h4 key={k++} className="pt-2 font-semibold">{inline(h[2])}</h4>);
      i++; continue; // the topic's own title (#) is shown by the page
    }
    if (LI.test(line)) { blocks.push(renderList(listAt(line.match(/^\s*/)![0].length))); continue; }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith("|")) { if (!/^\|[\s:|-]+\|$/.test(lines[i])) rows.push(lines[i].split("|").slice(1, -1).map(c => c.trim())); i++; }
      blocks.push(<div key={k++} className="overflow-x-auto"><table className="w-full border-collapse text-sm">
        <thead><tr>{rows[0].map((c, n) => <th key={n} className="border-b px-2 py-1.5 text-left font-semibold">{inline(c)}</th>)}</tr></thead>
        <tbody>{rows.slice(1).map((r, n) => <tr key={n} className="border-b last:border-0">{r.map((c, m) => <td key={m} className="px-2 py-1.5 align-top">{inline(c)}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|\s*([-*]|\d+\.)\s|\|)/.test(lines[i])) para.push(lines[i++].trim());
    blocks.push(<p key={k++} className="text-pretty">{inline(para.join(" "))}</p>);
  }
  return <div className="space-y-2.5 text-sm leading-relaxed">{blocks}</div>;
}

const matches = (t: HelpTopic, q: string) => !q || `${t.title}\n${t.body}`.toLowerCase().includes(q);

export default function Help() {
  const params = new URLSearchParams(useSearch());
  const [, go] = useLocation();
  const one = params.get("topic");
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => HELP_TOPICS.filter(t => (needle ? matches(t, needle) : !one || t.slug === one)), [needle, one]);
  return (
    <div className="mx-auto max-w-5xl p-4 md:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-serif font-bold text-balance">Help: the user manual</h1>
          <p className="text-sm text-muted-foreground">SulimhaDesk, for Sulimha Durbar's front desk and accounts. Items in <mark className="rounded bg-amber-100 px-1 text-amber-900">[brackets]</mark> are filled in by the owner.</p>
        </div>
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
            onChange={e => { setQ(""); go(e.target.value ? helpHref(e.target.value) : "/help"); }}>
            <option value="">The whole manual</option>
            {HELP_TOPICS.map(t => <option key={t.slug} value={t.slug}>{t.title}</option>)}
          </select>
          <ol className="hidden space-y-0.5 text-sm md:block">
            <li><Link href="/help" className={`block rounded px-2 py-1.5 hover:bg-muted ${!one && !needle ? "font-semibold" : ""}`}>The whole manual</Link></li>
            {HELP_TOPICS.map(t => {
              const hit = matches(t, needle);
              return <li key={t.slug}><Link href={helpHref(t.slug)} onClick={() => setQ("")} aria-current={one === t.slug && !needle ? "page" : undefined}
                className={`block rounded px-2 py-1.5 hover:bg-muted ${one === t.slug && !needle ? "bg-muted font-semibold" : ""} ${hit ? "" : "opacity-40"}`}>{t.title}</Link></li>;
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
