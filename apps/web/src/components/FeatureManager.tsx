import { useEffect, useState } from "react";
import type { FeatureConfig } from "@alignerr/contracts";
import { ApiClientError, apiClient } from "../api/client.js";

export function FeatureManager() {
  const [features, setFeatures] = useState<FeatureConfig[]>([]);
  const [cacheStatus, setCacheStatus] = useState<"HIT" | "MISS" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);

  const loadFeatures = async () => {
    try {
      const res = await apiClient.listFeatures();
      setFeatures(res.features);
      setCacheStatus(res.cacheStatus);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load features");
    }
  };

  useEffect(() => {
    void loadFeatures();
  }, []);

  const toggleFeature = async (feature: FeatureConfig) => {
    setUpdatingKey(feature.key);
    setError(null);
    try {
      await apiClient.updateFeature(feature.key, {
        enabled: !feature.enabled,
        expectedVersion: feature.version,
        updatedBy: "web-operator",
      });
      await loadFeatures();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(`[${err.code}] ${err.message}`);
      } else {
        setError("Failed to update feature");
      }
    } finally {
      setUpdatingKey(null);
    }
  };

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>Feature Management</h2>
          <p className="muted">
            Version-checked updates with deterministic cache invalidation on write. Last read:{" "}
            <strong>{cacheStatus ?? "..."}</strong>
          </p>
        </div>
        <button type="button" className="secondary" onClick={() => void loadFeatures()}>
          Refresh
        </button>
      </div>

      {error && <div className="alert err">{error}</div>}

      <div className="feature-list">
        {features.map((f) => (
          <div key={f.key} className="feature-item">
            <div>
              <div className="feature-title">
                <strong>{f.name}</strong>
                <code>{f.key}</code>
                <span className="pill">v{f.version}</span>
              </div>
              <p className="muted">{f.description}</p>
              {f.maxTransactionLimitCents !== null && (
                <div className="muted">
                  Limit: ${(f.maxTransactionLimitCents / 100).toFixed(2)} USD
                </div>
              )}
            </div>

            <div className="feature-actions">
              <span className={`badge ${f.enabled ? "ok" : "err"}`}>
                {f.enabled ? "ENABLED" : "DISABLED"}
              </span>
              <button
                type="button"
                className="secondary"
                disabled={updatingKey === f.key}
                onClick={() => void toggleFeature(f)}
              >
                {f.enabled ? "Disable" : "Enable"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
