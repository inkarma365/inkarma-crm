export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NODE_ENV === "production") {
      // fail fast (before the database is opened or created): pm2 shows the crash and the log says why
      const { productionEnvErrors } = await import("./lib/env-check");
      const errors = productionEnvErrors(process.env);
      if (errors.length > 0) {
        for (const e of errors) console.error(`[config] ${e}`);
        console.error("[config] Configurazione di produzione non valida: il CRM non parte. Correggi il file .env e riavvia.");
        process.exit(1);
      }
    }
    const { getDb } = await import("./db/client");
    const { runMigrations } = await import("./db/migrate");
    runMigrations(getDb());
    if (process.env.MONITOR_WORKER !== "off" && process.env.NEXT_PHASE !== "phase-production-build") {
      const { getDeps } = await import("./server/deps");
      const { startMonitorWorker } = await import("./server/monitor-worker");
      startMonitorWorker(getDb, getDeps);
    }
  }
}
