// DEMO_MODE (owner, 2026-12-15): the start-up guard, and email in the demo never reaching the original recipient
import { describe, it, expect, afterEach, vi } from "vitest";
import { demoGuard, DEMO_DB } from "../lib/demo";
import { sendMail, mailDeps, demoMessage } from "../lib/mail";

describe("the start-up guard", () => {
  it("demo only on sulimhadesk_demo, and that database only in demo mode", () => {
    expect(demoGuard(true, DEMO_DB)).toBeNull();
    expect(demoGuard(false, "cafenexus")).toBeNull();
    expect(demoGuard(true, "cafenexus")).toMatch(/DEMO_MODE=true but the database is "cafenexus"/);
    expect(demoGuard(false, DEMO_DB)).toMatch(/DEMO_MODE is not true/);
  });
});

describe("email in the demo", () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; vi.restoreAllMocks(); });
  const guest = { to: ["guest@example.com", "owner@example.com"], subject: "Your receipt", html: "<p>Thank you</p>" };

  it("goes only to DEMO_EMAIL_TO, marked [DEMO], with the original recipients first", async () => {
    process.env.DEMO_MODE = "true"; process.env.DEMO_EMAIL_TO = "demo-inbox@example.com";
    const sent: any[] = []; vi.spyOn(mailDeps, "send").mockImplementation(async m => { sent.push(m); });
    expect(await sendMail(guest)).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(["demo-inbox@example.com"]);
    expect(JSON.stringify(sent[0].to)).not.toContain("guest@example.com");
    expect(sent[0].subject).toBe("[DEMO] Your receipt");
    expect(sent[0].html.startsWith("<p>Would have gone to: guest@example.com, owner@example.com</p>")).toBe(true);
  });
  it("with DEMO_EMAIL_TO unset nothing is sent", async () => {
    process.env.DEMO_MODE = "true"; delete process.env.DEMO_EMAIL_TO;
    const send = vi.spyOn(mailDeps, "send").mockResolvedValue(undefined);
    expect(await sendMail({ ...guest, to: "guest@example.com" })).toMatchObject({ sent: false, reason: "other" });
    expect(send).not.toHaveBeenCalled();
    expect(demoMessage(guest, undefined)).toBeNull();
  });
  it("outside the demo the email goes to its own recipients, unchanged", async () => {
    delete process.env.DEMO_MODE; process.env.DEMO_EMAIL_TO = "demo-inbox@example.com";
    const sent: any[] = []; vi.spyOn(mailDeps, "send").mockImplementation(async m => { sent.push(m); });
    await sendMail(guest);
    expect(sent[0]).toMatchObject({ to: guest.to, subject: "Your receipt", html: "<p>Thank you</p>" });
  });
});
