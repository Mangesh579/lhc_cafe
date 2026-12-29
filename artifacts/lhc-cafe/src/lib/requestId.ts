import { useRef } from "react";

export function newRequestId(): string {
  const c: any = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

// fix-refund-twice: the number a money form sends as requestId. One per opening (it changes when `opened` changes), so a
// double tap or a retry sends the same one and the server counts it once; opening the form again makes a new one.
export function useRequestId(opened: unknown): string {
  const kept = useRef<{ opened: unknown; id: string } | null>(null);
  if (!kept.current || kept.current.opened !== opened) kept.current = { opened, id: newRequestId() };
  return kept.current.id;
}
