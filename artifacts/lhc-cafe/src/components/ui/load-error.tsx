import { Button } from "@/components/ui/button";

// A list or report that did not load (fix-failed-loads): never show an empty list that looks like "no data".
export const LOAD_ERROR_TEXT = "Could not load this list. Try again.";

export function LoadError({ onRetry, text = LOAD_ERROR_TEXT, className = "" }: { onRetry: () => void; text?: string; className?: string }) {
  return (
    <div role="alert" className={`flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-foreground ${className}`}>
      <span>{text}</span>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>Try again</Button>
    </div>
  );
}
