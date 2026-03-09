import { Router } from "express";
import { ConversationalRequestSchema } from "@alignerr/contracts";
import type { BankingWorkflowService } from "../services/bankingWorkflowService.js";

export function createBankingRoutes(bankingService: BankingWorkflowService): Router {
  const router = Router();

  router.get("/accounts", (_req, res) => {
    res.json({ accounts: bankingService.listAccounts() });
  });

  router.get("/workflows", (req, res) => {
    const limitParam = req.query.limit ? Number(req.query.limit) : 25;
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 25;
    res.json({ workflows: bankingService.listWorkflows(limit) });
  });

  router.get("/workflows/:workflowId", (req, res) => {
    const workflow = bankingService.getWorkflow(req.params.workflowId);
    res.json({ workflow });
  });

  router.post("/conversations", (req, res) => {
    const parsed = ConversationalRequestSchema.parse(req.body);
    const result = bankingService.submitConversationalRequest(parsed, req.correlationId);
    const statusCode =
      result.replayedFromIdempotency || result.workflow.state === "COMPLETED" ? 200 : 202;
    res.status(statusCode).json(result);
  });

  return router;
}
