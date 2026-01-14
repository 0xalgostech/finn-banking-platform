import { ALLOWED_WORKFLOW_TRANSITIONS, type WorkflowState } from "@alignerr/contracts";
import type { StructuredLogger } from "../infrastructure/observability/logger.js";
import type { BankingRepository } from "../infrastructure/persistence/bankingRepository.js";

export interface AsyncWorkflowJob {
  workflowId: string;
  correlationId: string;
  delayMs?: number;
}

export class AsyncWorkflowWorker {
  private readonly pendingPromises = new Set<Promise<void>>();

  constructor(
    private readonly bankingRepo: BankingRepository,
    private readonly logger: StructuredLogger,
    private readonly defaultDelayMs: number = 120
  ) {}

  enqueue(job: AsyncWorkflowJob): void {
    const delayMs = job.delayMs ?? this.defaultDelayMs;
    const task = new Promise<void>((resolve) => {
      setTimeout(() => {
        try {
          this.processJob(job);
        } finally {
          resolve();
        }
      }, delayMs);
    });

    this.pendingPromises.add(task);
    void task.finally(() => {
      this.pendingPromises.delete(task);
    });
  }

  /**
   * Deterministically wait for all in-flight async jobs to finish (ideal for integration & regression tests).
   */
  async drain(): Promise<void> {
    while (this.pendingPromises.size > 0) {
      await Promise.all(Array.from(this.pendingPromises));
    }
  }

  private assertTransitionAllowed(fromState: WorkflowState, toState: WorkflowState): void {
    const allowed = ALLOWED_WORKFLOW_TRANSITIONS[fromState];
    if (!allowed.includes(toState)) {
      throw new Error(`Disallowed workflow state transition: ${fromState} -> ${toState}`);
    }
  }

  private processJob(job: AsyncWorkflowJob): void {
    const workflow = this.bankingRepo.findWorkflowById(job.workflowId);
    if (!workflow) {
      this.logger.warn("async-worker", "workflow.missing", job.correlationId, {
        workflowId: job.workflowId,
      });
      return;
    }

    if (workflow.state !== "VALIDATED") {
      this.logger.warn("async-worker", "workflow.skipped_non_validated", job.correlationId, {
        workflowId: workflow.workflowId,
        currentState: workflow.state,
      });
      return;
    }

    this.assertTransitionAllowed("VALIDATED", "PROCESSING");
    this.bankingRepo.recordTransition({
      workflowId: workflow.workflowId,
      fromState: "VALIDATED",
      toState: "PROCESSING",
      note: "Async settlement worker picked up validated workflow",
    });

    this.logger.info("async-worker", "workflow.state_transition", job.correlationId, {
      workflowId: workflow.workflowId,
      fromState: "VALIDATED",
      toState: "PROCESSING",
      intent: workflow.intent,
    });

    try {
      if (workflow.intent === "INITIATE_TRANSFER") {
        if (!workflow.destinationAccountId || !workflow.amountCents) {
          this.failWorkflow(
            workflow.workflowId,
            job.correlationId,
            "Transfer workflow missing destination account or amount"
          );
          return;
        }

        const result = this.bankingRepo.executeTransferAtomically(
          workflow.accountId,
          workflow.destinationAccountId,
          workflow.amountCents
        );

        if (!result.ok) {
          this.failWorkflow(workflow.workflowId, job.correlationId, result.reason);
          return;
        }

        const formattedAmount = `$${(workflow.amountCents / 100).toFixed(2)}`;
        this.completeWorkflow(
          workflow.workflowId,
          job.correlationId,
          `Transfer of ${formattedAmount} from ${workflow.accountId} to ${workflow.destinationAccountId} has settled.`,
          "Atomic ledger transfer committed"
        );
        return;
      }

      if (workflow.intent === "FREEZE_CARD" || workflow.intent === "UNFREEZE_CARD") {
        const targetStatus = workflow.intent === "FREEZE_CARD" ? "FROZEN" : "ACTIVE";
        const updated = this.bankingRepo.updateCardStatus(workflow.accountId, targetStatus);
        if (!updated) {
          this.failWorkflow(workflow.workflowId, job.correlationId, "Account not found during card update");
          return;
        }
        this.completeWorkflow(
          workflow.workflowId,
          job.correlationId,
          `Card on account ${updated.maskedAccountNumber} is now ${targetStatus}.`,
          `Card status updated to ${targetStatus}`
        );
        return;
      }

      this.failWorkflow(workflow.workflowId, job.correlationId, `Unsupported async intent: ${workflow.intent}`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Unexpected async processing failure";
      this.failWorkflow(workflow.workflowId, job.correlationId, reason);
    }
  }

  private completeWorkflow(
    workflowId: string,
    correlationId: string,
    assistantReply: string,
    note: string
  ): void {
    this.assertTransitionAllowed("PROCESSING", "COMPLETED");
    this.bankingRepo.recordTransition({
      workflowId,
      fromState: "PROCESSING",
      toState: "COMPLETED",
      assistantReply,
      note,
    });
    this.logger.info("async-worker", "workflow.state_transition", correlationId, {
      workflowId,
      fromState: "PROCESSING",
      toState: "COMPLETED",
    });
  }

  private failWorkflow(workflowId: string, correlationId: string, reason: string): void {
    this.assertTransitionAllowed("PROCESSING", "FAILED");
    this.bankingRepo.recordTransition({
      workflowId,
      fromState: "PROCESSING",
      toState: "FAILED",
      assistantReply: `We could not complete your request: ${reason}`,
      failureReason: reason,
      note: `Workflow failed during async processing: ${reason}`,
    });
    this.logger.warn("async-worker", "workflow.state_transition", correlationId, {
      workflowId,
      fromState: "PROCESSING",
      toState: "FAILED",
      reason,
    });
  }
}
