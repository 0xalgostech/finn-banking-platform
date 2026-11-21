import { useEffect, useState } from "react";
import type { ObservabilitySnapshot } from "@alignerr/contracts";
import { apiClient } from "../api/client.js";

export function ObservabilityPanel() {
  const [snapshot, setSnapshot] = useState<ObservabilitySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSnapshot = async () => {
    try {
      const data = await apiClient.getObservabilitySnapshot();
      setSnapshot(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch observability snapshot");
    }
  };

  useEffect(() => {
    void loadSnapshot();
  }, []);

  if (error) {
    return <div className="alert err">{error}</div>;
  }

  if (!snapshot) {
    return <div className="card">Loading observability snapshot...</div>;
  }

  return (
    <div className="panel-grid">
      <section className="card">
        <div className="card-header">
          <h2>Service Health &amp; Cache</h2>
          <button type="button" className="secondary" onClick={() => void loadSnapshot()}>
            Refresh
          </button>
        </div>
        <div className="metric-grid">
          <div className="metric">
            <span className="muted">Status</span>
            <strong>{snapshot.status}</strong>
          </div>
          <div className="metric">
            <span className="muted">Total Requests</span>
            <strong>{snapshot.totalRequests}</strong>
          </div>
          <div className="metric">
            <span className="muted">Avg Latency</span>
            <strong>{snapshot.avgLatencyMs} ms</strong>
          </div>
          <div className="metric">
            <span className="muted">Cache Hit Rate</span>
            <strong>{(snapshot.cache.hitRate * 100).toFixed(1)}%</strong>
          </div>
          <div className="metric">
            <span className="muted">Cache Invalidations</span>
            <strong>{snapshot.cache.invalidations}</strong>
          </div>
          <div className="metric">
            <span className="muted">5xx Errors</span>
            <strong>{snapshot.errorRequests}</strong>
          </div>
        </div>
      </section>

      <section className="card">
        <h2>Workflow States</h2>
        <div className="metric-grid">
          {Object.entries(snapshot.workflowCountsByState).map(([state, count]) => (
            <div key={state} className="metric">
              <span className="muted">{state}</span>
              <strong>{count}</strong>
            </div>
          ))}
        </div>
      </section>

      <section className="card full-width">
        <h2>Structured Transition &amp; Request Logs</h2>
        <div className="log-list">
          {snapshot.recentLogs.map((entry, idx) => (
            <div key={idx} className="log-row">
              <span className={`badge ${entry.level === "ERROR" ? "err" : entry.level === "WARN" ? "warn" : "ok"}`}>
                {entry.level}
              </span>
              <code>{entry.service}</code>
              <strong>{entry.event}</strong>
              <span className="muted">{entry.correlationId.slice(0, 8)}</span>
              <code className="log-meta">{JSON.stringify(entry.metadata)}</code>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
