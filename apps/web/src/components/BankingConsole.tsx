import { useEffect, useState } from "react";
import type {
  AccountSummary,
  BankingIntent,
  BankingWorkflow,
  ConversationalRequest,
} from "@alignerr/contracts";
import { ApiClientError, apiClient } from "../api/client.js";

function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
}

function generateIdempotencyKey(intent: BankingIntent): string {
  return `${intent.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function BankingConsole() {
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [workflows, setWorkflows] = useState<BankingWorkflow[]>([]);
  const [intent, setIntent] = useState<BankingIntent>("CHECK_BALANCE");
  const [accountId, setAccountId] = useState("acct_checking_01");
  const [destinationAccountId, setDestinationAccountId] = useState("acct_savings_02");
  const [amountDollars, setAmountDollars] = useState("150.00");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    generateIdempotencyKey("CHECK_BALANCE")
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const refreshData = async () => {
    const [acctRes, wfRes] = await Promise.all([
      apiClient.listAccounts(),
      apiClient.listWorkflows(),
    ]);
    setAccounts(acctRes.accounts);
    setWorkflows(wfRes.workflows);
  };

  useEffect(() => {
    void refreshData();
  }, []);

  // Poll briefly while any workflow is still in an active non-terminal state
  useEffect(() => {
    const hasInFlight = workflows.some(
      (wf) => wf.state === "INITIATED" || wf.state === "VALIDATED" || wf.state === "PROCESSING"
    );
    if (!hasInFlight) return;
    const timer = setInterval(() => {
      void refreshData();
    }, 300);
    return () => clearInterval(timer);
  }, [workflows]);

  const handleIntentChange = (nextIntent: BankingIntent) => {
    setIntent(nextIntent);
    setIdempotencyKey(generateIdempotencyKey(nextIntent));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      let payload: ConversationalRequest;
      if (intent === "CHECK_BALANCE") {
        payload = { intent, accountId, idempotencyKey };
      } else if (intent === "INITIATE_TRANSFER") {
        const amountCents = Math.round(Number(amountDollars) * 100);
        payload = {
          intent,
          accountId,
          destinationAccountId,
          amountCents,
          idempotencyKey,
        };
      } else if (intent === "FREEZE_CARD") {
        payload = {
          intent,
          accountId,
          idempotencyKey,
          reason: "customer_requested",
        };
      } else {
        payload = { intent, accountId, idempotencyKey };
      }

      const res = await apiClient.submitConversation(payload);
      setStatusMessage(
        `${res.replayedFromIdempotency ? "[Idempotent Replay] " : ""}${res.workflow.assistantReply}`
      );
      await refreshData();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(`[${err.code}] ${err.message} (corr: ${err.correlationId})`);
      } else {
        setErrorMessage("Unexpected error submitting banking workflow");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="panel-grid">
      <section className="card">
        <h2>Accounts</h2>
        <div className="account-list">
          {accounts.map((acct) => (
            <div key={acct.accountId} className="account-item">
              <div>
                <strong>{acct.ownerName}</strong>
                <div className="muted">
                  {acct.accountId} · {acct.maskedAccountNumber}
                </div>
              </div>
              <div className="account-right">
                <div className="balance">{formatUsd(acct.balanceCents)}</div>
                <span className={`badge ${acct.cardStatus === "ACTIVE" ? "ok" : "warn"}`}>
                  Card: {acct.cardStatus}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>Conversational Banking Request</h2>
        <p className="muted">
          Tight discriminated contract per intent with idempotency protection and async state transitions.
        </p>
        <form onSubmit={handleSubmit} className="form">
          <label>
            Intent
            <select
              value={intent}
              onChange={(e) => handleIntentChange(e.target.value as BankingIntent)}
            >
              <option value="CHECK_BALANCE">CHECK_BALANCE (Sync)</option>
              <option value="INITIATE_TRANSFER">INITIATE_TRANSFER (Async Settlement)</option>
              <option value="FREEZE_CARD">FREEZE_CARD (Async)</option>
              <option value="UNFREEZE_CARD">UNFREEZE_CARD (Async)</option>
            </select>
          </label>

          <label>
            Source Account
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.accountId} value={a.accountId}>
                  {a.accountId} ({a.ownerName})
                </option>
              ))}
            </select>
          </label>

          {intent === "INITIATE_TRANSFER" && (
            <>
              <label>
                Destination Account
                <select
                  value={destinationAccountId}
                  onChange={(e) => setDestinationAccountId(e.target.value)}
                >
                  {accounts.map((a) => (
                    <option key={a.accountId} value={a.accountId}>
                      {a.accountId} ({a.ownerName})
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Amount (USD)
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={amountDollars}
                  onChange={(e) => setAmountDollars(e.target.value)}
                />
              </label>
            </>
          )}

          <label>
            Idempotency Key (reuse to test safe replay)
            <div className="inline-row">
              <input
                type="text"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
              />
              <button
                type="button"
                className="secondary"
                onClick={() => setIdempotencyKey(generateIdempotencyKey(intent))}
              >
                New Key
              </button>
            </div>
          </label>

          <button type="submit" disabled={submitting}>
            {submitting ? "Submitting..." : "Submit Workflow"}
          </button>
        </form>

        {statusMessage && <div className="alert ok">{statusMessage}</div>}
        {errorMessage && <div className="alert err">{errorMessage}</div>}
      </section>

      <section className="card full-width">
        <div className="card-header">
          <h2>Recent Banking Workflows &amp; State Transitions</h2>
          <button type="button" className="secondary" onClick={() => void refreshData()}>
            Refresh
          </button>
        </div>
        {workflows.length === 0 ? (
          <p className="muted">No workflows submitted yet.</p>
        ) : (
          <div className="workflow-list">
            {workflows.map((wf) => (
              <div key={wf.workflowId} className="workflow-item">
                <div className="workflow-top">
                  <div>
                    <strong>{wf.intent}</strong>{" "}
                    <span className="muted">({wf.workflowId})</span>
                  </div>
                  <span
                    className={`badge ${
                      wf.state === "COMPLETED"
                        ? "ok"
                        : wf.state === "FAILED"
                          ? "err"
                          : "warn"
                    }`}
                  >
                    {wf.state}
                  </span>
                </div>
                <p>{wf.assistantReply}</p>
                <div className="transitions">
                  {wf.transitions.map((t, idx) => (
                    <span key={idx} className="pill">
                      {t.fromState ? `${t.fromState} → ${t.toState}` : t.toState}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
