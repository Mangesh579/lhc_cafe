// Events rewards (owner, 2026-12-13; migration 052): the pure rules of a claim. A guest's post (a Reel: views, or a Post:
// likes) on Facebook, TikTok or Instagram; the counts of the same post on several platforms add up; the claim gives the
// highest active reward of that kind the total reaches; each reward once per guest; a post link once by anyone; the goal
// within 3 weeks of posting; the three checks ticked by staff.
export const PLATFORMS = ["facebook", "tiktok", "instagram"] as const;
export type Platform = typeof PLATFORMS[number];
export type Kind = "reel" | "post";
export const WINDOW_DAYS = 21; // "within 3 weeks of posting"
export type Entry = { platform: string; link: string; count: number };
export type RewardRow = { id: number; kind: string; threshold: number; name: string; active: boolean; menuItemId: number | null; drinkMaxPrice: number | null };

const HOSTS: Record<Platform, RegExp> = { facebook: /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/, tiktok: /(^|\.)tiktok\.com$/, instagram: /(^|\.)(instagram\.com|instagr\.am)$/ };

// The same post written two ways is one link: no scheme, no "www."/"m.", no query or fragment, no trailing slash, lower case
// host. Returns null when it is not a link to the chosen platform.
export function linkKey(platform: string, raw: string): string | null {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|web|vm|vt)\./, "");
  const re = HOSTS[platform as Platform];
  if (!re || !re.test(host)) return null;
  const path = u.pathname.replace(/\/+$/, "");
  if (!path || path === "/") return null;
  // Facebook's video and photo links carry the post in the query (watch?v=, story.php?story_fbid=&id=, photo.php?fbid=)
  const keep = platform === "facebook" ? ["v", "story_fbid", "fbid", "id"].map(k => u.searchParams.get(k) ? `${k}=${u.searchParams.get(k)}` : null).filter(Boolean).join("&") : "";
  return `${host}${path}${keep ? `?${keep}` : ""}`;
}

export const sumCounts = (entries: Entry[]) => entries.reduce((t, e) => t + e.count, 0);

// the highest active reward of the kind the total reaches (null when none)
export function highestReward<T extends RewardRow>(rewards: T[], kind: Kind, total: number): T | null {
  return rewards.filter(r => r.active && r.kind === kind && r.threshold <= total).sort((a, b) => b.threshold - a.threshold)[0] ?? null;
}

// days from the post to the claim day (Nepal days, YYYY-MM-DD)
export const daysSince = (postDate: string, today: string) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${postDate}T00:00:00Z`)) / 86_400_000);

export type ClaimInput = { kind: string; postDate: string; entries: Entry[]; checks: { tagsUs?: boolean; mentionsUs?: boolean; withinWindow?: boolean } };
// Everything that stops a claim before the database is asked (the one-time rule and a reused link need the database)
export function claimProblems(c: ClaimInput, today: string): string[] {
  const out: string[] = [];
  if (c.kind !== "reel" && c.kind !== "post") out.push("Choose Reel (views) or Post (likes).");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.postDate ?? "")) out.push("Enter the date the post went up.");
  else if (c.postDate > today) out.push("The post date cannot be after today.");
  else if (daysSince(c.postDate, today) > WINDOW_DAYS) out.push(`The 3 weeks have passed: posted on ${c.postDate}, ${daysSince(c.postDate, today)} days ago (the goal must be reached within ${WINDOW_DAYS} days).`);
  if (!c.entries?.length) out.push("Add the post on at least one platform.");
  const keys = new Set<string>();
  for (const [i, e] of (c.entries ?? []).entries()) {
    const k = linkKey(e.platform, e.link ?? "");
    if (!PLATFORMS.includes(e.platform as Platform)) out.push(`Line ${i + 1}: choose Facebook, TikTok or Instagram.`);
    else if (!k) out.push(`Line ${i + 1}: that is not a link to a post on ${e.platform === "tiktok" ? "TikTok" : e.platform === "facebook" ? "Facebook" : "Instagram"}.`);
    else if (keys.has(k)) out.push(`Line ${i + 1}: the same link is entered twice.`);
    if (k) keys.add(k);
    if (!Number.isInteger(e.count) || e.count < 0) out.push(`Line ${i + 1}: the ${c.kind === "post" ? "likes" : "views"} are a whole number.`);
  }
  if (!c.checks?.tagsUs) out.push("Tick: the post tags our account.");
  if (!c.checks?.mentionsUs) out.push('Tick: the post mentions "Legendary House Cafe at Pimbahal".');
  if (!c.checks?.withinWindow) out.push("Tick: the goal was reached within 3 weeks of posting.");
  return out;
}
