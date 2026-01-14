import { createHash, randomUUID } from "node:crypto";
import {
  ALLOWED_WORKFLOW_TRANSITIONS,
  type AccountSummary,
  type BankingWorkflow,
  type ConversationalRequest,
  type ConversationalResponse,
  type WorkflowState,
} from "@alignerr/contracts";
import type { StructuredLogger } from "../infrastructure/observability/logger.js";
import type { BankingRepository } from "../infrastructure/persistence/bankingRepository.js";
import { AppError } from "./appError.js";
import type { AsyncWorkflowWorker } from "./asyncWorkflowWorker.js";
import type { FeatureService } from "./featureService.js";

function fingerprintRequest(req: ConversationalRequest): string {
  const canonical =
    req.intent === "INITIATE_TRANSFER"
      ? {
          intent: req.intent,
          accountId: req.accountId,
          destinationAccountId: req.destinationAccountId,
          amountCents: req.amountCents,
        }
      : {
          intent: req.intent,
          accountId: req.accountId,
        };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export class BankingWorkflowService {
  constructor(
    private readonly bankingRepo: BankingRepository,
    private readonly featureService: FeatureService,
    private readonly asyncWorker: AsyncWorkflowWorker,
    private readonly logger: StructuredLogger
  ) {}

  listAccounts(): AccountSummary[] {
    return this.bankingRepo.listAccounts();
  }

  listWorkflows(limit = 25): BankingWorkflow[] {
    return this.bankingRepo.listWorkflows(limit);
  }

  getWorkflow(workflowId: string): BankingWorkflow {
    const workflow = this.bankingRepo.findWorkflowById(workflowId);
    if (!workflow) {
      throw new AppError("NOT_FOUND", 404, `Workflow '${workflowId}' not found`);
    }
    return workflow;
  }

  submitConversationalRequest(
    request: ConversationalRequest,
    correlationId: string
  ): ConversationalResponse {
    const fingerprint = fingerprintRequest(request);

    // 1. Strict idempotency boundary check
    const existing = this.bankingRepo.findWorkflowByIdempotencyKey(request.idempotencyKey);
    if (existing) {
      if (existing.requestFingerprint !== fingerprint) {
        throw new AppError(
          "IDEMPOTENCY_CONFLICT",
          409,
          "Idempotency key was already used with a different request payload",
          { idempotencyKey: request.idempotencyKey }
        );
      }

      this.logger.info("banking-workflow", "workflow.idempotent_replay", correlationId, {
        workflowId: existing.workflow.workflowId,
        idempotencyKey: request.idempotencyKey,
      });

      return {
        workflow: existing.workflow,
        replayedFromIdempotency: true,
      };
    }

    // 2. Feature gate evaluation (always fresh due to deterministic cache invalidation on write)
    this.assertFeatureEnabledForIntent(request);

    // 3. Account existence & domain invariant checks
    const sourceAccount = this.bankingRepo.findAccountById(request.accountId);
    if (!sourceAccount) {
      throw new AppError("NOT_FOUND", 404, `Account '${request.accountId}' not found`);
    }

    if (request.intent === "INITIATE_TRANSFER") {
      if (request.accountId === request.destinationAccountId) {
        throw new AppError(
          "VALIDATION_ERROR",
          400,
          "Source and destination accounts must be different"
        );
      }
      const destAccount = this.bankingRepo.findAccountById(request.destinationAccountId);
      if (!destAccount) {
        throw new AppError(
          "NOT_FOUND",
          404,
          `Destination account '${request.destinationAccountId}' not found`
        );
      }

      const guardFeature = this.featureService.getFeature("high_value_transfer_guard");
      const transferFeature = this.featureService.getFeature("instant_transfers");
      const effectiveLimit = guardFeature.enabled
        ? Math.min(
            guardFeature.maxTransactionLimitCents ?? Number.MAX_SAFE_INTEGER,
            transferFeature.maxTransactionLimitCents ?? Number.MAX_SAFE_INTEGER
          )
        : transferFeature.maxTransactionLimitCents ?? Number.MAX_SAFE_INTEGER;

      if (request.amountCents > effectiveLimit) {
        throw new AppError(
          "VALIDATION_ERROR",
          400,
          `Transfer amount exceeds configured limit of $${(effectiveLimit / 100).toFixed(2)}`,
          { amountCents: request.amountCents, limitCents: effectiveLimit }
        );
      }

      if (sourceAccount.balanceCents < request.amountCents) {
        throw new AppError("INSUFFICIENT_FUNDS", 422, "Insufficient funds for transfer", {
          availableCents: sourceAccount.balanceCents,
          requestedCents: request.amountCents,
        });
      }
    }

    // 4. Create workflow record in INITIATED state
    const workflowId = `wf_${randomUUID().slice(0, 12)}`;
    const created = this.bankingRepo.createWorkflow({
      workflowId,
      idempotencyKey: request.idempotencyKey,
      requestFingerprint: fingerprint,
      intent: request.intent,
      accountId: request.accountId,
      destinationAccountId:
        request.intent === "INITIATE_TRANSFER" ? request.destinationAccountId : null,
      amountCents: request.intent === "INITIATE_TRANSFER" ? request.amountCents : null,
      assistantReply: "Request received and queued for validation.",
      correlationId,
      initialNote: `Workflow initiated for intent ${request.intent}`,
    });

    this.logger.info("banking-workflow", "workflow.initiated", correlationId, {
      workflowId: created.workflowId,
      intent: request.intent,
      accountId: request.accountId,
    });

    // 5. Synchronous balance inquiry completes immediately via explicit transitions
    if (request.intent === "CHECK_BALANCE") {
      this.transition(created.workflowId, "INITIATED", "VALIDATED", correlationId, {
        note: "Balance inquiry validated",
      });
      this.transition(created.workflowId, "VALIDATED", "PROCESSING", correlationId, {
        note: "Reading current account balance",
      });
      const completed = this.transition(created.workflowId, "PROCESSING", "COMPLETED", correlationId, {
        assistantReply: `Your balance on ${sourceAccount.maskedAccountNumber} (${sourceAccount.ownerName}) is $${(
          sourceAccount.balanceCents / 100
        ).toFixed(2)} USD. Card status: ${sourceAccount.cardStatus}.`,
        note: "Balance inquiry completed synchronously",
      });

      return {
        workflow: completed,
        replayedFromIdempotency: false,
      };
    }

    // 6. State-mutating intents transition to VALIDATED and hand off to async worker
    const validated = this.transition(created.workflowId, "INITIATED", "VALIDATED", correlationId, {
      assistantReply:
        request.intent === "INITIATE_TRANSFER"
          ? `Transfer of $${(request.amountCents / 100).toFixed(2)} validated and submitted for async settlement.`
          : `Card ${request.intent === "FREEZE_CARD" ? "freeze" : "unfreeze"} request validated and queued.`,
      note: "Domain checks passed; handing off to async worker",
    });

    this.asyncWorker.enqueue({
      workflowId: validated.workflowId,
      correlationId,
    });

    return {
      workflow: validated,
      replayedFromIdempotency: false,
    };
  }

  private assertFeatureEnabledForIntent(request: ConversationalRequest): void {
    const featureMap = {
      CHECK_BALANCE: "conversational_balance_summary",
      INITIATE_TRANSFER: "instant_transfers",
      FREEZE_CARD: "card_freeze_controls",
      UNFREEZE_CARD: "card_freeze_controls",
    } as const;

    const featureKey = featureMap[request.intent];
    const feature = this.featureService.getFeature(featureKey);
    if (!feature.enabled) {
      throw new AppError(
        "FEATURE_DISABLED",
        403,
        `Feature '${feature.name}' (${feature.key}) is currently disabled`,
        { featureKey: feature.key }
      );
    }
  }

  private transition(
    workflowId: string,
    fromState: WorkflowState,
    toState: WorkflowState,
    correlationId: string,
    details: { assistantReply?: string; failureReason?: string | null; note: string }
  ): BankingWorkflow {
    const allowed = ALLOWED_WORKFLOW_TRANSITIONS[fromState];
    if (!allowed.includes(toState)) {
      throw new AppError(
        "INVALID_STATE_TRANSITION",
        409,
        `Cannot transition workflow from ${fromState} to ${toState}`
      );
    }

    const updated = this.bankingRepo.recordTransition({
      workflowId,
      fromState,
      toState,
      assistantReply: details.assistantReply,
      failureReason: details.failureReason,
      note: details.note,
    });

    this.logger.info("banking-workflow", "workflow.state_transition", correlationId, {
      workflowId,
      fromState,
      toState,
    });

    return updated;
  }
}
