import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertNodeVersion, loadConfig } from '../config/env.js';
import { runMigrations } from '../db/migrations.js';
import { logger } from '../observability/logger.js';

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function main(): void {
  assertNodeVersion(22, 5);
  const config = loadConfig();
  const dbPath = parseArg('--db') ?? config.dbPath;

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const raw = new DatabaseSync(dbPath);
  try {
    const result = runMigrations(raw, { appMode: config.appMode });
    logger.info('Migrations complete', {
      dbPath,
      appMode: config.appMode,
      fromVersion: result.fromVersion,
      toVersion: result.toVersion,
      applied: result.applied,
    });
    process.stdout.write(`${JSON.stringify({ ok: true, dbPath, ...result })}\n`);
  } finally {
    raw.close();
  }
}

main();
