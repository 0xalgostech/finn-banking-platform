import cors from "cors";
import express from "express";
import type { FeatureConfig } from "@alignerr/contracts";
import { PredictableCache } from "./infrastructure/cache/predictableCache.js";
import { StructuredLogger } from "./infrastructure/observability/logger.js";
import { MetricsCollector } from "./infrastructure/observability/metrics.js";
import { BankingRepository } from "./infrastructure/persistence/bankingRepository.js";
import { createDatabase } from "./infrastructure/persistence/database.js";
import { FeatureRepository } from "./infrastructure/persistence/featureRepository.js";
import { createErrorHandler } from "./middleware/errorHandler.js";
import { createRequestContextMiddleware } from "./middleware/requestContext.js";
import { createBankingRoutes } from "./routes/bankingRoutes.js";
import { createFeatureRoutes } from "./routes/featureRoutes.js";
import { createObservabilityRoutes } from "./routes/observabilityRoutes.js";
import { AsyncWorkflowWorker } from "./services/asyncWorkflowWorker.js";
import { BankingWorkflowService } from "./services/bankingWorkflowService.js";
import { FeatureService } from "./services/featureService.js";

export interface AppRuntimeOptions {
  dbPath?: string;
  cacheTtlMs?: number;
  asyncWorkerDelayMs?: number;
  emitLogsToStdout?: boolean;
}

export function createAppRuntime(options: AppRuntimeOptions = {}) {
  const db = createDatabase(options.dbPath ?? ":memory:");
  const logger = new StructuredLogger({
    maxEntries: 250,
    emitToStdout: options.emitLogsToStdout,
  });
  const metrics = new MetricsCollector();
  const featureCache = new PredictableCache<FeatureConfig | FeatureConfig[]>({
    ttlMs: options.cacheTtlMs ?? 30_000,
    maxEntries: 128,
  });

  const featureRepo = new FeatureRepository(db);
  const bankingRepo = new BankingRepository(db);

  const featureService = new FeatureService(featureRepo, featureCache, logger);
  const asyncWorker = new AsyncWorkflowWorker(
    bankingRepo,
    logger,
    options.asyncWorkerDelayMs ?? 150
  );
  const bankingService = new BankingWorkflowService(
    bankingRepo,
    featureService,
    asyncWorker,
    logger
  );

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "64kb" }));
  app.use(createRequestContextMiddleware(logger, metrics));

  app.use("/api/v1/features", createFeatureRoutes(featureService));
  app.use("/api/v1/banking", createBankingRoutes(bankingService));
  app.use(
    "/api/v1/observability",
    createObservabilityRoutes({
      logger,
      metrics,
      cache: featureCache,
      bankingRepo,
    })
  );

  app.use(createErrorHandler(logger));

  return {
    app,
    db,
    logger,
    metrics,
    featureCache,
    featureService,
    bankingService,
    asyncWorker,
  };
}
