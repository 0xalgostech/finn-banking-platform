import { createAppRuntime } from "../src/app.js";

/**
 * Reproducible load & cache-efficiency validation script.
 * Exercises concurrent read/write patterns against the Express service to confirm
 * predictable latency, zero 5xx errors, and high cache hit efficiency under load.
 */
async function runLoadValidation() {
  const runtime = createAppRuntime({
    dbPath: ":memory:",
    cacheTtlMs: 30_000,
    asyncWorkerDelayMs: 5,
    emitLogsToStdout: false,
  });

  const server = await new Promise<ReturnType<typeof runtime.app.listen>>((resolve) => {
    const s = runtime.app.listen(0, "127.0.0.1", () => resolve(s));
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not determine ephemeral port");
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const totalFeatureReads = 300;
  const totalBalanceChecks = 100;
  const latencies: number[] = [];
  let failures = 0;

  const startMs = performance.now();

  const jobs: Array<() => Promise<void>> = [];

  for (let i = 0; i < totalFeatureReads; i += 1) {
    jobs.push(async () => {
      const t0 = performance.now();
      const res = await fetch(`${baseUrl}/api/v1/features`);
      latencies.push(performance.now() - t0);
      if (!res.ok) failures += 1;
    });
  }

  for (let i = 0; i < totalBalanceChecks; i += 1) {
    jobs.push(async () => {
      const t0 = performance.now();
      const res = await fetch(`${baseUrl}/api/v1/banking/conversations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "CHECK_BALANCE",
          accountId: "acct_checking_01",
          idempotencyKey: `load-bal-${i}`,
        }),
      });
      latencies.push(performance.now() - t0);
      if (!res.ok) failures += 1;
    });
  }

  // Run with bounded concurrency (25 workers) to simulate realistic concurrent traffic
  const concurrency = 25;
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (nextIndex < jobs.length) {
        const current = nextIndex;
        nextIndex += 1;
        await jobs[current]!();
      }
    })
  );
  const totalDurationMs = performance.now() - startMs;

  const snapshotRes = await fetch(`${baseUrl}/api/v1/observability/snapshot`);
  const snapshot = (await snapshotRes.json()) as {
    totalRequests: number;
    errorRequests: number;
    avgLatencyMs: number;
    cache: { hits: number; misses: number; hitRate: number };
  };

  server.close();

  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;

  console.log("=== Load & Cache Efficiency Validation ===");
  console.log(`Total concurrent requests: ${totalFeatureReads + totalBalanceChecks}`);
  console.log(`Total wall time:           ${totalDurationMs.toFixed(1)} ms`);
  console.log(`Client p95 latency:        ${p95.toFixed(2)} ms`);
  console.log(`Server avg latency:        ${snapshot.avgLatencyMs.toFixed(2)} ms`);
  console.log(`Failures:                  ${failures} (server 5xx: ${snapshot.errorRequests})`);
  console.log(
    `Cache performance:         hits=${snapshot.cache.hits}, misses=${snapshot.cache.misses}, hitRate=${(
      snapshot.cache.hitRate * 100
    ).toFixed(1)}%`
  );

  if (failures > 0 || snapshot.errorRequests > 0) {
    process.exitCode = 1;
  }
}

void runLoadValidation();
