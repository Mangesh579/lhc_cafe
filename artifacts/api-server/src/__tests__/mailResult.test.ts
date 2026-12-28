// small-hardening-2: sendMail reports a send that did not happen, with its class (no key, refused, timeout, other),
// and the detail never holds the API key or a recipient address
import { describe, it, expect, afterEach, vi } from "vitest";
import { sendMail, mailDeps } from "../lib/mail";

const m = { to: "guest@example.com", subject: "s", html: "h" };
const KEY = "re_secret_key_123";
describe("sendMail's result", () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; vi.restoreAllMocks(); });

  it("Resend's { error } answer is refused, with only its name and status", async () => {
    process.env.RESEND_API_KEY = KEY; delete process.env.DEMO_MODE;
    vi.spyOn(mailDeps, "send").mockResolvedValue({ error: { name: "validation_error", statusCode: 403, message: `You can only send to guest@example.com (${KEY})` } } as any);
    const r = await sendMail(m);
    expect(r).toEqual({ sent: false, reason: "refused", detail: "Resend: validation_error (403)" });
    expect(JSON.stringify(r)).not.toMatch(/guest@example\.com|re_secret/);
  });
  it("missing_api_key, or the SDK throwing with no key set, is no_key", async () => {
    delete process.env.DEMO_MODE; delete process.env.RESEND_API_KEY;
    vi.spyOn(mailDeps, "send").mockResolvedValueOnce({ error: { name: "missing_api_key", statusCode: 401 } } as any);
    expect(await sendMail(m)).toMatchObject({ sent: false, reason: "no_key" });
    vi.spyOn(mailDeps, "send").mockRejectedValueOnce(new Error("Missing API key"));
    expect(await sendMail(m)).toMatchObject({ sent: false, reason: "no_key" });
  });
  it("the real SDK with no key is no_key (not sent, no throw)", async () => {
    delete process.env.DEMO_MODE; delete process.env.RESEND_API_KEY;
    expect(await sendMail(m)).toMatchObject({ sent: false, reason: "no_key" });
  });
  it("any other throw is other, with the error's class only", async () => {
    process.env.RESEND_API_KEY = KEY; delete process.env.DEMO_MODE;
    vi.spyOn(mailDeps, "send").mockRejectedValue(new TypeError(`fetch failed for guest@example.com with ${KEY}`));
    const r = await sendMail(m);
    expect(r).toEqual({ sent: false, reason: "other", detail: "TypeError" });
  });
  it("a normal answer is sent", async () => {
    process.env.RESEND_API_KEY = KEY; delete process.env.DEMO_MODE;
    vi.spyOn(mailDeps, "send").mockResolvedValue({ data: { id: "x" }, error: null } as any);
    expect(await sendMail(m)).toEqual({ sent: true });
  });
});
