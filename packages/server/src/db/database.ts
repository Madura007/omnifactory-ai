import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  SYSTEM_CODES,
  type AiActionCard,
  type AiMessage,
  type AiReasoningStep,
  type IntegrationEvent,
  type LineageEdge,
  type SystemCode,
  type SystemRecord,
  type TenantConfig,
} from '@omnifactory/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..', '..');

export interface AppDatabase {
  raw: DatabaseSync;
  close(): void;
  getTenantConfig(): TenantConfig;
  updateTenantConfig(patch: Partial<Omit<TenantConfig, 'id' | 'updatedAt'>>): TenantConfig;
  listRecords(systemCode: SystemCode, filters?: { status?: string; search?: string }): SystemRecord[];
  getRecord(id: string): SystemRecord | null;
  createRecord(input: Omit<SystemRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): SystemRecord;
  updateRecord(
    id: string,
    patch: Partial<Omit<SystemRecord, 'id' | 'systemCode' | 'createdAt'>>,
  ): SystemRecord | null;
  deleteRecord(id: string): boolean;
  getAllRecordsByCodes(codes: SystemCode[]): SystemRecord[];
  listEvents(filters?: {
    status?: IntegrationEvent['status'];
    sourceSystem?: SystemCode;
    targetSystem?: SystemCode;
  }): IntegrationEvent[];
  getEventByEventId(eventId: string): IntegrationEvent | null;
  saveEvent(event: Omit<IntegrationEvent, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): IntegrationEvent;
  listLineageEdges(): LineageEdge[];
  addLineageEdge(edge: Omit<LineageEdge, 'id'> & { id?: string }): LineageEdge;
  saveAiConversationMessage(
    msg: Omit<AiMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ): AiMessage;
  listAiMessages(sessionId: string): AiMessage[];
  clearAiMessages(sessionId: string): number;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToTenantConfig(row: Record<string, unknown>): TenantConfig {
  const aiSettingsRaw = parseJson<TenantConfig['aiSettings'] | undefined>(row.ai_settings_json, undefined);
  return {
    id: String(row.id),
    companyName: String(row.company_name),
    activePresetId: row.active_preset_id === null || row.active_preset_id === undefined
      ? null
      : String(row.active_preset_id),
    selectedSystems: parseJson<SystemCode[]>(row.selected_systems_json, [...SYSTEM_CODES]),
    updatedAt: String(row.updated_at),
    ...(aiSettingsRaw ? { aiSettings: aiSettingsRaw } : {}),
  };
}

function rowToRecord(row: Record<string, unknown>): SystemRecord {
  return {
    id: String(row.id),
    systemCode: String(row.system_code) as SystemCode,
    recordNo: String(row.record_no),
    title: String(row.title),
    status: String(row.status),
    stepIndex: Number(row.step_index ?? 0),
    priority: String(row.priority) as SystemRecord['priority'],
    owner: String(row.owner),
    ...(row.due_date ? { dueDate: String(row.due_date) } : {}),
    ...(row.version ? { version: String(row.version) } : {}),
    ...(row.batch_no ? { batchNo: String(row.batch_no) } : {}),
    ...(row.quantity !== null && row.quantity !== undefined ? { quantity: Number(row.quantity) } : {}),
    ...(row.unit ? { unit: String(row.unit) } : {}),
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToEvent(row: Record<string, unknown>): IntegrationEvent {
  return {
    id: String(row.id),
    eventId: String(row.event_id),
    eventType: String(row.event_type),
    sourceSystem: String(row.source_system) as SystemCode,
    targetSystem: String(row.target_system) as SystemCode,
    mode: String(row.mode) as IntegrationEvent['mode'],
    status: String(row.status) as IntegrationEvent['status'],
    attemptCount: Number(row.attempt_count ?? 1),
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    ...(row.voucher_no ? { voucherNo: String(row.voucher_no) } : {}),
    ...(row.ack_message ? { ackMessage: String(row.ack_message) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToLineageEdge(row: Record<string, unknown>): LineageEdge {
  return {
    id: String(row.id),
    fromNode: String(row.from_node),
    fromLabel: String(row.from_label),
    fromType: String(row.from_type) as LineageEdge['fromType'],
    fromSystem: String(row.from_system) as SystemCode,
    toNode: String(row.to_node),
    toLabel: String(row.to_label),
    toType: String(row.to_type) as LineageEdge['toType'],
    toSystem: String(row.to_system) as SystemCode,
    relation: String(row.relation),
    ...(row.quantity !== null && row.quantity !== undefined ? { quantity: Number(row.quantity) } : {}),
    ...(row.unit ? { unit: String(row.unit) } : {}),
    timestamp: String(row.timestamp),
  };
}

function rowToAiMessage(row: Record<string, unknown>): AiMessage {
  const reasoningSteps = parseJson<AiReasoningStep[] | undefined>(row.reasoning_steps_json, undefined);
  const actionCards = parseJson<AiActionCard[] | undefined>(row.action_cards_json, undefined);
  const usedTools = parseJson<string[] | undefined>(row.used_tools_json, undefined);
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    role: String(row.role) as AiMessage['role'],
    content: String(row.content),
    mode: String(row.mode) as AiMessage['mode'],
    activeSystems: parseJson<SystemCode[]>(row.active_systems_json, []),
    ...(row.focused_system ? { focusedSystem: String(row.focused_system) as SystemCode } : {}),
    ...(reasoningSteps ? { reasoningSteps } : {}),
    ...(actionCards ? { actionCards } : {}),
    ...(usedTools ? { usedTools } : {}),
    createdAt: String(row.created_at),
  };
}

function initSchema(raw: DatabaseSync): void {
  raw.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS tenant_config (
      id TEXT PRIMARY KEY,
      company_name TEXT NOT NULL,
      active_preset_id TEXT,
      selected_systems_json TEXT NOT NULL,
      ai_settings_json TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_records (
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

    CREATE INDEX IF NOT EXISTS idx_records_system_code ON system_records(system_code);
    CREATE INDEX IF NOT EXISTS idx_records_record_no ON system_records(record_no);
    CREATE INDEX IF NOT EXISTS idx_records_status ON system_records(status);

    CREATE TABLE IF NOT EXISTS integration_events (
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

    CREATE INDEX IF NOT EXISTS idx_events_status ON integration_events(status);
    CREATE INDEX IF NOT EXISTS idx_events_event_id ON integration_events(event_id);

    CREATE TABLE IF NOT EXISTS lineage_edges (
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

    CREATE INDEX IF NOT EXISTS idx_lineage_from ON lineage_edges(from_node);
    CREATE INDEX IF NOT EXISTS idx_lineage_to ON lineage_edges(to_node);

    CREATE TABLE IF NOT EXISTS ai_messages (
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

    CREATE INDEX IF NOT EXISTS idx_ai_messages_session ON ai_messages(session_id, created_at);
  `);

  const existing = raw.prepare('SELECT id FROM tenant_config WHERE id = ?').get('default');
  if (!existing) {
    raw
      .prepare(
        `INSERT INTO tenant_config (id, company_name, active_preset_id, selected_systems_json, ai_settings_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'default',
        'OmniFactory 智造示范工厂',
        'FULL_SUITE',
        JSON.stringify([...SYSTEM_CODES]),
        JSON.stringify({ provider: 'builtin' }),
        nowIso(),
      );
  }
}

export function createDatabase(dbPath?: string): AppDatabase {
  const resolvedPath =
    dbPath ?? (process.env.DB_PATH || path.join(SERVER_ROOT, 'data', 'omnifactory.db'));

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const raw = new DatabaseSync(resolvedPath);
  initSchema(raw);

  const db: AppDatabase = {
    raw,

    close() {
      raw.close();
    },

    getTenantConfig(): TenantConfig {
      const row = raw.prepare('SELECT * FROM tenant_config WHERE id = ?').get('default');
      if (!row) {
        const ts = nowIso();
        const fallback: TenantConfig = {
          id: 'default',
          companyName: 'OmniFactory 智造示范工厂',
          activePresetId: 'FULL_SUITE',
          selectedSystems: [...SYSTEM_CODES],
          updatedAt: ts,
          aiSettings: { provider: 'builtin' },
        };
        raw
          .prepare(
            `INSERT INTO tenant_config (id, company_name, active_preset_id, selected_systems_json, ai_settings_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            fallback.id,
            fallback.companyName,
            fallback.activePresetId,
            JSON.stringify(fallback.selectedSystems),
            JSON.stringify(fallback.aiSettings),
            ts,
          );
        return fallback;
      }
      return rowToTenantConfig(row);
    },

    updateTenantConfig(patch: Partial<Omit<TenantConfig, 'id' | 'updatedAt'>>): TenantConfig {
      const current = db.getTenantConfig();
      const next: TenantConfig = {
        ...current,
        ...(patch.companyName !== undefined ? { companyName: patch.companyName } : {}),
        ...(patch.activePresetId !== undefined ? { activePresetId: patch.activePresetId } : {}),
        ...(patch.selectedSystems !== undefined
          ? { selectedSystems: Array.from(new Set(patch.selectedSystems)) }
          : {}),
        ...(patch.aiSettings !== undefined ? { aiSettings: patch.aiSettings } : {}),
        updatedAt: nowIso(),
      };

      raw
        .prepare(
          `UPDATE tenant_config
           SET company_name = ?, active_preset_id = ?, selected_systems_json = ?, ai_settings_json = ?, updated_at = ?
           WHERE id = 'default'`,
        )
        .run(
          next.companyName,
          next.activePresetId,
          JSON.stringify(next.selectedSystems),
          next.aiSettings ? JSON.stringify(next.aiSettings) : null,
          next.updatedAt,
        );

      return next;
    },

    listRecords(systemCode: SystemCode, filters?: { status?: string; search?: string }): SystemRecord[] {
      const clauses = ['system_code = ?'];
      const params: (string | number)[] = [systemCode];

      if (filters?.status && filters.status !== 'all') {
        clauses.push('status = ?');
        params.push(filters.status);
      }

      if (filters?.search && filters.search.trim()) {
        const pattern = `%${filters.search.trim()}%`;
        clauses.push(
          '(record_no LIKE ? OR title LIKE ? OR owner LIKE ? OR COALESCE(batch_no, \'\') LIKE ? OR payload_json LIKE ?)',
        );
        params.push(pattern, pattern, pattern, pattern, pattern);
      }

      const rows = raw
        .prepare(
          `SELECT * FROM system_records WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, record_no ASC`,
        )
        .all(...params);
      return rows.map(rowToRecord);
    },

    getRecord(id: string): SystemRecord | null {
      const row = raw.prepare('SELECT * FROM system_records WHERE id = ?').get(id);
      return row ? rowToRecord(row) : null;
    },

    createRecord(input: Omit<SystemRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): SystemRecord {
      const id = input.id ?? `rec-${input.systemCode.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}`;
      const ts = nowIso();

      raw
        .prepare(
          `INSERT INTO system_records (
            id, system_code, record_no, title, status, step_index, priority, owner,
            due_date, version, batch_no, quantity, unit, payload_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.systemCode,
          input.recordNo,
          input.title,
          input.status,
          input.stepIndex ?? 0,
          input.priority ?? 'normal',
          input.owner,
          input.dueDate ?? null,
          input.version ?? null,
          input.batchNo ?? null,
          input.quantity ?? null,
          input.unit ?? null,
          JSON.stringify(input.payload ?? {}),
          ts,
          ts,
        );

      return db.getRecord(id)!;
    },

    updateRecord(
      id: string,
      patch: Partial<Omit<SystemRecord, 'id' | 'systemCode' | 'createdAt'>>,
    ): SystemRecord | null {
      const existing = db.getRecord(id);
      if (!existing) return null;

      const updated: SystemRecord = {
        ...existing,
        ...(patch.recordNo !== undefined ? { recordNo: patch.recordNo } : {}),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.stepIndex !== undefined ? { stepIndex: patch.stepIndex } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        ...(patch.owner !== undefined ? { owner: patch.owner } : {}),
        ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
        ...(patch.version !== undefined ? { version: patch.version } : {}),
        ...(patch.batchNo !== undefined ? { batchNo: patch.batchNo } : {}),
        ...(patch.quantity !== undefined ? { quantity: patch.quantity } : {}),
        ...(patch.unit !== undefined ? { unit: patch.unit } : {}),
        ...(patch.payload !== undefined ? { payload: patch.payload } : {}),
        updatedAt: nowIso(),
      };

      raw
        .prepare(
          `UPDATE system_records
           SET record_no = ?, title = ?, status = ?, step_index = ?, priority = ?, owner = ?,
               due_date = ?, version = ?, batch_no = ?, quantity = ?, unit = ?, payload_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          updated.recordNo,
          updated.title,
          updated.status,
          updated.stepIndex,
          updated.priority,
          updated.owner,
          updated.dueDate ?? null,
          updated.version ?? null,
          updated.batchNo ?? null,
          updated.quantity ?? null,
          updated.unit ?? null,
          JSON.stringify(updated.payload ?? {}),
          updated.updatedAt,
          id,
        );

      return db.getRecord(id);
    },

    deleteRecord(id: string): boolean {
      const result = raw.prepare('DELETE FROM system_records WHERE id = ?').run(id);
      return Number(result.changes) > 0;
    },

    getAllRecordsByCodes(codes: SystemCode[]): SystemRecord[] {
      if (codes.length === 0) return [];
      const placeholders = codes.map(() => '?').join(', ');
      const rows = raw
        .prepare(
          `SELECT * FROM system_records WHERE system_code IN (${placeholders}) ORDER BY system_code ASC, updated_at DESC`,
        )
        .all(...codes);
      return rows.map(rowToRecord);
    },

    listEvents(filters?: {
      status?: IntegrationEvent['status'];
      sourceSystem?: SystemCode;
      targetSystem?: SystemCode;
    }): IntegrationEvent[] {
      const clauses: string[] = [];
      const params: string[] = [];

      if (filters?.status) {
        clauses.push('status = ?');
        params.push(filters.status);
      }
      if (filters?.sourceSystem) {
        clauses.push('source_system = ?');
        params.push(filters.sourceSystem);
      }
      if (filters?.targetSystem) {
        clauses.push('target_system = ?');
        params.push(filters.targetSystem);
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = raw
        .prepare(`SELECT * FROM integration_events ${where} ORDER BY updated_at DESC, created_at DESC`)
        .all(...params);
      return rows.map(rowToEvent);
    },

    getEventByEventId(eventId: string): IntegrationEvent | null {
      const row = raw.prepare('SELECT * FROM integration_events WHERE event_id = ?').get(eventId);
      return row ? rowToEvent(row) : null;
    },

    saveEvent(
      event: Omit<IntegrationEvent, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    ): IntegrationEvent {
      const existing = db.getEventByEventId(event.eventId);
      const ts = nowIso();

      if (existing) {
        raw
          .prepare(
            `UPDATE integration_events
             SET event_type = ?, source_system = ?, target_system = ?, mode = ?, status = ?,
                 attempt_count = ?, payload_json = ?, voucher_no = ?, ack_message = ?, updated_at = ?
             WHERE event_id = ?`,
          )
          .run(
            event.eventType,
            event.sourceSystem,
            event.targetSystem,
            event.mode,
            event.status,
            event.attemptCount,
            JSON.stringify(event.payload ?? {}),
            event.voucherNo ?? null,
            event.ackMessage ?? null,
            ts,
            event.eventId,
          );
        return db.getEventByEventId(event.eventId)!;
      }

      const id = event.id ?? `evt-${crypto.randomUUID().slice(0, 8)}`;
      raw
        .prepare(
          `INSERT INTO integration_events (
            id, event_id, event_type, source_system, target_system, mode, status,
            attempt_count, payload_json, voucher_no, ack_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          event.eventId,
          event.eventType,
          event.sourceSystem,
          event.targetSystem,
          event.mode,
          event.status,
          event.attemptCount ?? 1,
          JSON.stringify(event.payload ?? {}),
          event.voucherNo ?? null,
          event.ackMessage ?? null,
          ts,
          ts,
        );

      return db.getEventByEventId(event.eventId)!;
    },

    listLineageEdges(): LineageEdge[] {
      const rows = raw.prepare('SELECT * FROM lineage_edges ORDER BY timestamp ASC, id ASC').all();
      return rows.map(rowToLineageEdge);
    },

    addLineageEdge(edge: Omit<LineageEdge, 'id'> & { id?: string }): LineageEdge {
      const id = edge.id ?? `lin-${crypto.randomUUID().slice(0, 8)}`;
      raw
        .prepare(
          `INSERT OR REPLACE INTO lineage_edges (
            id, from_node, from_label, from_type, from_system,
            to_node, to_label, to_type, to_system, relation, quantity, unit, timestamp
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          edge.fromNode,
          edge.fromLabel,
          edge.fromType,
          edge.fromSystem,
          edge.toNode,
          edge.toLabel,
          edge.toType,
          edge.toSystem,
          edge.relation,
          edge.quantity ?? null,
          edge.unit ?? null,
          edge.timestamp,
        );

      const row = raw.prepare('SELECT * FROM lineage_edges WHERE id = ?').get(id);
      return rowToLineageEdge(row!);
    },

    saveAiConversationMessage(
      msg: Omit<AiMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
    ): AiMessage {
      const id = msg.id ?? `msg-${crypto.randomUUID().slice(0, 8)}`;
      const createdAt = msg.createdAt ?? nowIso();

      raw
        .prepare(
          `INSERT INTO ai_messages (
            id, session_id, role, content, mode, active_systems_json,
            focused_system, reasoning_steps_json, action_cards_json, used_tools_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          msg.sessionId,
          msg.role,
          msg.content,
          msg.mode,
          JSON.stringify(msg.activeSystems ?? []),
          msg.focusedSystem ?? null,
          msg.reasoningSteps ? JSON.stringify(msg.reasoningSteps) : null,
          msg.actionCards ? JSON.stringify(msg.actionCards) : null,
          msg.usedTools ? JSON.stringify(msg.usedTools) : null,
          createdAt,
        );

      const row = raw.prepare('SELECT * FROM ai_messages WHERE id = ?').get(id);
      return rowToAiMessage(row!);
    },

    listAiMessages(sessionId: string): AiMessage[] {
      const rows = raw
        .prepare('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC')
        .all(sessionId);
      return rows.map(rowToAiMessage);
    },

    clearAiMessages(sessionId: string): number {
      const result = raw.prepare('DELETE FROM ai_messages WHERE session_id = ?').run(sessionId);
      return Number(result.changes);
    },
  };

  return db;
}
