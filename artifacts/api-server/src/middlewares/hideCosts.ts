import { seesCosts } from "../lib/access";

const COST_KEYS = new Set(["unitCost", "costComplete", "costEstimated", "costPerUnit", "lastPurchasePrice", "lastPurchaseQty", "opCost", "costIncomplete", "missingCostPart"]);

function strip(v: any): any {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const out: any = {};
    for (const k of Object.keys(v)) {
      if (COST_KEYS.has(k)) continue;
      out[k] = strip(v[k]);
    }
    return out;
  }
  return v;
}

// Ingredient costs and profit figures: removed from every response unless the role has "See costs" on one of the router's
// pages (Build 11; before: the admin and the accountant, still the defaults)
export const hideCosts = (areas: string[]) => (req: any, res: any, next: any) => {
  const send = res.json.bind(res);
  res.json = (body: any) => (seesCosts(req, areas) ? send(body) : send(strip(body)));
  next();
};