import type { FeatureConfig, UpdateFeatureRequest } from "@alignerr/contracts";
import type { PredictableCache } from "../infrastructure/cache/predictableCache.js";
import type { StructuredLogger } from "../infrastructure/observability/logger.js";
import type { FeatureRepository } from "../infrastructure/persistence/featureRepository.js";
import { AppError } from "./appError.js";

const ALL_FEATURES_CACHE_KEY = "features:all";
const featureItemCacheKey = (key: string) => `features:item:${key}`;

export class FeatureService {
  constructor(
    private readonly repository: FeatureRepository,
    private readonly cache: PredictableCache<FeatureConfig | FeatureConfig[]>,
    private readonly logger: StructuredLogger
  ) {}

  listFeatures(correlationId: string): { features: FeatureConfig[]; cacheStatus: "HIT" | "MISS" } {
    const cached = this.cache.get(ALL_FEATURES_CACHE_KEY);
    if (Array.isArray(cached)) {
      return { features: cached, cacheStatus: "HIT" };
    }

    const features = this.repository.findAll();
    this.cache.set(ALL_FEATURES_CACHE_KEY, features);
    for (const feature of features) {
      this.cache.set(featureItemCacheKey(feature.key), feature);
    }

    this.logger.info("feature-service", "features.cache_populated", correlationId, {
      count: features.length,
    });
    return { features, cacheStatus: "MISS" };
  }

  getFeature(key: string): FeatureConfig {
    const cached = this.cache.get(featureItemCacheKey(key));
    if (cached && !Array.isArray(cached)) {
      return cached;
    }

    const feature = this.repository.findByKey(key);
    if (!feature) {
      throw new AppError("NOT_FOUND", 404, `Feature '${key}' not found`);
    }

    this.cache.set(featureItemCacheKey(key), feature);
    return feature;
  }

  updateFeature(
    key: string,
    input: UpdateFeatureRequest,
    correlationId: string
  ): FeatureConfig {
    const existing = this.repository.findByKey(key);
    if (!existing) {
      throw new AppError("NOT_FOUND", 404, `Feature '${key}' not found`);
    }

    if (existing.version !== input.expectedVersion) {
      throw new AppError(
        "CONFLICT",
        409,
        `Version conflict for feature '${key}': expected ${input.expectedVersion}, current is ${existing.version}`,
        { expectedVersion: input.expectedVersion, currentVersion: existing.version }
      );
    }

    const updated = this.repository.updateWithVersion(key, input);
    if (!updated) {
      throw new AppError(
        "CONFLICT",
        409,
        `Concurrent update detected for feature '${key}'. Please refresh and retry.`
      );
    }

    // Explicit, deterministic invalidation on write so downstream workflows never read stale flags
    this.cache.invalidate(featureItemCacheKey(key));
    this.cache.invalidate(ALL_FEATURES_CACHE_KEY);

    this.logger.info("feature-service", "feature.updated", correlationId, {
      key: updated.key,
      enabled: updated.enabled,
      version: updated.version,
      maxTransactionLimitCents: updated.maxTransactionLimitCents,
      updatedBy: updated.updatedBy,
    });

    return updated;
  }
}
