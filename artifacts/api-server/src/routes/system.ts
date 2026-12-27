import { Router } from "express";
import { serverError } from "../lib/serverError";
import { db, loyaltyEmailVerificationsTable } from "@workspace/db";
import { gte, sql } from "drizzle-orm";
import { authenticate, requireAdmin } from "../middlewares/auth";

const router = Router();

const CLOUDINARY_TTL_MS = 5 * 60_000;
let cloudinaryCache: { at: number; value: any } | null = null;

router.get("/system/health", authenticate, requireAdmin, async (_req, res): Promise<void> => {
  try {
    // 1. Cloudinary usage via Admin API; kept 5 minutes (speed, fix-speed-2: it is an outside call of about a second on every Dashboard open)
    let cloudinary = cloudinaryCache && Date.now() - cloudinaryCache.at < CLOUDINARY_TTL_MS ? cloudinaryCache.value : null;
    if (!cloudinary) try {
      const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
      const apiKey = process.env.CLOUDINARY_API_KEY;
      const apiSecret = process.env.CLOUDINARY_API_SECRET;
      if (cloudName && apiKey && apiSecret) {
        const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString("base64");
        const r = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/usage`, {
          headers: { Authorization: `Basic ${auth}` },
          signal: AbortSignal.timeout(10000), // security-speed-audit: a slow Cloudinary never holds the Dashboard's health card
        });
        if (r.ok) {
          const d = await r.json() as any;
          cloudinary = {
            storageUsedGB: (d.storage?.usage ?? 0) / (1024 ** 3),
            storageLimitGB: 25,
            bandwidthUsedGB: (d.bandwidth?.usage ?? 0) / (1024 ** 3),
            bandwidthLimitGB: 25,
            creditsUsed: d.credits?.usage ?? 0,
            creditsLimit: d.credits?.limit ?? 25,
            creditsPercent: d.credits?.used_percent ?? 0,
          };
          cloudinaryCache = { at: Date.now(), value: cloudinary };
        }
      }
    } catch { /* non-critical */ }

    // 2. Email OTPs sent this month (from our own DB)
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const [emailResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(loyaltyEmailVerificationsTable)
      .where(gte(loyaltyEmailVerificationsTable.createdAt, monthStart));
    const emailsSentThisMonth = Number(emailResult?.count ?? 0);

    // 3. Database size
    const dbSizeRows = await db.execute(
      sql`SELECT pg_size_pretty(pg_database_size(current_database())) as size, 
          pg_database_size(current_database()) as bytes`
    );
    const dbSizeResult = (dbSizeRows as any).rows?.[0] ?? (dbSizeRows as any)[0] ?? {};
    const dbSize = {
      pretty: dbSizeResult?.size ?? "unknown",
      bytes: Number(dbSizeResult?.bytes ?? 0),
      limitBytes: 1024 ** 3,
    };

    // Neon DB size (same query, already connected)
    const neonSize = {
      pretty: dbSize.pretty,
      bytes: dbSize.bytes,
      limitBytes: 512 * 1024 * 1024, // 0.5 GiB Neon free limit
      percentUsed: Math.round((dbSize.bytes / (512 * 1024 * 1024)) * 100),
    };

    // Render wake status — measure how fast this very response is
    // (the fact we got here means Render is awake; we track startup time via a flag)
    const renderStatus = {
      awake: true,
      region: "Singapore (ap-southeast-1)",
      plan: "Free — sleeps after 15min idle",
      dashboardUrl: "https://dashboard.render.com",
    };

    res.json({
      cloudinary,
      email: {
        sentThisMonth: emailsSentThisMonth,
        limitPerMonth: 3000,
        percent: Math.round((emailsSentThisMonth / 3000) * 100),
      },
      database: neonSize,
      render: renderStatus,
      links: {
        railway: "https://railway.com/dashboard",
        vercel: "https://vercel.com/dashboard",
        render: "https://dashboard.render.com",
        neon: "https://console.neon.tech",
        resend: "https://resend.com/emails",
        cloudinary: "https://console.cloudinary.com",
      }
    });
  } catch (err) {
    serverError(res, err, "system health", "The system check could not be finished. Please try again in a minute.");
  }
});

export default router;