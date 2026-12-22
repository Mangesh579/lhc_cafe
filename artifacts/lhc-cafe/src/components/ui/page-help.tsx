// "What is this page for?" (owner's UI brief, docs/ui-audit.md): one collapsible line under a page's title, closed by default.
export function PageHelp({ children }: { children: React.ReactNode }) {
  return (
    <details className="group text-sm text-muted-foreground">
      <summary className="inline-flex min-h-10 cursor-pointer items-center gap-1 font-medium text-foreground/80 hover:text-foreground">What is this page for?</summary>
      <div className="mt-1 max-w-prose space-y-1 text-pretty">{children}</div>
    </details>
  );
}
