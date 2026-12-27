// security-speed-audit: the Speed card's p95 / p99 come from the request log of the last 24 hours, nearest rank, without
// the 5-second chime checks (they are most of the calls and would hide what staff feel).
import { describe, it, expect, beforeEach } from "vitest";
import { recordRequest, latencyPercentiles, __resetSlowLogForTests } from "../lib/slowLog";

const NOW = Date.parse("2026-12-27T06:00:00Z"), H = 3600e3;
beforeEach(() => __resetSlowLogForTests());

describe("latency percentiles", () => {
  it("nearest rank over 1..100 ms: p95 = 95, p99 = 99", () => {
    for (let ms = 1; ms <= 100; ms++) recordRequest("GET", `/api/orders/${ms}`, ms, NOW - H);
    expect(latencyPercentiles(NOW)).toMatchObject({ calls: 100, p95Ms: 95, p99Ms: 99 });
  });

  it("calls older than 24 hours and the chime checks are left out", () => {
    recordRequest("GET", "/api/menu-items", 5000, NOW - 25 * H);
    for (const u of ["/api/live-signal?orders=1", "/api/orders-signal", "/api/table-requests", "/api/help-tickets/signal", "/api/speed/ping"]) recordRequest("GET", u, 9000, NOW - H);
    recordRequest("GET", "/api/menu-items", 40, NOW - H);
    expect(latencyPercentiles(NOW)).toMatchObject({ calls: 1, p95Ms: 40, p99Ms: 40 });
  });

  it("no calls: null figures, not zero", () => {
    expect(latencyPercentiles(NOW)).toMatchObject({ calls: 0, p95Ms: null, p99Ms: null });
  });
});
