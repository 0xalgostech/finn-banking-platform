import path from "node:path";
import { createAppRuntime } from "./app.js";

const PORT = Number(process.env.PORT ?? 4000);
const DB_PATH = process.env.DB_PATH ?? path.resolve(process.cwd(), "banking-platform.db");

const runtime = createAppRuntime({
  dbPath: DB_PATH,
  cacheTtlMs: 30_000,
  asyncWorkerDelayMs: 250,
  emitLogsToStdout: true,
});

runtime.app.listen(PORT, () => {
  runtime.logger.info("api-server", "server.started", "boot", {
    port: PORT,
    dbPath: DB_PATH,
  });
});
