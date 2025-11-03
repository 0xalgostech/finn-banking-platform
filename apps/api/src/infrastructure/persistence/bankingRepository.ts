import type { DatabaseSync } from "node:sqlite";
import type {
  AccountSummary,
  BankingIntent,
  BankingWorkflow,
  WorkflowState,
  WorkflowTransitionRecord,
} from "@alignerr/contracts";

interface AccountRow {
  account_id: string;
  account_number: string;
  owner_name: string;
  currency: "USD";
  balance_cents: number;
  card_status: "ACTIVE" | "FROZEN";
  updated_at: string;
}

interface WorkflowRow {
  workflow_id: string;
  idempotency_key: string;
  request_fingerprint: string;
  intent: BankingIntent;
  account_id: string;
  destination_account_id: string | null;
  amount_cents: number | null;
  state: WorkflowState;
  assistant_reply: string;
  failure_reason: string | null;
  correlation_id: string;
  created_at: string;
  updated_at: string;
}

interface TransitionRow {
  from_state: WorkflowState | null;
  to_state: WorkflowState;
  timestamp: string;
  note: string;
}

function maskAccountNumber(raw: string): string {
  return raw.length > 4 ? `****-****-****-${raw.slice(-4)}` : "****";
}

function toAccountSummary(row: AccountRow): AccountSummary {
  return {
    accountId: row.account_id,
    maskedAccountNumber: maskAccountNumber(row.account_number),
    ownerName: row.owner_name,
    currency: row.currency,
    balanceCents: row.balance_cents,
    cardStatus: row.card_status,
    updatedAt: row.updated_at,
  };
}

export interface StoredWorkflowRecord {
  workflow: BankingWorkflow;
  requestFingerprint: string;
}

export class BankingRepository {
  constructor(private readonly db: DatabaseSync) {}

  listAccounts(): AccountSummary[] {
    const rows = this.db
      .prepare("SELECT * FROM accounts ORDER BY account_id ASC")
      .all() as unknown as AccountRow[];
    return rows.map(toAccountSummary);
  }

  findAccountById(accountId: string): AccountSummary | null {
    const row = this.db
      .prepare("SELECT * FROM accounts WHERE account_id = ?")
      .get(accountId) as unknown as AccountRow | undefined;
    return row ? toAccountSummary(row) : null;
  }

  updateCardStatus(accountId: string, cardStatus: "ACTIVE" | "FROZEN"): AccountSummary | null {
    const now = new Date().toISOString();
    const res = this.db
      .prepare("UPDATE accounts SET card_status = ?, updated_at = ? WHERE account_id = ?")
      .run(cardStatus, now, accountId);
    if (res.changes === 0) {
      return null;
    }
    return this.findAccountById(accountId);
  }

