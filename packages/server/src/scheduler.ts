import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config/env.js';
import { createDatabase } from './db/database.js';
import { logger, setLogLevel } from './observability/logger.js';

const config = loadConfig();
setLogLevel(config.logLevel);

const db = createDatabase(config.dbPath, { appMode: config.appMode });

function runConsistencyCheck(): void {
  const outboxDead = db.listOutboxJobs({ status: 'DEAD_LETTER', limit: 100 }).pagination.total;
  const outboxPending = db.listOutboxJobs({ status: 'PENDING', limit: 100 }).pagination.total;
  const demoLeakCount =
    config.appMode === 'production'
      ? Number(
          db.raw
            .prepare('SELECT COUNT(*) AS cnt FROM system_records WHERE is_demo = 1 AND deleted_at IS NULL')
            .get()?.cnt ?? 0,
        )
      : 0;
  const kpiCount = db.listKpiDefinitions().length;

  const report = {
    checkedAt: new Date().toISOString(),
    appMode: config.appMode,
    outboxDead,
    outboxPending,
    demoLeakCount,
    kpiCount,
  };

  if (outboxDead > 0 || demoLeakCount > 0) {
    logger.warn('Consistency check found alerts', report);
  } else {
    logger.info('Consistency check healthy', report);
  }
}

function runOnlineBackup(): void {
  if (db.dbPath === ':memory:') return;
  try {
    fs.mkdirSync(config.backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outFile = path.join(config.backupDir, `omnifactory-${stamp}.db`);
    const escaped = outFile.replace(/'/g, "''");
    db.raw.exec(`VACUUM INTO '${escaped}'`);
    logger.info('Scheduled online backup created', { outFile });

    // Retention cleanup
    const cutoffMs = Date.now() - config.backupRetentionDays * 86_400_000;
    for (const file of fs.readdirSync(config.backupDir)) {
      if (!file.startsWith('omnifactory-') || !file.endsWith('.db')) continue;
      const fullPath = path.join(config.backupDir, file);
      const stat = fs.statSync(fullPath);
      if (stat.mtimeMs < cutoffMs) {
        fs.unlinkSync(fullPath);
        logger.info('Expired backup pruned', { file });
      }
    }
  } catch (err) {
    logger.error('Scheduled backup failed', {
      error: err instanceof Error ? err : String(err),
    });
  }
}

const checkIntervalMs = Math.max(60_000, Number(process.env.CHECK_INTERVAL_MS || 60 * 60 * 1000));
const backupIntervalMs = Math.max(
  300_000,
  Number(process.env.BACKUP_INTERVAL_MS || 6 * 60 * 60 * 1000),
);

logger.info('Scheduler started', {
  appMode: config.appMode,
  checkIntervalMs,
  backupIntervalMs,
  backupDir: config.backupDir,
});

runConsistencyCheck();
const checkTimer = setInterval(runConsistencyCheck, checkIntervalMs);
const backupTimer = setInterval(runOnlineBackup, backupIntervalMs);

function shutdown(signal: string): void {
  logger.info('Scheduler shutting down', { signal });
  clearInterval(checkTimer);
  clearInterval(backupTimer);
  db.close();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
