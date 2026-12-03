import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { createHash } from "node:crypto";
import type { Request } from "express";

// Every device in the café reaches the API from the café's one public IP (through the Cloudflare tunnel), so a limit
// per IP is a limit for the whole café. Audit 2026-11-29: four tills on Active Orders (a refresh every 2 seconds) used
// up 120 a minute, and every guest's phone shared the QR limit of 30. The limits are now per login and per table
// session, with a high per-IP ceiling kept as the backstop against floods.
const ip = (req: Request) => ipKeyGenerator(req.ip ?? "");
const hash = (s: string) => createHash("sha256").update(s).digest("base64url").slice(0, 22);

// Failed logins: 5 per 15 minutes per username from one network (the whole café shares one IP, so a limit per IP let
// five wrong passwords by anyone lock every staff member out), plus 30 per 15 minutes per IP for guessing across names.
// Successful logins do not count.
const authPerUser = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${ip(req)}|${String(req.body?.username ?? "").trim().toLowerCase().slice(0, 60) || `user:${req.headers.authorization ? hash(req.headers.authorization) : "-"}`}`,
  message: { error: "Too many login attempts. Please try again in 15 minutes." },
  skipSuccessfulRequests: true,
});
const authPerIp = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => `auth:${ip(req)}`,
  message: { error: "Too many login attempts from this network. Please try again in 15 minutes." },
  skipSuccessfulRequests: true,
});
export const authRateLimiter = [authPerIp, authPerUser];

// Per login (the bearer token), else per IP. A forged token is refused by authenticate right after, and the ceiling
// below still caps a client that rotates tokens.
const perLogin = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => { const a = req.headers.authorization; return a?.startsWith("Bearer ") ? `t:${hash(a)}` : `ip:${ip(req)}`; },
  message: { error: "Too many requests. Please slow down." },
});
const perIpCeiling = rateLimit({
  windowMs: 60 * 1000,
  limit: 3000,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => `ceil:${ip(req)}`,
  message: { error: "Too many requests from this network. Please slow down." },
});
export const generalRateLimiter = [perIpCeiling, perLogin];

// The public QR endpoints: per table session (header, body or query), else per IP; the same café-wide ceiling applies
const sessionOf = (req: Request) => {
  const h = req.headers["x-session-token"];
  const v = (typeof h === "string" && h) || (req.body && typeof req.body.sessionToken === "string" && req.body.sessionToken) || (typeof req.query.sessionToken === "string" && req.query.sessionToken) || "";
  return v ? `s:${hash(v)}` : `ip:${ip(req)}`;
};
// Step 10 H4: the public calendar export (platforms read it every few minutes to hours): per IP
export const icalExportRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => `ical:${ip(req)}`,
  message: "Too many requests.",
});
export const publicOrderRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: sessionOf,
  message: { error: "Too many requests. Please slow down." },
});
