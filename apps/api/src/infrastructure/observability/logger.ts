import type { LogLevel, StructuredLogEntry } from "@alignerr/contracts";

const SENSITIVE_KEY_PATTERN = /(accountnumber|cardnumber|ssn|token|password|secret)/i;

function sanitizeMetadata(input: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key) && typeof value === "string") {
      sanitized[key] = value.length > 4 ? `****${value.slice(-4)}` : "****";
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      sanitized[key] = sanitizeMetadata(value as Record<string, unknown>);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export class StructuredLogger {
  private readonly buffer: StructuredLogEntry[] = [];

  constructor(
    private readonly options: {
      maxEntries?: number;
      emitToStdout?: boolean;
    } = {}
  ) {}

  log(
    level: LogLevel,
    service: string,
    event: string,
    correlationId: string,
    metadata: Record<string, unknown> = {}
  ): StructuredLogEntry {
    const entry: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      service,
      event,
      correlationId,
      metadata: sanitizeMetadata(metadata),
    };

    const maxEntries = this.options.maxEntries ?? 200;
    this.buffer.push(entry);
    if (this.buffer.length > maxEntries) {
      this.buffer.shift();
    }

    if (this.options.emitToStdout ?? process.env.NODE_ENV !== "test") {
      process.stdout.write(`${JSON.stringify(entry)}\n`);
    }

    return entry;
  }

  info(service: string, event: string, correlationId: string, metadata?: Record<string, unknown>) {
    return this.log("INFO", service, event, correlationId, metadata);
  }

  warn(service: string, event: string, correlationId: string, metadata?: Record<string, unknown>) {
    return this.log("WARN", service, event, correlationId, metadata);
  }

  error(service: string, event: string, correlationId: string, metadata?: Record<string, unknown>) {
    return this.log("ERROR", service, event, correlationId, metadata);
  }

  getRecentLogs(limit = 50): StructuredLogEntry[] {
    return this.buffer.slice(-limit).reverse();
  }
}
