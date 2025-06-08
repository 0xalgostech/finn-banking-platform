import { describe, expect, it } from "vitest";
import { PredictableCache } from "../../src/infrastructure/cache/predictableCache.js";

describe("PredictableCache", () => {
  it("tracks hits, misses, and deterministic TTL expiration", () => {
    let now = 1_000;
    const cache = new PredictableCache<string>({
      ttlMs: 500,
      maxEntries: 4,
      now: () => now,
    });

    expect(cache.get("k1")).toBeUndefined();
    cache.set("k1", "v1");
    expect(cache.get("k1")).toBe("v1");

    now += 499;
    expect(cache.get("k1")).toBe("v1");

    now += 1;
    expect(cache.get("k1")).toBeUndefined();

    const metrics = cache.getMetrics();
    expect(metrics.hits).toBe(2);
    expect(metrics.misses).toBe(2);
    expect(metrics.evictions).toBe(1);
    expect(metrics.hitRate).toBe(0.5);
  });

  it("evicts the least-recently-used entry when bounded capacity is reached", () => {
    const cache = new PredictableCache<number>({
      ttlMs: 10_000,
      maxEntries: 2,
    });

    cache.set("a", 1);
    cache.set("b", 2);
    // Access 'a' so 'b' becomes least-recently-used
    expect(cache.get("a")).toBe(1);

    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
    expect(cache.getMetrics().evictions).toBe(1);
  });

  it("explicitly invalidates keys and records invalidation count", () => {
    const cache = new PredictableCache<string>({
      ttlMs: 10_000,
      maxEntries: 4,
    });

    cache.set("flag:a", "enabled");
    cache.invalidate("flag:a");
    expect(cache.get("flag:a")).toBeUndefined();
    expect(cache.getMetrics().invalidations).toBe(1);
  });
});
