import { describe, expect, it } from "vitest";
import type { FeatureConfig } from "@alignerr/contracts";
import { PredictableCache } from "../../src/infrastructure/cache/predictableCache.js";
import { StructuredLogger } from "../../src/infrastructure/observability/logger.js";
import { createDatabase } from "../../src/infrastructure/persistence/database.js";
import { FeatureRepository } from "../../src/infrastructure/persistence/featureRepository.js";
import { FeatureService } from "../../src/services/featureService.js";

describe("FeatureService", () => {
  function setup() {
    const db = createDatabase(":memory:");
    const repo = new FeatureRepository(db);
    const cache = new PredictableCache<FeatureConfig | FeatureConfig[]>({
      ttlMs: 30_000,
      maxEntries: 32,
    });
    const logger = new StructuredLogger({ emitToStdout: false });
    const service = new FeatureService(repo, cache, logger);
    return { service, cache };
  }

  it("serves subsequent list reads from cache and invalidates immediately on update", () => {
    const { service, cache } = setup();

    const first = service.listFeatures("corr-1");
    expect(first.cacheStatus).toBe("MISS");
    expect(first.features.length).toBeGreaterThanOrEqual(4);

    const second = service.listFeatures("corr-2");
    expect(second.cacheStatus).toBe("HIT");

    const current = service.getFeature("instant_transfers");
    const updated = service.updateFeature(
      "instant_transfers",
      {
        enabled: false,
        expectedVersion: current.version,
        updatedBy: "qa-engineer",
      },
      "corr-3"
    );

    expect(updated.enabled).toBe(false);
    expect(updated.version).toBe(current.version + 1);
    expect(cache.getMetrics().invalidations).toBeGreaterThanOrEqual(2);

    const afterUpdate = service.listFeatures("corr-4");
    expect(afterUpdate.cacheStatus).toBe("MISS");
    const refreshed = afterUpdate.features.find((f) => f.key === "instant_transfers");
    expect(refreshed?.enabled).toBe(false);
  });

  it("rejects stale writes with optimistic version conflict", () => {
    const { service } = setup();
    const current = service.getFeature("card_freeze_controls");

    service.updateFeature(
      "card_freeze_controls",
      { enabled: false, expectedVersion: current.version, updatedBy: "ops-1" },
      "corr-a"
    );

    expect(() =>
      service.updateFeature(
        "card_freeze_controls",
        { enabled: true, expectedVersion: current.version, updatedBy: "ops-2" },
        "corr-b"
      )
    ).toThrow(/Version conflict/);
  });
});
