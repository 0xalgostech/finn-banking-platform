import request from "supertest";
import { describe, expect, it } from "vitest";
import { createAppRuntime } from "../../src/app.js";

describe("Banking & Feature Management API Integration", () => {
  it("completes a synchronous balance inquiry and records structured transitions", async () => {
    const runtime = createAppRuntime({ asyncWorkerDelayMs: 10, emitLogsToStdout: false });

    const res = await request(runtime.app)
      .post("/api/v1/banking/conversations")
      .send({
        intent: "CHECK_BALANCE",
        accountId: "acct_checking_01",
        idempotencyKey: "bal-check-001",
        utterance: "What is my checking balance?",
      });

    expect(res.status).toBe(200);
    expect(res.body.replayedFromIdempotency).toBe(false);
    expect(res.body.workflow.state).toBe("COMPLETED");
    expect(res.body.workflow.assistantReply).toContain("$5420.00");
    expect(res.body.workflow.transitions.map((t: { toState: string }) => t.toState)).toEqual([
      "INITIATED",
      "VALIDATED",
      "PROCESSING",
      "COMPLETED",
    ]);
  });

  it("processes an async transfer end-to-end and updates account balances atomically", async () => {
    const runtime = createAppRuntime({ asyncWorkerDelayMs: 15, emitLogsToStdout: false });

    const submitRes = await request(runtime.app)
      .post("/api/v1/banking/conversations")
      .send({
        intent: "INITIATE_TRANSFER",
        accountId: "acct_checking_01",
        destinationAccountId: "acct_savings_02",
        amountCents: 25_000,
        idempotencyKey: "xfer-int-001",
        utterance: "Transfer $250 to savings",
      });

    expect(submitRes.status).toBe(202);
    expect(submitRes.body.workflow.state).toBe("VALIDATED");
    const workflowId = submitRes.body.workflow.workflowId as string;

    await runtime.asyncWorker.drain();

    const wfRes = await request(runtime.app).get(`/api/v1/banking/workflows/${workflowId}`);
    expect(wfRes.status).toBe(200);
    expect(wfRes.body.workflow.state).toBe("COMPLETED");
    expect(wfRes.body.workflow.transitions.map((t: { toState: string }) => t.toState)).toEqual([
      "INITIATED",
      "VALIDATED",
      "PROCESSING",
      "COMPLETED",
    ]);

    const accountsRes = await request(runtime.app).get("/api/v1/banking/accounts");
    const checking = accountsRes.body.accounts.find(
      (a: { accountId: string }) => a.accountId === "acct_checking_01"
    );
    const savings = accountsRes.body.accounts.find(
      (a: { accountId: string }) => a.accountId === "acct_savings_02"
    );

    expect(checking.balanceCents).toBe(542_000 - 25_000);
    expect(savings.balanceCents).toBe(1_285_000 + 25_000);
  });

  it("enforces tight contract validation with predictable error envelopes", async () => {
    const runtime = createAppRuntime({ asyncWorkerDelayMs: 10, emitLogsToStdout: false });

    const res = await request(runtime.app)
      .post("/api/v1/banking/conversations")
      .set("x-correlation-id", "corr-invalid-contract")
      .send({
        intent: "INITIATE_TRANSFER",
        accountId: "acct_checking_01",
        amountCents: -500,
        idempotencyKey: "bad-001",
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.correlationId).toBe("corr-invalid-contract");
  });
});
