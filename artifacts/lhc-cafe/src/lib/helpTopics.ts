// The Help topics' titles and the "?" links, without the topics' text, so a page with a "?" link does not carry the whole
// manual in its code (help-guides). The text is in lib/help.ts, used by the Help page only.
const index = Object.values(import.meta.glob("../../../../docs/help/topics.json", { import: "default", eager: true }))[0] as { topics: { slug: string; title: string }[] };
export const TOPIC_TITLES: { slug: string; title: string }[] = index.topics;

// The "?" link of a page or a Hotel tab: the topic it opens
export const HELP_FOR: Record<string, string> = {
  "hotel:today": "booking-check-in", "hotel:rooms": "booking-check-in", "hotel:bookings": "booking-check-in", "hotel:housekeeping": "booking-check-in",
  "hotel:guests": "folio", "hotel:desk": "counter-sales", "hotel:receivables": "payments", "hotel:commissions": "payments",
  "hotel:accounts": "day-month-close", "hotel:registers": "registers", "hotel:settings": "tax-invoice", "hotel:fx": "payments",
  "stay": "folio", "owner:backups": "backups", "data-export": "data-export",
};
export const helpHref = (slug: string) => `/help?topic=${encodeURIComponent(slug)}`;
