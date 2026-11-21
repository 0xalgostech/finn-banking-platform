import { useState } from "react";
import { BankingConsole } from "./components/BankingConsole.js";
import { FeatureManager } from "./components/FeatureManager.js";
import { ObservabilityPanel } from "./components/ObservabilityPanel.js";

type Tab = "banking" | "features" | "observability";

export function App() {
  const [activeTab, setActiveTab] = useState<Tab>("banking");

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <h1>Conversational Banking &amp; Feature Control Platform</h1>
          <p className="muted">
            Tight API contracts · Deterministic cache invalidation · Async state-machine workflows
          </p>
        </div>
        <nav className="tabs">
          <button
            type="button"
            className={activeTab === "banking" ? "active" : ""}
            onClick={() => setActiveTab("banking")}
          >
            Banking Workflows
          </button>
          <button
            type="button"
            className={activeTab === "features" ? "active" : ""}
            onClick={() => setActiveTab("features")}
          >
            Feature Management
          </button>
          <button
            type="button"
            className={activeTab === "observability" ? "active" : ""}
            onClick={() => setActiveTab("observability")}
          >
            Observability
          </button>
        </nav>
      </header>

      <main className="main-content">
        {activeTab === "banking" && <BankingConsole />}
        {activeTab === "features" && <FeatureManager />}
        {activeTab === "observability" && <ObservabilityPanel />}
      </main>
    </div>
  );
}
