import request from "supertest";
import { describe, expect, it } from "vitest";
import { createAppRuntime } from "../../src/app.js";

/**
 * Reproducible regression suite targeting tricky sequence-of-inputs and cross-boundary edge cases:
 * 1. Feature flag disable -> immediate banking request must not observe stale cached config.
 * 2. Duplicate transfer submissions with identical idempotency key must settle once, never double-debit.
 * 3. Reusing an idempotency key with a mutated payload must fail fast with IDEMPOTENCY_CONFLICT.
 * 4. Rapid back-to-back transfers that individually pass initial balance check but exceed total balance
 *    must fail the second transfer cleanly during atomic async settlement without corrupting the ledger.
 */
describe("Sequence-of-Inputs Boundary Regressions", () => {
  it("Regression #1: disabling a feature flag immediately blocks the next conversational workflow", async () => {
    const runtime = createAppRuntime({
      cacheTtlMs: 60_000,
      asyncWorkerDelayMs: 10,
      emitLogsToStdout: false,
    });

    // Warm the feature cache
    const listRes = await request(runtime.app).get("/api/v1/features");
    expect(listRes.status).toBe(200);
    const instantTransfers = listRes.body.features.find(
      (f: { key: string }) => f.key === "instant_transfers"
    );

    // Disable instant_transfers
    const patchRes = await request(runtime.app)
      .patch("/api/v1/features/instant_transfers")
      .send({
        enabled: false,
        expectedVersion: instantTransfers.version,
        updatedBy: "release-operator",
      });
    expect(patchRes.status).toBe(200);

    // Immediately issue a transfer — cache invalidation must prevent stale read
    const blockedRes = await request(runtime.app)
      .post("/api/v1/banking/conversations")
      .send({
        intent: "INITIATE_TRANSFER",
        accountId: "acct_checking_01",
        destinationAccountId: "acct_savings_02",
        amountCents: 10_000,
        idempotencyKey: "reg-flag-001",
      });

    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.error.code).toBe("FEATURE_DISABLED");
  });

  it("Regression #2 & #3: idempotency replays safely on identical retry and rejects mutated payload", async () => {
    const runtime = createAppRuntime({ asyncWorkerDelayMs: 15, emitLogsToStdout: false });

    const payload = {
      intent: "INITIATE_TRANSFER",
      accountId: "acct_checking_01",
      destinationAccountId: "acct_partner_03",
      amountCents: 15_000,
      idempotencyKey: "reg-idem-001",
    };

    const first = await request(runtime.app).post("/api/v1/banking/conversations").send(payload);
    expect(first.status).toBe(202);

    const replay = await request(runtime.app).post("/api/v1/banking/conversations").send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.replayedFromIdempotency).toBe(true);
    expect(replay.body.workflow.workflowId).toBe(first.body.workflow.workflowId);

    // Mutated payload with same key must be rejected
    const conflict = await request(runtime.app)
      .post("/api/v1/banking/conversations")
      .send({ ...payload, amountCents: 20_000 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    await runtime.asyncWorker.drain();

    // Verify account was debited exactly once ($150.00)
    const accountsRes = await request(runtime.app).get("/api/v1/banking/accounts");
    const checking = accountsRes.body.accounts.find(
      (a: { accountId: string }) => a.accountId === "acct_checking_01"
    );
    expect(checking.balanceCents).toBe(542_000 - 15_000);
  });

  it("Regression #4: rapid sequential transfers exceeding total balance fail cleanly without negative balance", async () => {
    const runtime = createAppRuntime({ asyncWorkerDelayMs: 25, emitLogsToStdout: false });

    // acct_partner_03 starts with $1,950.00 (195_000 cents).
    // Raise high_value_transfer_guard ceiling or send two $1,000 transfers while guard is $1,000.
    // Both pass initial validation ($1,000 <= $1,950), then settle sequentially in async worker.
    const t1 = await request(runtime.app)
      .post("/api/v1/banking/conversations")
      .send({
        intent: "INITIATE_TRANSFER",
        accountId: "acct_partner_03",
        destinationAccountId: "acct_checking_01",
        amountCents: 100_000,
        idempotencyKey: "reg-seq-1",
      });

    const t2 = await request(runtime.app)
      .post("/api/v1/banking/conversations")
      .send({
        intent: "INITIATE_TRANSFER",
        accountId: "acct_partner_03",
        destinationAccountId: "acct_checking_01",
        amountCents: 100_000,
        idempotencyKey: "reg-seq-2",
      });

    expect(t1.status).toBe(202);
    expect(t2.status).toBe(202);

    await runtime.asyncWorker.drain();

    const wf1 = await request(runtime.app).get(
      `/api/v1/banking/workflows/${t1.body.workflow.workflowId}`
    );
    const wf2 = await request(runtime.app).get(
      `/api/v1/banking/workflows/${t2.body.workflow.workflowId}`
    );

    const states = [wf1.body.workflow.state, wf2.body.workflow.state].sort();
    expect(states).toEqual(["COMPLETED", "FAILED"]);

    const accountsRes = await request(runtime.app).get("/api/v1/banking/accounts");
    const partner = accountsRes.body.accounts.find(
      (a: { accountId: string }) => a.accountId === "acct_partner_03"
    );
    // Balance must remain non-negative ($950.00)
    expect(partner.balanceCents).toBe(95_000);
  });
});
