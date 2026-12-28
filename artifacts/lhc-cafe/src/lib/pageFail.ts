// fix-pay-back-load (owner, 2026-12-28): a page whose code could not be downloaded is a network failure; anything else
// thrown while a page draws is a fault in the page. Each gets its own message, so a code fault never says "check the internet".
export class PageCodeLoadError extends Error {
  constructor(cause: unknown) { super("The page's code could not be downloaded.", { cause }); this.name = "PageCodeLoadError"; }
}

export function pageFailText(error: unknown): { title: string; hint: string } {
  return error instanceof PageCodeLoadError
    ? { title: "This page could not be loaded.", hint: "Check the internet connection, then reload." }
    : { title: "Something went wrong on this page.", hint: "Reload the page. If it happens again, tell the admin what you pressed." };
}
