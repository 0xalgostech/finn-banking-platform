export class MetricsCollector {
  private readonly startedAtMs = Date.now();
  private totalRequests = 0;
  private errorRequests = 0;
  private totalLatencyMs = 0;

  recordRequest(durationMs: number, statusCode: number): void {
    this.totalRequests += 1;
    this.totalLatencyMs += durationMs;
    if (statusCode >= 500) {
      this.errorRequests += 1;
    }
  }

  getSummary() {
    const avgLatencyMs =
      this.totalRequests === 0 ? 0 : Number((this.totalLatencyMs / this.totalRequests).toFixed(2));
    const uptimeSeconds = Number(((Date.now() - this.startedAtMs) / 1000).toFixed(1));
    return {
      uptimeSeconds,
      totalRequests: this.totalRequests,
      errorRequests: this.errorRequests,
      avgLatencyMs,
    };
  }
}
