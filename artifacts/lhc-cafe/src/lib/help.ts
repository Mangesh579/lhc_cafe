// In-app Help (Build 3 Part B, procedure 6 ढ): the user manual is the Markdown files in docs/help/, one per topic, in the
// order of docs/help/topics.json. They are bundled at build time, so Help works whatever the API's state.
// api-server's helpTopics.test.ts checks every file is listed, loads and is not empty, and that HELP_FOR names real topics.
const files = import.meta.glob("../../../../docs/help/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const index = Object.values(import.meta.glob("../../../../docs/help/topics.json", { import: "default", eager: true }))[0] as { topics: { slug: string; title: string }[] };

export type HelpTopic = { slug: string; title: string; body: string };
export const HELP_TOPICS: HelpTopic[] = index.topics.map(t => {
  const key = Object.keys(files).find(k => k.endsWith(`/${t.slug}.md`));
  return { ...t, body: key ? files[key] : "" };
});

// The "?" link of a page or a Hotel tab: the topic it opens
export const HELP_FOR: Record<string, string> = {
  "hotel:today": "booking-check-in", "hotel:rooms": "booking-check-in", "hotel:bookings": "booking-check-in", "hotel:housekeeping": "booking-check-in",
  "hotel:guests": "folio", "hotel:desk": "counter-sales", "hotel:receivables": "payments", "hotel:commissions": "payments",
  "hotel:accounts": "day-month-close", "hotel:registers": "registers", "hotel:settings": "tax-invoice", "hotel:fx": "payments",
  "stay": "folio", "owner:backups": "backups", "data-export": "data-export",
};
export const helpHref = (slug: string) => `/help?topic=${encodeURIComponent(slug)}`;
