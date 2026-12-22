// The reason a button is greyed out, in one short line next to it (UI rules, docs/ui-audit.md). Renders nothing when there is none.
export function Why({ text, className = "" }: { text: string | false | null | undefined; className?: string }) {
  return text ? <p className={`basis-full col-span-full text-sm text-muted-foreground ${className}`}>{text}</p> : null;
}
