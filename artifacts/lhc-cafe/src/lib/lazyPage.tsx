import { Component, Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PageCodeLoadError, pageFailText } from "./pageFail";

// speed (fix-speed-2, owner 2026-12-23): each page's code loads the first time it is opened, not all 32 at sign-in.
// A device still on an older build (staff pressed "Later" on the update notice) may ask for a file the new deploy no
// longer has: the page then reloads once to get the new build. A second failure within a minute is a real outage
// (no connection): it shows a message with Reload instead of looping.
const RELOADED_AT = "lhc_chunk_reload_at";

export function shouldReloadForChunk(now: number, last: string | null): boolean {
  return !last || now - Number(last) > 60_000;
}

export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => load().catch((e) => {
    if (shouldReloadForChunk(Date.now(), sessionStorage.getItem(RELOADED_AT))) {
      sessionStorage.setItem(RELOADED_AT, String(Date.now()));
      window.location.reload();
      return new Promise<never>(() => {}); // the reload replaces the page
    }
    throw new PageCodeLoadError(e);
  }));
}

class LoadFailed extends Component<{ children: ReactNode }, { failed: boolean; error: unknown }> {
  state = { failed: false, error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { failed: true, error }; }
  render() {
    if (!this.state.failed) return this.props.children;
    const text = pageFailText(this.state.error);
    return (
      <div role="alert" className="flex flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="font-medium">{text.title}</p>
        <p className="text-sm text-muted-foreground">{text.hint}</p>
        <Button onClick={() => window.location.reload()}>Reload the page</Button>
      </div>
    );
  }
}

// around the routes: a short "Loading..." while a page's code arrives the first time
export function PageLoader({ children }: { children: ReactNode }) {
  return (
    <LoadFailed>
      <Suspense fallback={<div className="flex items-center justify-center p-10 text-sm text-muted-foreground">Loading...</div>}>{children}</Suspense>
    </LoadFailed>
  );
}
