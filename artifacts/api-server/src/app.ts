import express, { type Express } from "express";
import { clearOwnerCache } from "./lib/owner";
import cors from "cors";
import compression from "compression";
import { recordRequest } from "./lib/slowLog";
import pinoHttp from "pino-http";
import router from "./routes";
import { sanitizeBody } from "./middlewares/sanitize";
import { generalRateLimiter } from "./middlewares/rateLimit";
import { logger } from "./lib/logger";
import { redactIcalUrl } from "./lib/ical";
import { foreignKeyMessage } from "./lib/usage";


const app: Express = express();
app.set("trust proxy", 1);
// audit 2026-11-29: no "X-Powered-By: Express", and the standard headers for a JSON API (it is never framed, never
// sniffed, and sends no referrer). HSTS matters only over HTTPS, which Cloudflare provides in production.
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  next();
});

// speed 2026-11-30: replies are gzipped before they leave the café's internet line (JSON shrinks 80-90%); and every
// API call's time on the server is kept for the Speed card's "slowest calls"
app.use(compression());
app.use("/api", (req, res, next) => {
  const t0 = process.hrtime.bigint();
  res.on("finish", () => recordRequest(req.method, req.originalUrl ?? req.url ?? "", Number(process.hrtime.bigint() - t0) / 1e6));
  next();
});

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: redactIcalUrl(req.url?.split("?")[0] ?? ""), // H4: an export token never reaches the log
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map(o => o.trim())
  .filter(Boolean);

// Chrome asks before a public page (the app on Vercel) calls a private address (the optional café-network route)
app.use((req, res, next) => { if (req.headers["access-control-request-private-network"] === "true") res.setHeader("Access-Control-Allow-Private-Network", "true"); next(); });
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, server-to-server) —
    // browsers always send an Origin header for cross-site fetches, so this
    // only affects non-browser clients, not a security gap for your case.
    if (!origin || ALLOWED_ORIGINS.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error("Not allowed by CORS"));
    }
  },
  credentials: true,
  // speed 2026-11-30: every call carries an Authorization header, so the browser asks first (OPTIONS). Without maxAge
  // Chrome remembers the answer for 5 seconds, so most taps went through the tunnel twice; now for 2 hours (Chrome's cap)
  maxAge: 7200,
}));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(sanitizeBody);
app.use("/api", generalRateLimiter);

// step 8: any successful change clears the owner view's slower figures (the next refresh rebuilds them)
app.use("/api", (req, res, next) => { if (req.method !== "GET") res.on("finish", () => { if (res.statusCode < 400) clearOwnerCache(); }); next(); });
app.use("/api", router);

// audit 2026-11-29: an unexpected error answers JSON with no stack trace (Express's own page shows the stack unless
// NODE_ENV is production); the real error goes to the log
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const given = Number(err?.status ?? err?.statusCode);
  // QA 2026-12-02: a non-number in the path (/stays/abc, /expenses/abc ...) reached PostgreSQL as NaN: 22P02 is the caller's mistake, not a 500
  const badNumber = (err?.code ?? err?.cause?.code) === "22P02";
  // QA part 3: an amount too large for its column (22003, e.g. a course fee of 99,99,99,99,99,99,999) is the caller's mistake too
  const tooBig = (err?.code ?? err?.cause?.code) === "22003";
  // Build 20: a foreign key (23503: a delete something still points at, or a save pointing at something gone) is a plain 409,
  // never "Something went wrong" (production has the migrations' foreign keys; lib/usage.ts)
  const fk = (err?.code ?? err?.cause?.code) === "23503";
  const status = err?.message === "Not allowed by CORS" ? 403 : badNumber || tooBig ? 400 : fk ? 409 : given >= 400 && given < 500 ? given : 500;
  if (status >= 500) logger.error({ err, url: req.url?.split("?")[0], method: req.method }, "unhandled error");
  if (res.headersSent) { res.end(); return; }
  res.status(status).json({ error: status >= 500 ? "Something went wrong. Please try again." : status === 403 ? "Not allowed" : badNumber ? "A number in the request is not valid." : fk ? foreignKeyMessage(err?.cause?.code === "23503" ? err.cause : err) : tooBig ? "An amount is too large. Check the number of digits." : (err?.expose && err?.message) || "Bad request" });
});

export default app;
