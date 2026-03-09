import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { StructuredLogger } from "../infrastructure/observability/logger.js";
import type { MetricsCollector } from "../infrastructure/observability/metrics.js";

declare global {
  namespace Express {
    interface Request {
      correlationId: string;
    }
  }
}

export function createRequestContextMiddleware(
  logger: StructuredLogger,
  metrics: MetricsCollector
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const incomingId = req.header("x-correlation-id");
    const correlationId = incomingId && incomingId.trim().length > 0 ? incomingId.trim() : randomUUID();
    req.correlationId = correlationId;
    res.setHeader("x-correlation-id", correlationId);

    const startHr = process.hrtime.bigint();
    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startHr) / 1_000_000;
      metrics.recordRequest(durationMs, res.statusCode);
      logger.info("http-gateway", "http.request.completed", correlationId, {
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
      });
    });

    next();
  };
}
