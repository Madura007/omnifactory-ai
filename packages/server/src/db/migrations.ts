import type { DatabaseSync } from 'node:sqlite';
import { SYSTEM_CODES } from '@omnifactory/shared';
import { logger } from '../observability/logger.js';

export const LATEST_SCHEMA_VERSION = 4;

interface Migration {
  version: number;
  name: string;
  up(raw: DatabaseSync): void;
}

function tableExists(raw: DatabaseSync, tableName: string): boolean {
  const row = raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  return Boolean(row);
}

function getColumnNames(raw: DatabaseSync, tableName: string): Set<string> {
  if (!tableExists(raw, tableName)) return new Set();
  const rows = raw.prepare(`PRAGMA table_info(${tableName})`).all();
  return new Set(rows.map((r) => String(r.name)));
}

function ensureColumn(
  raw: DatabaseSync,
  tableName: string,
  columnName: string,
  definition: string,
): void {
  const cols = getColumnNames(raw, tableName);
  if (!cols.has(columnName)) {
    raw.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

export function buildSearchText(fields: {
  recordNo?: string;
  title?: string;
  status?: string;
  owner?: string;
  batchNo?: string | null;
  version?: string | null;
}): string {
  return [
    fields.recordNo ?? '',
    fields.title ?? '',
    fields.status ?? '',
    fields.owner ?? '',
    fields.batchNo ?? '',
    fields.version ?? '',
  ]
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function applyPragmas(raw: DatabaseSync): void {
  raw.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -32000;
    PRAGMA foreign_keys = ON;
    PRAGMA wal_autocheckpoint = 1000;
  `);
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'baseline_core_tables',
    up(raw) {
      raw.exec(`
        CREATE TABLE IF NOT EXISTS tenant_config (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          company_name TEXT NOT NULL,
          active_preset_id TEXT,
          selected_systems_json TEXT NOT NULL,
          ai_settings_json TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS system_records (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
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
          row_version INTEGER NOT NULL DEFAULT 1,
          deleted_at TEXT,
          search_text TEXT NOT NULL DEFAULT '',
          is_demo INTEGER NOT NULL DEFAULT 0,
          payload_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS integration_events (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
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

        CREATE TABLE IF NOT EXISTS lineage_edges (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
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

        CREATE TABLE IF NOT EXISTS ai_messages (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          user_id TEXT NOT NULL DEFAULT 'legacy',
          session_id TEXT NOT NULL,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          mode TEXT NOT NULL,
          active_systems_json TEXT NOT NULL,
          focused_system TEXT,
          reasoning_steps_json TEXT,
          action_cards_json TEXT,
          used_tools_json TEXT,
          degraded INTEGER NOT NULL DEFAULT 0,
          degrade_reason TEXT,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 2,
    name: 'upgrade_legacy_columns_dedup_and_indexes',
    up(raw) {
      ensureColumn(raw, 'tenant_config', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
      ensureColumn(raw, 'system_records', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
      ensureColumn(raw, 'system_records', 'row_version', 'INTEGER NOT NULL DEFAULT 1');
      ensureColumn(raw, 'system_records', 'deleted_at', 'TEXT');
      ensureColumn(raw, 'system_records', 'search_text', "TEXT NOT NULL DEFAULT ''");
      ensureColumn(raw, 'system_records', 'is_demo', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn(raw, 'integration_events', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
      ensureColumn(raw, 'lineage_edges', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
      ensureColumn(raw, 'ai_messages', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
      ensureColumn(raw, 'ai_messages', 'user_id', "TEXT NOT NULL DEFAULT 'legacy'");
      ensureColumn(raw, 'ai_messages', 'degraded', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn(raw, 'ai_messages', 'degrade_reason', 'TEXT');

      // Backfill search_text and deduplicate any conflicting (tenant_id, system_code, record_no)
      const records = raw
        .prepare(
          'SELECT id, tenant_id, system_code, record_no, title, status, owner, batch_no, version, deleted_at, search_text FROM system_records ORDER BY updated_at DESC, id ASC',
        )
        .all();

      const seenActive = new Map<string, number>();
      const updateSearchStmt = raw.prepare(
        'UPDATE system_records SET search_text = ? WHERE id = ?',
      );
      const dedupStmt = raw.prepare(
        'UPDATE system_records SET record_no = ?, search_text = ? WHERE id = ?',
      );

      for (const r of records) {
        const id = String(r.id);
        const tenantId = String(r.tenant_id ?? 'default');
        const systemCode = String(r.system_code);
        let recordNo = String(r.record_no);
        const isDeleted = r.deleted_at !== null && r.deleted_at !== undefined;

        if (!isDeleted) {
          const key = `${tenantId}::${systemCode}::${recordNo}`;
          const count = seenActive.get(key) ?? 0;
          if (count > 0) {
            const newRecordNo = `${recordNo}-DUP-${count}`;
            logger.warn('Migration v2 deduplicated conflicting record_no', {
              id,
              systemCode,
              oldRecordNo: recordNo,
              newRecordNo,
            });
            recordNo = newRecordNo;
            const search = buildSearchText({
              recordNo,
              title: String(r.title ?? ''),
              status: String(r.status ?? ''),
              owner: String(r.owner ?? ''),
              batchNo: r.batch_no ? String(r.batch_no) : null,
              version: r.version ? String(r.version) : null,
            });
            dedupStmt.run(recordNo, search, id);
            seenActive.set(key, count + 1);
            continue;
          }
          seenActive.set(key, 1);
        }

        const currentSearch = String(r.search_text ?? '');
        if (!currentSearch) {
          const search = buildSearchText({
            recordNo,
            title: String(r.title ?? ''),
            status: String(r.status ?? ''),
            owner: String(r.owner ?? ''),
            batchNo: r.batch_no ? String(r.batch_no) : null,
            version: r.version ? String(r.version) : null,
          });
          updateSearchStmt.run(search, id);
        }
      }

      // Deduplicate lineage_edges before unique index
      const edges = raw
        .prepare('SELECT id, tenant_id, from_node, to_node, relation FROM lineage_edges ORDER BY timestamp ASC, id ASC')
        .all();
      const seenEdges = new Set<string>();
      const delEdge = raw.prepare('DELETE FROM lineage_edges WHERE id = ?');
      for (const e of edges) {
        const key = `${String(e.tenant_id ?? 'default')}::${String(e.from_node)}::${String(e.to_node)}::${String(e.relation)}`;
        if (seenEdges.has(key)) {
          delEdge.run(String(e.id));
        } else {
          seenEdges.add(key);
        }
      }

      raw.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS ux_records_tenant_sys_no
          ON system_records(tenant_id, system_code, record_no)
          WHERE deleted_at IS NULL;

        CREATE INDEX IF NOT EXISTS idx_records_tenant_sys_del_upd
          ON system_records(tenant_id, system_code, deleted_at, updated_at DESC, id DESC);

        CREATE INDEX IF NOT EXISTS idx_records_tenant_sys_status_del
          ON system_records(tenant_id, system_code, status, deleted_at);

        CREATE INDEX IF NOT EXISTS idx_records_search_text
          ON system_records(tenant_id, system_code, search_text);

        CREATE INDEX IF NOT EXISTS idx_events_status ON integration_events(status);
        CREATE INDEX IF NOT EXISTS idx_events_event_id ON integration_events(event_id);
        CREATE INDEX IF NOT EXISTS idx_events_tenant_upd ON integration_events(tenant_id, updated_at DESC);

        CREATE UNIQUE INDEX IF NOT EXISTS ux_lineage_tenant_edge
          ON lineage_edges(tenant_id, from_node, to_node, relation);
        CREATE INDEX IF NOT EXISTS idx_lineage_from ON lineage_edges(from_node);
        CREATE INDEX IF NOT EXISTS idx_lineage_to ON lineage_edges(to_node);

        CREATE INDEX IF NOT EXISTS idx_ai_messages_session_user
          ON ai_messages(tenant_id, session_id, user_id, created_at);
      `);
    },
  },
  {
    version: 3,
    name: 'auth_rbac_audit_and_idempotency',
    up(raw) {
      raw.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          username TEXT NOT NULL,
          display_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(tenant_id, username)
        );

        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          csrf_token TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          revoked_at TEXT,
          ip_address TEXT,
          user_agent TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);

        CREATE TABLE IF NOT EXISTS service_accounts (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'planner',
          scopes_json TEXT NOT NULL,
          key_prefix TEXT NOT NULL,
          key_hash TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'active',
          expires_at TEXT,
          last_used_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          actor_id TEXT NOT NULL,
          actor_name TEXT NOT NULL,
          actor_role TEXT NOT NULL,
          actor_type TEXT NOT NULL,
          action TEXT NOT NULL,
          resource_type TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          system_code TEXT,
          before_summary_json TEXT,
          after_summary_json TEXT,
          request_id TEXT NOT NULL,
          ip_address TEXT,
          result TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_logs(tenant_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);
        CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id);

        CREATE TABLE IF NOT EXISTS idempotency_keys (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          idempotency_key TEXT NOT NULL,
          method TEXT NOT NULL,
          route TEXT NOT NULL,
          payload_hash TEXT NOT NULL,
          status_code INTEGER NOT NULL,
          response_json TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(tenant_id, idempotency_key)
        );
      `);
    },
  },
  {
    version: 4,
    name: 'outbox_ai_proposals_kpi_imports_flags_telemetry',
    up(raw) {
      raw.exec(`
        CREATE TABLE IF NOT EXISTS outbox_jobs (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          event_id TEXT NOT NULL,
          adapter_name TEXT NOT NULL DEFAULT 'http_erp',
          target_url TEXT,
          status TEXT NOT NULL DEFAULT 'PENDING',
          attempt_count INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 5,
          next_retry_at TEXT,
          last_error TEXT,
          remote_voucher_no TEXT,
          reconciled_at TEXT,
          reconciled_by TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_outbox_status_retry ON outbox_jobs(status, next_retry_at);
        CREATE INDEX IF NOT EXISTS idx_outbox_event_id ON outbox_jobs(event_id);

        CREATE TABLE IF NOT EXISTS ai_action_proposals (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          session_id TEXT NOT NULL,
          proposer_id TEXT NOT NULL,
          proposer_name TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          target_system TEXT NOT NULL,
          action_type TEXT NOT NULL,
          risk_level TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          payload_hash TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
          approved_by TEXT,
          approved_at TEXT,
          rejected_by TEXT,
          rejected_at TEXT,
          rejection_reason TEXT,
          executed_by TEXT,
          executed_at TEXT,
          execution_result TEXT,
          event_id TEXT,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_proposals_tenant_status ON ai_action_proposals(tenant_id, status, created_at DESC);

        CREATE TABLE IF NOT EXISTS ai_approval_logs (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          proposal_id TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          actor_name TEXT NOT NULL,
          actor_role TEXT NOT NULL,
          decision TEXT NOT NULL,
          reason TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_approval_proposal ON ai_approval_logs(proposal_id);

        CREATE TABLE IF NOT EXISTS ai_usage_logs (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          user_id TEXT,
          provider TEXT NOT NULL,
          model TEXT,
          prompt_tokens INTEGER NOT NULL DEFAULT 0,
          completion_tokens INTEGER NOT NULL DEFAULT 0,
          latency_ms INTEGER NOT NULL DEFAULT 0,
          degraded INTEGER NOT NULL DEFAULT 0,
          degrade_reason TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_usage_tenant_created ON ai_usage_logs(tenant_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS kpi_definitions (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          name TEXT NOT NULL,
          unit TEXT NOT NULL,
          target REAL NOT NULL,
          lower_is_better INTEGER NOT NULL DEFAULT 0,
          required_systems_json TEXT NOT NULL,
          formula TEXT NOT NULL,
          formula_version TEXT NOT NULL DEFAULT 'v1.0.0',
          effective_from TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS import_batches (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          entity_type TEXT NOT NULL,
          system_code TEXT,
          file_name TEXT,
          status TEXT NOT NULL DEFAULT 'STAGED',
          total_rows INTEGER NOT NULL DEFAULT 0,
          valid_rows INTEGER NOT NULL DEFAULT 0,
          error_rows INTEGER NOT NULL DEFAULT 0,
          errors_json TEXT NOT NULL DEFAULT '[]',
          committed_ids_json TEXT NOT NULL DEFAULT '[]',
          created_by TEXT NOT NULL,
          committed_by TEXT,
          rolled_back_by TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS import_batch_rows (
          id TEXT PRIMARY KEY,
          batch_id TEXT NOT NULL,
          row_number INTEGER NOT NULL,
          raw_json TEXT NOT NULL,
          normalized_json TEXT,
          is_valid INTEGER NOT NULL DEFAULT 0,
          errors_json TEXT NOT NULL DEFAULT '[]',
          FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_import_rows_batch ON import_batch_rows(batch_id, row_number);

        CREATE TABLE IF NOT EXISTS feature_flags (
          key TEXT PRIMARY KEY,
          enabled INTEGER NOT NULL DEFAULT 0,
          description TEXT NOT NULL,
          updated_by TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS frontend_telemetry_errors (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL DEFAULT 'default',
          user_id TEXT,
          route TEXT,
          message TEXT NOT NULL,
          stack_truncated TEXT,
          app_version TEXT,
          vitals_json TEXT,
          request_id TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_telemetry_created ON frontend_telemetry_errors(created_at DESC);
      `);
    },
  },
];

function seedDefaults(raw: DatabaseSync, appMode: 'production' | 'demo'): void {
  const now = new Date().toISOString();

  const existingTenant = raw.prepare('SELECT id FROM tenant_config WHERE id = ?').get('default');
  if (!existingTenant) {
    raw
      .prepare(
        `INSERT INTO tenant_config (id, tenant_id, company_name, active_preset_id, selected_systems_json, ai_settings_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'default',
        'default',
        appMode === 'production' ? 'OmniFactory 企业工作空间' : 'OmniFactory 智造示范工厂',
        'FULL_SUITE',
        JSON.stringify([...SYSTEM_CODES]),
        JSON.stringify({ provider: 'builtin' }),
        now,
      );
  }

  const defaultFlags: Array<{ key: string; enabled: number; description: string }> = [
    {
      key: 'FEATURE_BYOK_ENABLED',
      enabled: 0,
      description: '是否允许租户启用外部 OpenAI 兼容 BYOK 模型网关（生产默认关闭）。',
    },
    {
      key: 'FEATURE_OUTBOUND_POSTING',
      enabled: 0,
      description: '是否启用 Outbox Worker 向外部 ERP/WMS 适配器主动过账。',
    },
    {
      key: 'FEATURE_NEW_APPROVAL_FLOW',
      enabled: 1,
      description: '是否强制执行服务端 AI 提案签批与高风险双人复核。',
    },
    {
      key: 'FEATURE_DEMO_MODE',
      enabled: appMode === 'demo' ? 1 : 0,
      description: '当前实例是否允许演示数据与回执丢失模拟接口。',
    },
  ];

  const insertFlag = raw.prepare(
    `INSERT OR IGNORE INTO feature_flags (key, enabled, description, updated_at)
     VALUES (?, ?, ?, ?)`,
  );
  for (const f of defaultFlags) {
    insertFlag.run(f.key, f.enabled, f.description, now);
  }

  const defaultKpis: Array<{
    id: string;
    name: string;
    unit: string;
    target: number;
    lowerIsBetter: number;
    requiredSystems: string[];
    formula: string;
  }> = [
    {
      id: 'otd',
      name: '订单准交率 (OTD)',
      unit: '%',
      target: 95,
      lowerIsBetter: 0,
      requiredSystems: ['OMS', 'TMS'],
      formula: '(按期交付订单加权数 ÷ 考核期订单总数) × 100%',
    },
    {
      id: 'oee',
      name: '设备综合效率 (OEE)',
      unit: '%',
      target: 85,
      lowerIsBetter: 0,
      requiredSystems: ['MES', 'SCADA', 'EAM'],
      formula: '可用率 × 性能稼动率 × 良品率（缺少分量时使用报工实测 OEE 均值）',
    },
    {
      id: 'fpy',
      name: '首次合格率 (FPY)',
      unit: '%',
      target: 96,
      lowerIsBetter: 0,
      requiredSystems: ['QMS', 'MES', 'LIMS'],
      formula: '(一次检验合格放行数量 ÷ 检验总数量) × 100%',
    },
    {
      id: 'stock_accuracy',
      name: '账实一致率 (Inventory Accuracy)',
      unit: '%',
      target: 99,
      lowerIsBetter: 0,
      requiredSystems: ['WMS', 'ERP'],
      formula: '(1 - Σ|账面数 - 盘点实数| ÷ Σ账面总数) × 100%',
    },
    {
      id: 'on_time_supply',
      name: '供应商准交率 (OTD-S)',
      unit: '%',
      target: 90,
      lowerIsBetter: 0,
      requiredSystems: ['SRM', 'ERP'],
      formula: '(按期承诺到货数量 ÷ 采购订单确认总量) × 100%',
    },
    {
      id: 'wip_cycle',
      name: '工单平均周期 (WIP Cycle)',
      unit: '天',
      target: 7.5,
      lowerIsBetter: 1,
      requiredSystems: ['MES', 'APS'],
      formula: 'Σ(工单实际/预计工时 ÷ 16h双班日) ÷ 在制与完工工单数',
    },
  ];

  const insertKpi = raw.prepare(
    `INSERT OR IGNORE INTO kpi_definitions (
      id, tenant_id, name, unit, target, lower_is_better, required_systems_json,
      formula, formula_version, effective_from, updated_at
    ) VALUES (?, 'default', ?, ?, ?, ?, ?, ?, 'v1.0.0', '2026-01-01T00:00:00.000Z', ?)`,
  );
  for (const k of defaultKpis) {
    insertKpi.run(
      k.id,
      k.name,
      k.unit,
      k.target,
      k.lowerIsBetter,
      JSON.stringify(k.requiredSystems),
      k.formula,
      now,
    );
  }
}

export function getSchemaVersion(raw: DatabaseSync): number {
  if (!tableExists(raw, 'schema_migrations')) return 0;
  const row = raw.prepare('SELECT COALESCE(MAX(version), 0) AS ver FROM schema_migrations').get();
  return Number(row?.ver ?? 0);
}

export function runMigrations(
  raw: DatabaseSync,
  options: { appMode?: 'production' | 'demo' } = {},
): { fromVersion: number; toVersion: number; applied: string[] } {
  applyPragmas(raw);

  raw.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const currentVersion = getSchemaVersion(raw);
  if (currentVersion > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `SCHEMA_VERSION_AHEAD: Database schema version ${currentVersion} is newer than supported ${LATEST_SCHEMA_VERSION}. Refusing to start.`,
    );
  }

  const applied: string[] = [];
  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) continue;
    raw.exec('BEGIN IMMEDIATE');
    try {
      migration.up(raw);
      raw
        .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(migration.version, migration.name, new Date().toISOString());
      raw.exec('COMMIT');
      applied.push(`v${migration.version}:${migration.name}`);
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  }

  seedDefaults(raw, options.appMode ?? 'demo');

  return {
    fromVersion: currentVersion,
    toVersion: getSchemaVersion(raw),
    applied,
  };
}
