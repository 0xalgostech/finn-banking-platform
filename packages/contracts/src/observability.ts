import { z } from "zod";

export const LogLevelSchema = z.enum(["INFO", "WARN", "ERROR"]);
export type LogLevel = z.infer<typeof LogLevelSchema>;

export const StructuredLogEntrySchema = z.object({
  timestamp: z.string(),
  level: LogLevelSchema,
  event: z.string(),
  correlationId: z.string(),
  service: z.string(),
  metadata: z.record(z.unknown()),
});

export type StructuredLogEntry = z.infer<typeof StructuredLogEntrySchema>;

export const CacheMetricsSchema = z.object({
  hits: z.number().int().nonnegative(),
  misses: z.number().int().nonnegative(),
  invalidations: z.number().int().nonnegative(),
  evictions: z.number().int().nonnegative(),
  size: z.number().int().nonnegative(),
  hitRate: z.number().min(0).max(1),
});

export type CacheMetrics = z.infer<typeof CacheMetricsSchema>;

export const ObservabilitySnapshotSchema = z.object({
  status: z.enum(["HEALTHY", "DEGRADED"]),
  uptimeSeconds: z.number().nonnegative(),
  totalRequests: z.number().int().nonnegative(),
  errorRequests: z.number().int().nonnegative(),
  avgLatencyMs: z.number().nonnegative(),
  workflowCountsByState: z.record(z.number().int().nonnegative()),
  cache: CacheMetricsSchema,
  recentLogs: z.array(StructuredLogEntrySchema),
});

export type ObservabilitySnapshot = z.infer<typeof ObservabilitySnapshotSchema>;
