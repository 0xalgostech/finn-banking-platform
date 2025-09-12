import type { DatabaseSync } from "node:sqlite";
import type { FeatureConfig, UpdateFeatureRequest } from "@alignerr/contracts";

interface FeatureRow {
  key: string;
  name: string;
  description: string;
  enabled: number;
  max_transaction_limit_cents: number | null;
  version: number;
  updated_at: string;
  updated_by: string;
}

function toFeatureConfig(row: FeatureRow): FeatureConfig {
  return {
    key: row.key,
    name: row.name,
    description: row.description,
    enabled: row.enabled === 1,
    maxTransactionLimitCents: row.max_transaction_limit_cents,
    version: row.version,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

export class FeatureRepository {
  constructor(private readonly db: DatabaseSync) {}

  findAll(): FeatureConfig[] {
    const rows = this.db
      .prepare("SELECT * FROM features ORDER BY key ASC")
      .all() as unknown as FeatureRow[];
    return rows.map(toFeatureConfig);
  }

  findByKey(key: string): FeatureConfig | null {
    const row = this.db
      .prepare("SELECT * FROM features WHERE key = ?")
      .get(key) as unknown as FeatureRow | undefined;
    return row ? toFeatureConfig(row) : null;
  }

  /**
   * Optimistic concurrency update: fails cleanly with null if expectedVersion does not match.
   */
  updateWithVersion(key: string, input: UpdateFeatureRequest): FeatureConfig | null {
    const existing = this.findByKey(key);
    if (!existing) {
      return null;
    }

    const nextEnabled = input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled ? 1 : 0;
    const nextDescription = input.description ?? existing.description;
    const nextLimit =
      input.maxTransactionLimitCents !== undefined
        ? input.maxTransactionLimitCents
        : existing.maxTransactionLimitCents;
    const nextVersion = existing.version + 1;
    const updatedAt = new Date().toISOString();

    const result = this.db
      .prepare(
        `UPDATE features
         SET enabled = ?, description = ?, max_transaction_limit_cents = ?, version = ?, updated_at = ?, updated_by = ?
         WHERE key = ? AND version = ?`
      )
      .run(
        nextEnabled,
        nextDescription,
        nextLimit,
        nextVersion,
        updatedAt,
        input.updatedBy,
        key,
        input.expectedVersion
      );

    if (result.changes === 0) {
      return null;
    }

    return this.findByKey(key);
  }
}
