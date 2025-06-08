import type { CacheMetrics } from "@alignerr/contracts";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Predictable bounded TTL cache with explicit invalidation and telemetry.
 * Avoids hidden background refreshes or magical implicit eviction semantics.
 */
export class PredictableCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private hits = 0;
  private misses = 0;
  private invalidations = 0;
  private evictions = 0;

  constructor(
    private readonly options: {
      ttlMs: number;
      maxEntries: number;
      now?: () => number;
    }
  ) {
    if (options.ttlMs <= 0) {
      throw new Error("Cache ttlMs must be positive");
    }
    if (options.maxEntries <= 0) {
      throw new Error("Cache maxEntries must be positive");
    }
  }

  private currentTime(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }

    if (this.currentTime() >= entry.expiresAt) {
      this.store.delete(key);
      this.evictions += 1;
      this.misses += 1;
      return undefined;
    }

    // Refresh insertion order for deterministic LRU behavior
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.options.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
        this.evictions += 1;
      }
    }

    this.store.set(key, {
      value,
      expiresAt: this.currentTime() + this.options.ttlMs,
    });
  }

  invalidate(key: string): void {
    if (this.store.delete(key)) {
      this.invalidations += 1;
    }
  }

  invalidateAll(): void {
    if (this.store.size > 0) {
      this.invalidations += this.store.size;
      this.store.clear();
    }
  }

  getMetrics(): CacheMetrics {
    const totalLookups = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      invalidations: this.invalidations,
      evictions: this.evictions,
      size: this.store.size,
      hitRate: totalLookups === 0 ? 0 : Number((this.hits / totalLookups).toFixed(4)),
    };
  }
}
