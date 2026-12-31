import { loadConfig } from './config/env.js';
import { createDatabase } from './db/database.js';
import { logger, setLogLevel } from './observability/logger.js';
import { createHttpErpAdapter } from './services/httpErpAdapter.js';
import { processOutboxBatch } from './services/outboxWorker.js';

const config = loadConfig();
setLogLevel(config.logLevel);

const db = createDatabase(config.dbPath, { appMode: config.appMode });
const adapter = createHttpErpAdapter(config);

let running = true;
const pollMs = Math.max(1000, Number(process.env.OUTBOX_POLL_MS || 5000));

logger.info('Outbox worker started', {
  appMode: config.appMode,
  pollMs,
  outboundConfigured: Boolean(adapter.outboundUrl),
});

async function loop(): Promise<void> {
  while (running) {
    try {
      const res = await processOutboxBatch(db, adapter, {
        limit: 10,
        defaultPostingEnabled: config.featureOutboundPosting,
      });
      if (res.claimed > 0) {
        logger.info('Outbox batch processed', { ...res });
      }
    } catch (err) {
      logger.error('Outbox worker tick failed', {
        error: err instanceof Error ? err : String(err),
      });
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

void loop();

function shutdown(signal: string): void {
  logger.info('Outbox worker shutting down', { signal });
  running = false;
  setTimeout(() => {
    db.close();
    process.exit(0);
  }, 1000);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
