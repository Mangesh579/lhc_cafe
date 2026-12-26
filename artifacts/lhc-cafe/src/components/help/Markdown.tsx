// The Help's Markdown, rendered to React elements (no HTML is injected): headings, paragraphs, lists, tables, **bold**,
// *italic*, `code`, and [owner fill-ins] marked. Used by the technical documents and the task guides.
import type { ReactNode } from "react";

function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\])/g;
  let last = 0, m: RegExpExecArray | null, i = key;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={i++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={i++} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith("[")) out.push(<mark key={i++} className="rounded bg-amber-100 px-1 text-amber-900" title="To be filled in by the owner">{t}</mark>);
    else out.push(<em key={i++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type List = { ordered: boolean; items: { text: string; sub: List | null }[] };
export function Markdown({ source }: { source: string }) {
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
      {l.items.map((it, n) => /^Only if\b/.test(it.text)
        // a guide's optional detail under a step ("Only if paid by cheque: ...")
        ? <li key={n} className="list-none text-pretty text-muted-foreground">{inline(it.text)}</li>
        : <li key={n} className="text-pretty">{inline(it.text)}{it.sub ? renderList(it.sub) : null}</li>)}</Tag>;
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
