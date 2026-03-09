import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import type { ApiErrorEnvelope } from "@alignerr/contracts";
import type { StructuredLogger } from "../infrastructure/observability/logger.js";
import { AppError } from "../services/appError.js";

export function createErrorHandler(logger: StructuredLogger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const correlationId = req.correlationId ?? "unknown";

    if (err instanceof ZodError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request failed contract validation",
          correlationId,
          details: { issues: err.issues },
        },
      };
      logger.warn("http-gateway", "request.validation_failed", correlationId, {
        path: req.originalUrl,
        issueCount: err.issues.length,
      });
      res.status(400).json(payload);
      return;
    }

    if (err instanceof AppError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: err.code,
          message: err.message,
          correlationId,
          details: err.details,
        },
      };
      logger.warn("http-gateway", "request.domain_error", correlationId, {
        code: err.code,
        statusCode: err.statusCode,
        message: err.message,
      });
      res.status(err.statusCode).json(payload);
      return;
    }

    logger.error("http-gateway", "request.unhandled_error", correlationId, {
      message: err instanceof Error ? err.message : String(err),
    });

    const payload: ApiErrorEnvelope = {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected internal error occurred",
        correlationId,
      },
    };
    res.status(500).json(payload);
  };
}
