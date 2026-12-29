// The one place the app sends email (DEMO_MODE, owner 2026-12-15). In demo mode every message goes only to DEMO_EMAIL_TO,
// with "[DEMO]" before the subject and the original recipients as its first line; with DEMO_EMAIL_TO unset nothing is sent
// and a warning is logged. Every sender in the app calls sendMail, so no path can reach a real guest from the demo.
import { Resend } from "resend";
import { isDemo } from "./demo";
import { logger } from "./logger";

export const MAIL_TIMEOUT_MS = 15000;
export type Mail = { from?: string; to: string | string[]; subject: string; html: string };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// replaceable in tests; built at send time, so a missing RESEND_API_KEY fails only the email (QA 2026-12-02)
// Resend answers a refusal with { error } instead of throwing, so send hands that back (small-hardening-2)
export const mailDeps = {
  send: async (m: Required<Mail>): Promise<{ error?: { name?: string; statusCode?: number | null } | null } | void> =>
    new Resend(process.env.RESEND_API_KEY).emails.send(m as any),
};

// small-hardening-2: a send that did not happen says so, with its class. detail never holds the key or a recipient
// (Resend's own message can quote the address, so only its error name and status are kept)
export type MailFailure = "no_key" | "refused" | "timeout" | "other";
export type MailResult = { sent: true } | { sent: false; reason: MailFailure; detail: string };
export const MAIL_FAILURE_TEXT: Record<MailFailure, string> = {
  no_key: "the email key (RESEND_API_KEY) is not set on the server",
  refused: "the email service refused it",
  timeout: `the email service did not answer within ${MAIL_TIMEOUT_MS / 1000} seconds`,
  other: "the email service could not be reached",
};
class MailTimeout extends Error {}
const failed = (reason: MailFailure, detail: string): MailResult => {
  logger.warn({ reason, detail }, "email not sent");
  return { sent: false, reason, detail };
};

// pure: the message as the demo sends it, or null when it must not be sent
export function demoMessage(m: Mail, demoTo: string | undefined): Mail | null {
  if (!demoTo) return null;
  const was = (Array.isArray(m.to) ? m.to : [m.to]).join(", ");
  return { ...m, to: [demoTo], subject: `[DEMO] ${m.subject}`, html: `<p>Would have gone to: ${esc(was)}</p>${m.html}` };
}

export async function sendMail(m: Mail): Promise<MailResult> {
  let out: Mail | null = m;
  if (isDemo()) {
    out = demoMessage(m, process.env.DEMO_EMAIL_TO?.trim() || undefined);
    if (!out) { logger.warn({ subject: m.subject }, "DEMO_MODE: DEMO_EMAIL_TO is not set, so this email was not sent"); return { sent: false, reason: "other", detail: "DEMO_MODE without DEMO_EMAIL_TO" }; }
  }
  // security-speed-audit: Resend's SDK has no timeout of its own, so a hung call would hold its route (and the 10 pm email) for good
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, no) => { timer = setTimeout(() => no(new MailTimeout()), MAIL_TIMEOUT_MS); });
  try {
    const r = await Promise.race([mailDeps.send({ from: out.from ?? process.env.RESEND_FROM_EMAIL ?? "noreply@example.com", to: out.to, subject: out.subject, html: out.html }), timeout]);
    const e = r && r.error;
    if (e) return failed(e.name === "missing_api_key" ? "no_key" : "refused", `Resend: ${e.name ?? "error"}${e.statusCode ? ` (${e.statusCode})` : ""}`);
  } catch (e: any) {
    if (e instanceof MailTimeout) return failed("timeout", `Resend did not answer within ${MAIL_TIMEOUT_MS / 1000} seconds`);
    if (!process.env.RESEND_API_KEY) return failed("no_key", "RESEND_API_KEY is not set");
    return failed("other", String(e?.name ?? "Error")); // the class only: a message could quote the address
  } finally { clearTimeout(timer); }
  return { sent: true };
}
