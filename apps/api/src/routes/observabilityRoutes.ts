import { Router } from "express";
import type { FeatureConfig, ObservabilitySnapshot } from "@alignerr/contracts";
import type { PredictableCache } from "../infrastructure/cache/predictableCache.js";
import type { StructuredLogger } from "../infrastructure/observability/logger.js";
import type { MetricsCollector } from "../infrastructure/observability/metrics.js";
import type { BankingRepository } from "../infrastructure/persistence/bankingRepository.js";

export function createObservabilityRoutes(deps: {
  logger: StructuredLogger;
  metrics: MetricsCollector;
  cache: PredictableCache<FeatureConfig | FeatureConfig[]>;
  bankingRepo: BankingRepository;
}): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({ status: "HEALTHY", timestamp: new Date().toISOString() });
  });

  router.get("/snapshot", (_req, res) => {
    const summary = deps.metrics.getSummary();
    const snapshot: ObservabilitySnapshot = {
      status: summary.errorRequests > 10 ? "DEGRADED" : "HEALTHY",
      uptimeSeconds: summary.uptimeSeconds,
      totalRequests: summary.totalRequests,
      errorRequests: summary.errorRequests,
      avgLatencyMs: summary.avgLatencyMs,
      workflowCountsByState: deps.bankingRepo.countWorkflowsByState(),
      cache: deps.cache.getMetrics(),
      recentLogs: deps.logger.getRecentLogs(60),
    };
    res.json(snapshot);
  });

  return router;
}