  executeTransferAtomically(
    sourceAccountId: string,
    destinationAccountId: string,
    amountCents: number
  ): { ok: true } | { ok: false; reason: string } {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const source = this.db
        .prepare("SELECT balance_cents, card_status FROM accounts WHERE account_id = ?")
        .get(sourceAccountId) as { balance_cents: number; card_status: string } | undefined;

      const dest = this.db
        .prepare("SELECT account_id FROM accounts WHERE account_id = ?")
        .get(destinationAccountId) as { account_id: string } | undefined;

      if (!source || !dest) {
        this.db.exec("ROLLBACK");
        return { ok: false, reason: "One or more accounts no longer exist" };
      }

      if (source.balance_cents < amountCents) {
        this.db.exec("ROLLBACK");
        return { ok: false, reason: "Insufficient funds for transfer" };
      }

      const now = new Date().toISOString();
      this.db
        .prepare("UPDATE accounts SET balance_cents = balance_cents - ?, updated_at = ? WHERE account_id = ?")
        .run(amountCents, now, sourceAccountId);

      this.db
        .prepare("UPDATE accounts SET balance_cents = balance_cents + ?, updated_at = ? WHERE account_id = ?")
        .run(amountCents, now, destinationAccountId);

      this.db.exec("COMMIT");
      return { ok: true };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  createWorkflow(input: {
    workflowId: string;
    idempotencyKey: string;
    requestFingerprint: string;
    intent: BankingIntent;
    accountId: string;
    destinationAccountId: string | null;
    amountCents: number | null;
    assistantReply: string;
    correlationId: string;
    initialNote: string;
  }): BankingWorkflow {
    const now = new Date().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO workflows (
            workflow_id, idempotency_key, request_fingerprint, intent, account_id,
            destination_account_id, amount_cents, state, assistant_reply, failure_reason,
            correlation_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INITIATED', ?, NULL, ?, ?, ?)`
        )
        .run(
          input.workflowId,
          input.idempotencyKey,
          input.requestFingerprint,
          input.intent,
          input.accountId,
          input.destinationAccountId,
          input.amountCents,
          input.assistantReply,
          input.correlationId,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO workflow_transitions (workflow_id, from_state, to_state, timestamp, note)
           VALUES (?, NULL, 'INITIATED', ?, ?)`
        )
        .run(input.workflowId, now, input.initialNote);

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    const created = this.findWorkflowById(input.workflowId);
    if (!created) {
      throw new Error("Failed to read back created workflow");
    }
    return created;
  }

  recordTransition(input: {
    workflowId: string;
    fromState: WorkflowState;
    toState: WorkflowState;
    assistantReply?: string;
    failureReason?: string | null;
    note: string;
  }): BankingWorkflow {
    const now = new Date().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.db
        .prepare(
          `UPDATE workflows
           SET state = ?,
               assistant_reply = COALESCE(?, assistant_reply),
               failure_reason = COALESCE(?, failure_reason),
               updated_at = ?
           WHERE workflow_id = ? AND state = ?`
        )
        .run(
          input.toState,
          input.assistantReply ?? null,
          input.failureReason ?? null,
          now,
          input.workflowId,
          input.fromState
        );

      if (result.changes === 0) {
        this.db.exec("ROLLBACK");
        throw new Error(
          `Concurrent or invalid state transition for workflow ${input.workflowId}: expected ${input.fromState}`
        );
      }

      this.db
        .prepare(
          `INSERT INTO workflow_transitions (workflow_id, from_state, to_state, timestamp, note)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(input.workflowId, input.fromState, input.toState, now, input.note);

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    const updated = this.findWorkflowById(input.workflowId);
    if (!updated) {
      throw new Error("Workflow disappeared after transition");
    }
    return updated;
  }

  findWorkflowById(workflowId: string): BankingWorkflow | null {
    const row = this.db
      .prepare("SELECT * FROM workflows WHERE workflow_id = ?")
      .get(workflowId) as unknown as WorkflowRow | undefined;
    if (!row) {
      return null;
    }
    return this.hydrateWorkflow(row);
  }

  findWorkflowByIdempotencyKey(idempotencyKey: string): StoredWorkflowRecord | null {
    const row = this.db
      .prepare("SELECT * FROM workflows WHERE idempotency_key = ?")
      .get(idempotencyKey) as unknown as WorkflowRow | undefined;
    if (!row) {
      return null;
    }
    return {
      workflow: this.hydrateWorkflow(row),
      requestFingerprint: row.request_fingerprint,
    };
  }

  listWorkflows(limit = 25): BankingWorkflow[] {
    const rows = this.db
      .prepare("SELECT * FROM workflows ORDER BY created_at DESC LIMIT ?")
      .all(limit) as unknown as WorkflowRow[];
    return rows.map((row) => this.hydrateWorkflow(row));
  }

  countWorkflowsByState(): Record<string, number> {
    const rows = this.db
      .prepare("SELECT state, COUNT(*) as count FROM workflows GROUP BY state")
      .all() as unknown as Array<{ state: string; count: number }>;
    const counts: Record<string, number> = {
      INITIATED: 0,
      VALIDATED: 0,
      PROCESSING: 0,
      COMPLETED: 0,
      FAILED: 0,
    };
    for (const row of rows) {
      counts[row.state] = row.count;
    }
    return counts;
  }

  private hydrateWorkflow(row: WorkflowRow): BankingWorkflow {
    const transitions = this.db
      .prepare(
        "SELECT from_state, to_state, timestamp, note FROM workflow_transitions WHERE workflow_id = ? ORDER BY id ASC"
      )
      .all(row.workflow_id) as unknown as TransitionRow[];

    const mappedTransitions: WorkflowTransitionRecord[] = transitions.map((t) => ({
      fromState: t.from_state,
      toState: t.to_state,
      timestamp: t.timestamp,
      note: t.note,
    }));

    return {
      workflowId: row.workflow_id,
      idempotencyKey: row.idempotency_key,
      intent: row.intent,
      accountId: row.account_id,
      destinationAccountId: row.destination_account_id,
      amountCents: row.amount_cents,
      state: row.state,
      assistantReply: row.assistant_reply,
      failureReason: row.failure_reason,
      correlationId: row.correlation_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      transitions: mappedTransitions,
    };
  }
}
