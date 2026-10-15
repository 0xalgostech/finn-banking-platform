import type {
  AccountSummary,
  ApiErrorEnvelope,
  BankingWorkflow,
  ConversationalRequest,
  ConversationalResponse,
  FeatureConfig,
  FeatureListResponse,
  ObservabilitySnapshot,
  UpdateFeatureRequest,
} from "@alignerr/contracts";

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly correlationId: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  const data = (await res.json()) as T | ApiErrorEnvelope;
  if (!res.ok) {
    const err = data as ApiErrorEnvelope;
    throw new ApiClientError(
      err.error?.code ?? "INTERNAL_ERROR",
      err.error?.message ?? "Request failed",
      err.error?.correlationId ?? "unknown",
      res.status
    );
  }
  return data as T;
}

export const apiClient = {
  listFeatures: () => requestJson<FeatureListResponse>("/api/v1/features"),
  updateFeature: (key: string, body: UpdateFeatureRequest) =>
    requestJson<{ feature: FeatureConfig }>(`/api/v1/features/${encodeURIComponent(key)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  listAccounts: () => requestJson<{ accounts: AccountSummary[] }>("/api/v1/banking/accounts"),
  listWorkflows: () => requestJson<{ workflows: BankingWorkflow[] }>("/api/v1/banking/workflows"),
  getWorkflow: (workflowId: string) =>
    requestJson<{ workflow: BankingWorkflow }>(
      `/api/v1/banking/workflows/${encodeURIComponent(workflowId)}`
    ),
  submitConversation: (body: ConversationalRequest) =>
    requestJson<ConversationalResponse>("/api/v1/banking/conversations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getObservabilitySnapshot: () =>
    requestJson<ObservabilitySnapshot>("/api/v1/observability/snapshot"),
};
