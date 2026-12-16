// Test helper (Build 3 Part D): no XML parser is a dependency of the API, so the tests check well-formedness themselves
// A small well-formedness check: every tag closes in order, attributes are quoted, only the five XML entities are used
export function wellFormed(xml: string): string | null {
  const body = xml.replace(/^<\?xml[^?]*\?>\s*/, "").replace(/<!--[\s\S]*?-->/g, "");
  if (/&(?!amp;|lt;|gt;|quot;|apos;)/.test(body)) return "bare &";
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w.-]+="[^"<]*")*)\s*(\/?)>|<|>/g;
  let m: RegExpExecArray | null, roots = 0;
  while ((m = re.exec(body))) {
    if (m[0] === "<") return `stray < at ${m.index}`;
    if (m[0] === ">") return `stray > at ${m.index}`;
    if (m[1]) { if (stack.pop() !== m[2]) return `</${m[2]}> closes the wrong tag`; }
    else if (!m[4]) { if (!stack.length) roots++; stack.push(m[2]); }
    else if (!stack.length) roots++;
  }
  return stack.length ? `unclosed ${stack.join(",")}` : roots !== 1 ? `${roots} root elements` : null;
}

