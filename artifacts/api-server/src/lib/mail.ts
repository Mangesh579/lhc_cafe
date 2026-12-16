// The one place the app sends email (DEMO_MODE, owner 2026-12-15). In demo mode every message goes only to DEMO_EMAIL_TO,
// with "[DEMO]" before the subject and the original recipients as its first line; with DEMO_EMAIL_TO unset nothing is sent
// and a warning is logged. Every sender in the app calls sendMail, so no path can reach a real guest from the demo.
import { Resend } from "resend";
import { isDemo } from "./demo";
import { logger } from "./logger";

export type Mail = { from?: string; to: string | string[]; subject: string; html: string };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// replaceable in tests; built at send time, so a missing RESEND_API_KEY fails only the email (QA 2026-12-02)
export const mailDeps = {
  send: async (m: Required<Mail>) => { await new Resend(process.env.RESEND_API_KEY).emails.send(m as any); },
};

// pure: the message as the demo sends it, or null when it must not be sent
export function demoMessage(m: Mail, demoTo: string | undefined): Mail | null {
  if (!demoTo) return null;
  const was = (Array.isArray(m.to) ? m.to : [m.to]).join(", ");
  return { ...m, to: [demoTo], subject: `[DEMO] ${m.subject}`, html: `<p>Would have gone to: ${esc(was)}</p>${m.html}` };
}

export async function sendMail(m: Mail): Promise<{ sent: boolean }> {
  let out: Mail | null = m;
  if (isDemo()) {
    out = demoMessage(m, process.env.DEMO_EMAIL_TO?.trim() || undefined);
    if (!out) { logger.warn({ subject: m.subject }, "DEMO_MODE: DEMO_EMAIL_TO is not set, so this email was not sent"); return { sent: false }; }
  }
  await mailDeps.send({ from: out.from ?? process.env.RESEND_FROM_EMAIL ?? "noreply@example.com", to: out.to, subject: out.subject, html: out.html });
  return { sent: true };
}
