// Ask admin (help-tickets, migration 077): the checks on a question and an answer, no database. A ticket holds no customer
// or guest data: the popup says so, and text that looks like a phone number is refused (a 10-digit mobile number).
export const MAX_OPEN = 20;
export const MIN_TEXT = 5, MAX_TEXT = 1000, MAX_ANSWER = 2000;
export const NO_GUEST_DATA = "Do not write customers' or guests' names, phone numbers, room numbers or bill amounts. Write what you are trying to do.";
export const PHONE_WORDS = "This looks like a phone number. Leave out customers' and guests' details: write what you are trying to do.";
const PHONE = /(?:^|\D)(?:\+?977[\s-]?)?9[678]\d[\s-]?\d{3}[\s-]?\d{4}(?:\D|$)/;

const tidy = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : "").slice(0, max);
export const looksLikePhone = (s: string) => PHONE.test(s);

export function validateQuestion(b: any): { text: string; page: string; pageTitle: string | null } | { error: string } {
  const text = tidy(b?.text, MAX_TEXT + 1);
  if (text.length < MIN_TEXT) return { error: "Write what you are trying to do (a few words)." };
  if (text.length > MAX_TEXT) return { error: `Keep it under ${MAX_TEXT} letters.` };
  if (looksLikePhone(text)) return { error: PHONE_WORDS };
  const raw = typeof b?.page === "string" ? b.page.trim() : "";
  const page = raw.startsWith("/") && !raw.startsWith("//") ? raw.slice(0, 200) : "/";
  const pageTitle = tidy(b?.pageTitle, 80) || null;
  return { text, page, pageTitle };
}

export function validateAnswer(b: any): { answer: string } | { error: string } {
  const answer = tidy(b?.answer, MAX_ANSWER + 1);
  if (!answer) return { error: "Write the answer first." };
  if (answer.length > MAX_ANSWER) return { error: `Keep the answer under ${MAX_ANSWER} letters.` };
  if (looksLikePhone(answer)) return { error: PHONE_WORDS };
  return { answer };
}

// a question or answer in an activity line: the first words only
export const ticketWords = (s: string) => { const one = s.replace(/\s+/g, " ").trim(); return one.length > 80 ? `${one.slice(0, 77)}...` : one; };
