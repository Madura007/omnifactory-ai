import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { assertNodeVersion, loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/database.js';
import { LATEST_SCHEMA_VERSION, runMigrations } from '../src/db/migrations.js';
import { redactString, redactValue } from '../src/observability/logger.js';
import { DEMO_ACCOUNTS, createTestContext, makeTempDbPath } from './helpers/factory.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const BACKUP_SCRIPT = path.join(REPO_ROOT, 'scripts', 'backup-db.mjs');
const RESTORE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'restore-db.mjs');

describe('MT-09: Real-file SQLite WAL backup & restore (plain + AES-256-GCM)', () => {
  it('backs up and restores plain and encrypted snapshots with row parity, SHA-256 & wrong-key rejection', async () => {
    const tmp = makeTempDbPath('mt09-backup');
    const backupDir = path.join(tmp.dir, 'backups');
    const restorePlainTarget = path.join(tmp.dir, 'restored-plain.db');
    const restoreEncTarget = path.join(tmp.dir, 'restored-enc.db');
    fs.mkdirSync(backupDir, { recursive: true });

    const ctx = await createTestContext({ dbPath: tmp.dbPath, appMode: 'demo' });
    const countBefore = {
      records: Number(ctx.instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM system_records').get()?.cnt ?? 0),
      events: Number(ctx.instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM integration_events').get()?.cnt ?? 0),
      users: Number(ctx.instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM users').get()?.cnt ?? 0),
    };
    assert.ok(countBefore.records >= 45);
    await ctx.server.close();
    ctx.instance.db.close();

    try {
      // 1. Plain backup
      const plainOut = execFileSync(
        process.execPath,
        [BACKUP_SCRIPT, '--db', tmp.dbPath, '--out', backupDir, '--retain-days', '7'],
        { encoding: 'utf8' },
      );
      const plainSummary = JSON.parse(plainOut) as { backupFile: string; manifestFile: string; sha256: string };
      assert.ok(fs.existsSync(plainSummary.backupFile));
      assert.ok(fs.existsSync(plainSummary.manifestFile));
      assert.ok(plainSummary.sha256.length === 64);

      // Delete original DB completely, restore from plain backup
      fs.rmSync(tmp.dbPath, { force: true });
      fs.rmSync(`${tmp.dbPath}-wal`, { force: true });
      fs.rmSync(`${tmp.dbPath}-shm`, { force: true });

      const restorePlainOut = execFileSync(
        process.execPath,
        [RESTORE_SCRIPT, '--backup', plainSummary.backupFile, '--target', restorePlainTarget, '--manifest', plainSummary.manifestFile],
        { encoding: 'utf8' },
      );
      const plainReport = JSON.parse(restorePlainOut) as { integrityCheck: string; rowMismatches: unknown[] };
      assert.equal(plainReport.integrityCheck, 'ok');
      assert.equal((plainReport.rowMismatches ?? []).length, 0);

      const restoredPlainDb = new DatabaseSync(restorePlainTarget);
      assert.equal(
        Number(restoredPlainDb.prepare('SELECT COUNT(*) AS cnt FROM system_records').get()?.cnt ?? 0),
        countBefore.records,
      );
      assert.equal(
        Number(restoredPlainDb.prepare('SELECT COUNT(*) AS cnt FROM integration_events').get()?.cnt ?? 0),
        countBefore.events,
      );
      assert.equal(
        Number(restoredPlainDb.prepare('SELECT COUNT(*) AS cnt FROM users').get()?.cnt ?? 0),
        countBefore.users,
      );
      restoredPlainDb.close();

      // 2. AES-256-GCM encrypted backup
      const secretKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const encOut = execFileSync(
        process.execPath,
        [BACKUP_SCRIPT, '--db', restorePlainTarget, '--out', backupDir, '--key', secretKey],
        { encoding: 'utf8' },
      );
      const encSummary = JSON.parse(encOut) as { backupFile: string; manifestFile: string; encrypted: boolean };
      assert.equal(encSummary.encrypted, true);
      assert.ok(encSummary.backupFile.endsWith('.enc'));

      // Wrong key must fail non-zero
      assert.throws(() => {
        execFileSync(
          process.execPath,
          [
            RESTORE_SCRIPT,
            '--backup',
            encSummary.backupFile,
            '--target',
            path.join(tmp.dir, 'should-fail.db'),
            '--key',
            'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
            '--manifest',
            encSummary.manifestFile,
          ],
          { stdio: 'pipe' },
        );
      });

      // Right key restores cleanly
      const restoreEncOut = execFileSync(
        process.execPath,
        [
          RESTORE_SCRIPT,
          '--backup',
          encSummary.backupFile,
          '--target',
          restoreEncTarget,
          '--key',
          secretKey,
          '--manifest',
          encSummary.manifestFile,
        ],
        { encoding: 'utf8' },
      );
      const encReport = JSON.parse(restoreEncOut) as { decrypted: boolean; integrityCheck: string };
      assert.equal(encReport.decrypted, true);
      assert.equal(encReport.integrityCheck, 'ok');
    } finally {
      tmp.cleanup();
    }
  });
});

describe('MT-10: Legacy v1 migration with duplicate record_no & SCHEMA_VERSION_AHEAD refusal', () => {
  it('migrates legacy v1 schema with conflicting duplicate record_no rows cleanly', () => {
    const tmp = makeTempDbPath('mt10-legacy');
    try {
      const legacy = new DatabaseSync(tmp.dbPath);
      legacy.exec(`
        CREATE TABLE tenant_config (
          id TEXT PRIMARY KEY,
          company_name TEXT NOT NULL,
          active_preset_id TEXT,
          selected_systems_json TEXT NOT NULL,
          ai_settings_json TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE system_records (
          id TEXT PRIMARY KEY,
          system_code TEXT NOT NULL,
          record_no TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          step_index INTEGER NOT NULL DEFAULT 0,
          priority TEXT NOT NULL DEFAULT 'normal',
          owner TEXT NOT NULL,
          due_date TEXT,
          version TEXT,
          batch_no TEXT,
          quantity REAL,
          unit TEXT,
          payload_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE integration_events (
          id TEXT PRIMARY KEY,
          event_id TEXT NOT NULL UNIQUE,
          event_type TEXT NOT NULL,
          source_system TEXT NOT NULL,
          target_system TEXT NOT NULL,
          mode TEXT NOT NULL DEFAULT 'async_event',
          status TEXT NOT NULL,
          attempt_count INTEGER NOT NULL DEFAULT 1,
          payload_json TEXT NOT NULL DEFAULT '{}',
          voucher_no TEXT,
          ack_message TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE lineage_edges (
          id TEXT PRIMARY KEY,
          from_node TEXT NOT NULL,
          from_label TEXT NOT NULL,
          from_type TEXT NOT NULL,
          from_system TEXT NOT NULL,
          to_node TEXT NOT NULL,
          to_label TEXT NOT NULL,
          to_type TEXT NOT NULL,
          to_system TEXT NOT NULL,
          relation TEXT NOT NULL,
          quantity REAL,
          unit TEXT,
          timestamp TEXT NOT NULL
        );
        CREATE TABLE ai_messages (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          mode TEXT NOT NULL,
          active_systems_json TEXT NOT NULL,
          focused_system TEXT,
          reasoning_steps_json TEXT,
          action_cards_json TEXT,
          used_tools_json TEXT,
          created_at TEXT NOT NULL
        );
        INSERT INTO system_records (id, system_code, record_no, title, status, owner, created_at, updated_at)
        VALUES
          ('old-1', 'MES', 'WO-DUP-99', 'Original Order', 'OPEN', 'u1', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
          ('old-2', 'MES', 'WO-DUP-99', 'Conflicting Duplicate', 'OPEN', 'u2', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      `);
      legacy.close();

      // Run migration via createDatabase
      const migrated = createDatabase(tmp.dbPath, { appMode: 'production' });
      try {
        const rows = migrated.listRecords('MES');
        assert.equal(rows.length, 2);
        const nos = rows.map((r) => r.recordNo).sort();
        assert.equal(nos[0], 'WO-DUP-99');
        assert.ok(nos[1].startsWith('WO-DUP-99-DUP-'), `Expected deduplicated record_no, got ${nos[1]}`);
        assert.equal(migrated.isReady().schemaVersion, LATEST_SCHEMA_VERSION);
      } finally {
        migrated.close();
      }
    } finally {
      tmp.cleanup();
    }
  });

  it('refuses startup with SCHEMA_VERSION_AHEAD when DB version exceeds LATEST_SCHEMA_VERSION', () => {
    const tmp = makeTempDbPath('mt10-ahead');
    try {
      const db = createDatabase(tmp.dbPath);
      db.raw
        .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(LATEST_SCHEMA_VERSION + 5, 'future_migration', new Date().toISOString());
      db.close();

      const reopen = new DatabaseSync(tmp.dbPath);
      try {
        assert.throws(() => runMigrations(reopen), /SCHEMA_VERSION_AHEAD/);
      } finally {
        reopen.close();
      }
    } finally {
      tmp.cleanup();
    }
  });
});

describe('MT-15: Production mode invariants, fail-fast config, probes, audit immutability & telemetry', () => {
  it('starts clean production DB with ZERO demo records, ZERO demo events, ZERO demo users, BYOK off & simulate-lost-ack 403', async () => {
    const ctx = await createTestContext({
      useTempFile: true,
      appMode: 'production',
      config: { bootstrapAdminPassword: 'ProdBootstrapPassword@2026' },
    });
    try {
      const recordCount = Number(
        ctx.instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM system_records').get()?.cnt ?? 0,
      );
      const eventCount = Number(
        ctx.instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM integration_events').get()?.cnt ?? 0,
      );
      assert.equal(recordCount, 0);
      assert.equal(eventCount, 0);
      assert.equal(ctx.instance.db.getUserByUsername('planner'), null);
      assert.equal(ctx.instance.db.getUserByUsername('viewer'), null);
      assert.equal(ctx.instance.db.getFeatureFlag('FEATURE_BYOK_ENABLED')?.enabled, false);

      const admin = await ctx.loginAs('admin', 'ProdBootstrapPassword@2026');
      const sim = await admin.fetchJson<{ code: string }>('/api/v1/integration/simulate-lost-ack', {
        method: 'POST',
        body: JSON.stringify({ eventId: 'EVT-PROD-SIM' }),
      });
      assert.equal(sim.status, 403);
      assert.equal(sim.data.code, 'DEMO_ONLY_ENDPOINT');
    } finally {
      await ctx.close();
    }
  });

  it('fails fast naming SESSION_SECRET when APP_MODE=production without valid secret', () => {
    const origMode = process.env.APP_MODE;
    const origSecret = process.env.SESSION_SECRET;
    try {
      process.env.APP_MODE = 'production';
      delete process.env.SESSION_SECRET;
      assert.throws(() => loadConfig({ sessionSecret: '' }), /SESSION_SECRET/);
    } finally {
      if (origMode === undefined) delete process.env.APP_MODE;
      else process.env.APP_MODE = origMode;
      if (origSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = origSecret;
    }
  });

  it('throws on unsupported Node version < 22.5.0', () => {
    assert.throws(() => assertNodeVersion(99, 0), /UNSUPPORTED_NODE_VERSION/);
  });

  it('serves /health/live (200) even when DB is closed, and /health/ready returns 503', async () => {
    const ctx = await createTestContext({ appMode: 'demo' });
    try {
      ctx.instance.db.close();
      const live = await ctx.fetchJson<{ status: string }>('/api/health/live');
      assert.equal(live.status, 200);
      assert.equal(live.data.status, 'ok');

      const ready = await ctx.fetchJson<{ status: string }>('/api/health/ready');
      assert.equal(ready.status, 503);
      assert.equal(ready.data.status, 'not_ready');
    } finally {
      await new Promise<void>((resolve) => ctx.server.close(() => resolve()));
    }
  });

  it('enforces append-only audit logs, propagates X-Request-Id, redacts logs, sanitizes telemetry & guards /metrics', async () => {
    const ctx = await createTestContext({
      appMode: 'demo',
      config: { metricsToken: 'secret-metrics-token-xyz' },
    });
    try {
      // Zero update/delete methods on AppDatabase for audit logs
      const dbKeys = Object.keys(ctx.instance.db);
      assert.ok(!dbKeys.some((k) => /updateAudit|deleteAudit|clearAudit/i.test(k)));

      // X-Request-Id propagation
      const res = await ctx.fetchRaw('/api/v1/health/live', {
        headers: { 'X-Request-Id': 'custom-trace-req-99' },
      });
      assert.equal(res.headers.get('x-request-id'), 'custom-trace-req-99');

      // Logger redaction
      const redactedObj = redactValue({
        password: 'my-secret-password',
        apiKey: 'sk-123456789',
        token: 'tok-abc',
        mobile: '13812345678',
        safe: 'ok',
      }) as Record<string, unknown>;
      assert.equal(redactedObj.password, '[REDACTED]');
      assert.equal(redactedObj.apiKey, '[REDACTED]');
      assert.equal(redactedObj.token, '[REDACTED]');
      assert.ok(!String(redactedObj.mobile).includes('13812345678'));
      assert.equal(redactedObj.safe, 'ok');
      assert.ok(!redactString('token sk-abcdef1234567890123456').includes('sk-abcdef1234567890123456'));

      // Telemetry client error sanitization
      const tel = await ctx.fetchJson<{ accepted: boolean; id: string }>(
        '/api/v1/telemetry/client-error',
        {
          method: 'POST',
          body: JSON.stringify({
            message: 'Boom with key sk-1234567890abcdef123456 and 13987654321',
            route: '/systems/MES',
            vitals: { lcp: 1200, cls: 0.02 },
          }),
        },
      );
      assert.equal(tel.status, 202);
      assert.equal(tel.data.accepted, true);
      const savedTel = ctx.instance.db.listTelemetryErrors(5).find((t) => t.id === tel.data.id)!;
      assert.ok(!savedTel.message.includes('sk-1234567890abcdef123456'));
      assert.ok(!savedTel.message.includes('13987654321'));

      // Metrics protection: unauth -> 401, viewer -> 403, valid token -> 200, admin -> 200
      assert.equal((await ctx.fetchRaw('/metrics')).status, 401);
      const viewer = await ctx.loginAs(DEMO_ACCOUNTS.viewer.username, DEMO_ACCOUNTS.viewer.password);
      assert.equal((await viewer.fetchRaw('/metrics')).status, 403);
      const tokenOk = await ctx.fetchRaw('/metrics', {
        headers: { 'X-Metrics-Token': 'secret-metrics-token-xyz' },
      });
      assert.equal(tokenOk.status, 200);
      const metricsText = await tokenOk.text();
      assert.ok(metricsText.includes('http_requests_total'));
      assert.ok(metricsText.includes('event_loop_lag_ms'));
      const admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);
      assert.equal((await admin.fetchRaw('/metrics')).status, 200);

      // Admin audit CSV export
      const csvRes = await admin.fetchRaw('/api/v1/admin/audit?format=csv');
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.headers.get('content-type')?.includes('text/csv'));
      assert.ok((await csvRes.text()).includes('createdAt,actorName'));
    } finally {
      await ctx.close();
    }
  });

  it('exposes admin system-status and rejects invalid feature flag payloads', async () => {
    const ctx = await createTestContext({ appMode: 'demo' });
    try {
      const admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);
      const status = await admin.fetchJson<{
        service: string;
        schemaVersion: number;
        outboxStats: { total: number };
      }>('/api/v1/admin/system-status');
      assert.equal(status.status, 200);
      assert.equal(status.data.service, 'omnifactory-server');
      assert.equal(status.data.schemaVersion, LATEST_SCHEMA_VERSION);
      assert.equal(typeof status.data.outboxStats.total, 'number');

      const badFlag = await admin.fetchJson('/api/v1/admin/feature-flags/FEATURE_BYOK_ENABLED', {
        method: 'PUT',
        body: JSON.stringify({ enabled: 'yes' }),
      });
      assert.equal(badFlag.status, 400);

      const goodFlag = await admin.fetchJson<{ flag: { enabled: boolean } }>(
        '/api/v1/admin/feature-flags/FEATURE_BYOK_ENABLED',
        { method: 'PUT', body: JSON.stringify({ enabled: true }) },
      );
      assert.equal(goodFlag.status, 200);
      assert.equal(goodFlag.data.flag.enabled, true);
    } finally {
      await ctx.close();
    }
  });

  it('passes node --check syntax validation on ops scripts', () => {
    for (const file of ['backup-db.mjs', 'restore-db.mjs', 'smoke-test.mjs', 'benchmark.mjs']) {
      execFileSync(process.execPath, ['--check', path.join(REPO_ROOT, 'scripts', file)]);
    }
  });
});
