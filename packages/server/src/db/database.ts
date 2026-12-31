import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  SYSTEM_CODES,
  type ActionProposal,
  type ActionProposalStatus,
  type AiActionCard,
  type AiMessage,
  type AiReasoningStep,
  type AppMode,
  type AuditLogEntry,
  type FeatureFlag,
  type ImportBatch,
  type ImportValidationError,
  type IntegrationEvent,
  type LineageEdge,
  type OutboxJob,
  type PaginationMeta,
  type ServiceAccountSummary,
  type SystemCode,
  type SystemRecord,
  type TenantConfig,
  type UserProfile,
  type UserRole,
} from '@omnifactory/shared';
import { AppError } from '../middleware/errorHandler.js';
import { metrics } from '../observability/metrics.js';
import {
  LATEST_SCHEMA_VERSION,
  buildSearchText,
  getSchemaVersion,
  runMigrations,
} from './migrations.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..', '..');

export interface UserRowWithSecret extends UserProfile {
  passwordHash: string;
  failedAttempts: number;
}

export interface SessionRecord {
  id: string;
  tenantId: string;
  userId: string;
  tokenHash: string;
  csrfToken: string;
  expiresAt: string;
  revokedAt?: string | null;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
}

export interface ServiceAccountRow extends ServiceAccountSummary {
  keyHash: string;
}

export interface ApprovalLogEntry {
  id: string;
  tenantId: string;
  proposalId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  decision: 'APPROVED' | 'REJECTED' | 'EXECUTED' | 'EXPIRED';
  reason?: string;
  createdAt: string;
}

export interface AiUsageLogEntry {
  id: string;
  tenantId: string;
  userId?: string;
  provider: string;
  model?: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  degraded: boolean;
  degradeReason?: string;
  createdAt: string;
}

export interface KpiDefinitionRow {
  id: string;
  tenantId: string;
  name: string;
  unit: string;
  target: number;
  lowerIsBetter: boolean;
  requiredSystems: SystemCode[];
  formula: string;
  formulaVersion: string;
  effectiveFrom: string;
  updatedAt: string;
}

export interface TelemetryErrorRow {
  id: string;
  tenantId: string;
  userId?: string;
  route?: string;
  message: string;
  stackTruncated?: string;
  appVersion?: string;
  vitals?: Record<string, unknown>;
  requestId?: string;
  createdAt: string;
}

export interface PaginatedResult<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface AppDatabase {
  raw: DatabaseSync;
  appMode: AppMode;
  dbPath: string;
  close(): void;
  isReady(): { ok: boolean; schemaVersion: number; latestVersion: number; error?: string };
  withTransaction<T>(fn: () => T): T;

  // Tenant Config
  getTenantConfig(tenantId?: string): TenantConfig;
  updateTenantConfig(
    patch: Partial<Omit<TenantConfig, 'id' | 'updatedAt'>>,
    tenantId?: string,
  ): TenantConfig;

  // System Records
  listRecords(
    systemCode: SystemCode,
    filters?: {
      status?: string;
      search?: string;
      includeDeleted?: boolean;
      excludeDemo?: boolean;
      tenantId?: string;
    },
  ): SystemRecord[];
  listRecordsPaginated(
    systemCode: SystemCode,
    opts?: {
      status?: string;
      search?: string;
      limit?: number;
      offset?: number;
      cursor?: string;
      includeDeleted?: boolean;
      excludeDemo?: boolean;
      tenantId?: string;
    },
  ): PaginatedResult<SystemRecord>;
  getSystemRecordCounts(excludeDemo?: boolean, tenantId?: string): Record<SystemCode, number>;
  getRecord(id: string, includeDeleted?: boolean): SystemRecord | null;
  getRecordByNo(systemCode: SystemCode, recordNo: string, tenantId?: string): SystemRecord | null;
  createRecord(
    input: Omit<SystemRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ): SystemRecord;
  updateRecord(
    id: string,
    patch: Partial<Omit<SystemRecord, 'id' | 'systemCode' | 'createdAt'>> & {
      expectedRowVersion?: number;
    },
  ): SystemRecord | null;
  softDeleteRecord(id: string, tenantId?: string): boolean;
  deleteRecord(id: string): boolean;
  hardDeleteRecord(id: string): boolean;
  getAllRecordsByCodes(
    codes: SystemCode[],
    opts?: { excludeDemo?: boolean; tenantId?: string },
  ): SystemRecord[];

  // Integration Events & Outbox
  listEvents(filters?: {
    status?: IntegrationEvent['status'];
    sourceSystem?: SystemCode;
    targetSystem?: SystemCode;
    tenantId?: string;
  }): IntegrationEvent[];
  listEventsPaginated(opts?: {
    status?: IntegrationEvent['status'];
    sourceSystem?: SystemCode;
    targetSystem?: SystemCode;
    limit?: number;
    offset?: number;
    tenantId?: string;
  }): PaginatedResult<IntegrationEvent>;
  getEventByEventId(eventId: string): IntegrationEvent | null;
  saveEvent(
    event: Omit<IntegrationEvent, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ): IntegrationEvent;

  enqueueOutboxJob(input: {
    eventId: string;
    adapterName?: string;
    targetUrl?: string;
    maxAttempts?: number;
    tenantId?: string;
  }): OutboxJob;
  getOutboxJob(id: string): OutboxJob | null;
  getOutboxJobByEventId(eventId: string): OutboxJob | null;
  listOutboxJobs(opts?: {
    status?: OutboxJob['status'];
    limit?: number;
    offset?: number;
    tenantId?: string;
  }): PaginatedResult<OutboxJob>;
  claimDueOutboxJobs(limit?: number): OutboxJob[];
  updateOutboxJob(
    id: string,
    patch: Partial<Omit<OutboxJob, 'id' | 'tenantId' | 'eventId' | 'createdAt'>>,
  ): OutboxJob | null;

  // Lineage
  listLineageEdges(tenantId?: string): LineageEdge[];
  addLineageEdge(edge: Omit<LineageEdge, 'id'> & { id?: string; tenantId?: string }): LineageEdge;

  // AI Messages, Proposals, Approvals, Usage
  saveAiConversationMessage(
    msg: Omit<AiMessage, 'id' | 'createdAt'> & {
      id?: string;
      createdAt?: string;
      userId?: string;
      tenantId?: string;
    },
  ): AiMessage;
  listAiMessages(sessionId: string, userId?: string, tenantId?: string): AiMessage[];
  clearAiMessages(sessionId: string, userId?: string, tenantId?: string): number;

  createActionProposal(
    input: Omit<ActionProposal, 'id' | 'createdAt' | 'updatedAt' | 'status'> & {
      id?: string;
      status?: ActionProposalStatus;
    },
  ): ActionProposal;
  getActionProposal(id: string, tenantId?: string): ActionProposal | null;
  listActionProposals(opts?: {
    status?: ActionProposalStatus;
    sessionId?: string;
    limit?: number;
    offset?: number;
    tenantId?: string;
  }): ActionProposal[];
  updateActionProposal(
    id: string,
    patch: Partial<Omit<ActionProposal, 'id' | 'tenantId' | 'createdAt'>>,
  ): ActionProposal | null;
  addApprovalLog(input: Omit<ApprovalLogEntry, 'id' | 'createdAt'>): ApprovalLogEntry;
  listApprovalLogs(proposalId: string): ApprovalLogEntry[];

  recordAiUsage(input: Omit<AiUsageLogEntry, 'id' | 'createdAt'>): AiUsageLogEntry;
  countAiUsageToday(tenantId?: string): number;
  listAiUsageLogs(limit?: number, tenantId?: string): AiUsageLogEntry[];

  // Users & Sessions & Service Accounts
  createUser(input: {
    id?: string;
    tenantId?: string;
    username: string;
    displayName: string;
    passwordHash: string;
    role: UserRole;
    status?: UserProfile['status'];
  }): UserProfile;
  getUserById(id: string): UserRowWithSecret | null;
  getUserByUsername(username: string, tenantId?: string): UserRowWithSecret | null;
  listUsers(tenantId?: string): UserProfile[];
  updateUser(
    id: string,
    patch: Partial<{
      displayName: string;
      role: UserRole;
      status: UserProfile['status'];
      passwordHash: string;
      failedAttempts: number;
      lockedUntil: string | null;
    }>,
  ): UserProfile | null;

  createSession(input: {
    tenantId?: string;
    userId: string;
    tokenHash: string;
    csrfToken: string;
    expiresAt: string;
    ipAddress?: string;
    userAgent?: string;
  }): SessionRecord;
  getSessionByTokenHash(tokenHash: string): SessionRecord | null;
  revokeSession(sessionId: string): void;
  revokeUserSessions(userId: string): void;

  createServiceAccount(input: {
    tenantId?: string;
    name: string;
    role: UserRole;
    scopes: string[];
    keyPrefix: string;
    keyHash: string;
    expiresAt?: string;
  }): ServiceAccountSummary;
  getServiceAccountByKeyHash(keyHash: string): ServiceAccountRow | null;
  listServiceAccounts(tenantId?: string): ServiceAccountSummary[];
  updateServiceAccount(
    id: string,
    patch: Partial<{
      status: 'active' | 'revoked';
      keyPrefix: string;
      keyHash: string;
      lastUsedAt: string;
      expiresAt: string | null;
    }>,
  ): ServiceAccountSummary | null;

  // Audit Logs (APPEND-ONLY: INSERT + SELECT only!)
  insertAuditLog(input: Omit<AuditLogEntry, 'id' | 'createdAt'>): AuditLogEntry;
  listAuditLogs(opts?: {
    action?: string;
    actorId?: string;
    resourceType?: string;
    result?: AuditLogEntry['result'];
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
    tenantId?: string;
  }): PaginatedResult<AuditLogEntry>;

  // Idempotency Keys
  getIdempotencyKey(
    key: string,
    tenantId?: string,
  ): { payloadHash: string; statusCode: number; responseJson: string; expiresAt: string } | null;
  saveIdempotencyKey(input: {
    tenantId?: string;
    idempotencyKey: string;
    method: string;
    route: string;
    payloadHash: string;
    statusCode: number;
    responseJson: string;
    expiresAt: string;
  }): void;

  // Feature Flags
  listFeatureFlags(): FeatureFlag[];
  getFeatureFlag(key: string): FeatureFlag | null;
  setFeatureFlag(key: string, enabled: boolean, updatedBy?: string, description?: string): FeatureFlag;

  // KPI Definitions
  listKpiDefinitions(tenantId?: string): KpiDefinitionRow[];
  getKpiDefinition(id: string, tenantId?: string): KpiDefinitionRow | null;

  // Import Batches
  createImportBatch(input: {
    tenantId?: string;
    entityType: string;
    systemCode?: SystemCode;
    fileName?: string;
    totalRows: number;
    validRows: number;
    errorRows: number;
    errors: ImportValidationError[];
    createdBy: string;
  }): ImportBatch;
  addImportBatchRow(input: {
    batchId: string;
    rowNumber: number;
    rawJson: string;
    normalizedJson?: string;
    isValid: boolean;
    errors: ImportValidationError[];
  }): void;
  getImportBatch(id: string, tenantId?: string): (ImportBatch & { committedIds: string[] }) | null;
  listImportBatches(tenantId?: string): ImportBatch[];
  listImportBatchRows(batchId: string): Array<{
    id: string;
    rowNumber: number;
    rawJson: string;
    normalizedJson?: string;
    isValid: boolean;
    errors: ImportValidationError[];
  }>;
  updateImportBatch(
    id: string,
    patch: Partial<{
      status: ImportBatch['status'];
      committedIds: string[];
      committedBy: string;
      rolledBackBy: string;
    }>,
  ): ImportBatch | null;

  // Frontend Telemetry
  insertTelemetryError(input: Omit<TelemetryErrorRow, 'id' | 'createdAt'>): TelemetryErrorRow;
  listTelemetryErrors(limit?: number): TelemetryErrorRow[];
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

function measure<T>(operation: string, fn: () => T): T {
  const start = performance.now();
  try {
    return fn();
  } finally {
    metrics.recordDbQuery(operation, performance.now() - start);
  }
}

function rowToTenantConfig(row: Record<string, unknown>): TenantConfig {
  const aiSettingsRaw = parseJson<TenantConfig['aiSettings'] | undefined>(
    row.ai_settings_json,
    undefined,
  );
  return {
    id: String(row.id),
    companyName: String(row.company_name),
    activePresetId:
      row.active_preset_id === null || row.active_preset_id === undefined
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
    tenantId: String(row.tenant_id ?? 'default'),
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
    rowVersion: Number(row.row_version ?? 1),
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    isDemo: Number(row.is_demo ?? 0) === 1,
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

function rowToOutbox(row: Record<string, unknown>): OutboxJob {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id ?? 'default'),
    eventId: String(row.event_id),
    adapterName: String(row.adapter_name),
    ...(row.target_url ? { targetUrl: String(row.target_url) } : {}),
    status: String(row.status) as OutboxJob['status'],
    attemptCount: Number(row.attempt_count ?? 0),
    maxAttempts: Number(row.max_attempts ?? 5),
    ...(row.next_retry_at ? { nextRetryAt: String(row.next_retry_at) } : {}),
    ...(row.last_error ? { lastError: String(row.last_error) } : {}),
    ...(row.remote_voucher_no ? { remoteVoucherNo: String(row.remote_voucher_no) } : {}),
    ...(row.reconciled_at ? { reconciledAt: String(row.reconciled_at) } : {}),
    ...(row.reconciled_by ? { reconciledBy: String(row.reconciled_by) } : {}),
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
  const reasoningSteps = parseJson<AiReasoningStep[] | undefined>(
    row.reasoning_steps_json,
    undefined,
  );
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
    ...(Number(row.degraded ?? 0) === 1 ? { degraded: true } : {}),
    ...(row.degrade_reason ? { degradeReason: String(row.degrade_reason) } : {}),
    createdAt: String(row.created_at),
  };
}

function rowToProposal(row: Record<string, unknown>): ActionProposal {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id ?? 'default'),
    sessionId: String(row.session_id),
    proposerId: String(row.proposer_id),
    proposerName: String(row.proposer_name),
    title: String(row.title),
    description: String(row.description),
    targetSystem: String(row.target_system) as SystemCode,
    actionType: String(row.action_type) as ActionProposal['actionType'],
    riskLevel: String(row.risk_level) as ActionProposal['riskLevel'],
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    payloadHash: String(row.payload_hash),
    status: String(row.status) as ActionProposalStatus,
    ...(row.approved_by ? { approvedBy: String(row.approved_by) } : {}),
    ...(row.approved_at ? { approvedAt: String(row.approved_at) } : {}),
    ...(row.rejected_by ? { rejectedBy: String(row.rejected_by) } : {}),
    ...(row.rejected_at ? { rejectedAt: String(row.rejected_at) } : {}),
    ...(row.rejection_reason ? { rejectionReason: String(row.rejection_reason) } : {}),
    ...(row.executed_by ? { executedBy: String(row.executed_by) } : {}),
    ...(row.executed_at ? { executedAt: String(row.executed_at) } : {}),
    ...(row.execution_result ? { executionResult: String(row.execution_result) } : {}),
    ...(row.event_id ? { eventId: String(row.event_id) } : {}),
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToUser(row: Record<string, unknown>): UserRowWithSecret {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id ?? 'default'),
    username: String(row.username),
    displayName: String(row.display_name),
    passwordHash: String(row.password_hash),
    role: String(row.role) as UserRole,
    status: String(row.status) as UserProfile['status'],
    failedAttempts: Number(row.failed_attempts ?? 0),
    ...(row.locked_until ? { lockedUntil: String(row.locked_until) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toPublicUser(row: UserRowWithSecret): UserProfile {
  const { passwordHash: _ph, failedAttempts: _fa, ...pub } = row;
  return pub;
}

function rowToServiceAccount(row: Record<string, unknown>): ServiceAccountRow {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id ?? 'default'),
    name: String(row.name),
    role: String(row.role) as UserRole,
    scopes: parseJson<string[]>(row.scopes_json, []),
    keyPrefix: String(row.key_prefix),
    keyHash: String(row.key_hash),
    status: String(row.status) as ServiceAccountSummary['status'],
    ...(row.expires_at ? { expiresAt: String(row.expires_at) } : {}),
    ...(row.last_used_at ? { lastUsedAt: String(row.last_used_at) } : {}),
    createdAt: String(row.created_at),
  };
}

function toPublicServiceAccount(row: ServiceAccountRow): ServiceAccountSummary {
  const { keyHash: _kh, ...pub } = row;
  return pub;
}

function rowToAudit(row: Record<string, unknown>): AuditLogEntry {
  const beforeSummary = parseJson<Record<string, unknown> | undefined>(
    row.before_summary_json,
    undefined,
  );
  const afterSummary = parseJson<Record<string, unknown> | undefined>(
    row.after_summary_json,
    undefined,
  );
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id ?? 'default'),
    actorId: String(row.actor_id),
    actorName: String(row.actor_name),
    actorRole: String(row.actor_role),
    actorType: String(row.actor_type) as AuditLogEntry['actorType'],
    action: String(row.action),
    resourceType: String(row.resource_type),
    resourceId: String(row.resource_id),
    ...(row.system_code ? { systemCode: String(row.system_code) as SystemCode } : {}),
    ...(beforeSummary ? { beforeSummary } : {}),
    ...(afterSummary ? { afterSummary } : {}),
    requestId: String(row.request_id),
    ...(row.ip_address ? { ipAddress: String(row.ip_address) } : {}),
    result: String(row.result) as AuditLogEntry['result'],
    createdAt: String(row.created_at),
  };
}

function rowToFeatureFlag(row: Record<string, unknown>): FeatureFlag {
  return {
    key: String(row.key),
    enabled: Number(row.enabled ?? 0) === 1,
    description: String(row.description),
    ...(row.updated_by ? { updatedBy: String(row.updated_by) } : {}),
    updatedAt: String(row.updated_at),
  };
}

function rowToKpiDef(row: Record<string, unknown>): KpiDefinitionRow {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id ?? 'default'),
    name: String(row.name),
    unit: String(row.unit),
    target: Number(row.target),
    lowerIsBetter: Number(row.lower_is_better ?? 0) === 1,
    requiredSystems: parseJson<SystemCode[]>(row.required_systems_json, []),
    formula: String(row.formula),
    formulaVersion: String(row.formula_version),
    effectiveFrom: String(row.effective_from),
    updatedAt: String(row.updated_at),
  };
}

function rowToImportBatch(row: Record<string, unknown>): ImportBatch & { committedIds: string[] } {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id ?? 'default'),
    entityType: String(row.entity_type),
    ...(row.system_code ? { systemCode: String(row.system_code) as SystemCode } : {}),
    ...(row.file_name ? { fileName: String(row.file_name) } : {}),
    status: String(row.status) as ImportBatch['status'],
    totalRows: Number(row.total_rows ?? 0),
    validRows: Number(row.valid_rows ?? 0),
    errorRows: Number(row.error_rows ?? 0),
    errors: parseJson<ImportValidationError[]>(row.errors_json, []),
    committedIds: parseJson<string[]>(row.committed_ids_json, []),
    createdBy: String(row.created_by),
    ...(row.committed_by ? { committedBy: String(row.committed_by) } : {}),
    ...(row.rolled_back_by ? { rolledBackBy: String(row.rolled_back_by) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function createDatabase(
  dbPath?: string,
  options: { appMode?: AppMode; skipMigrations?: boolean } = {},
): AppDatabase {
  const resolvedPath =
    dbPath ?? (process.env.DB_PATH || path.join(SERVER_ROOT, 'data', 'omnifactory.db'));
  const appMode: AppMode =
    options.appMode ??
    (process.env.APP_MODE === 'production' || process.env.NODE_ENV === 'production'
      ? 'production'
      : 'demo');

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const raw = new DatabaseSync(resolvedPath);
  if (!options.skipMigrations) {
    runMigrations(raw, { appMode });
  }

  let txDepth = 0;

  const db: AppDatabase = {
    raw,
    appMode,
    dbPath: resolvedPath,

    close() {
      raw.close();
    },

    isReady() {
      try {
        raw.prepare('SELECT 1 AS ok').get();
        const ver = getSchemaVersion(raw);
        if (ver < LATEST_SCHEMA_VERSION) {
          return {
            ok: false,
            schemaVersion: ver,
            latestVersion: LATEST_SCHEMA_VERSION,
            error: `Schema version ${ver} behind required ${LATEST_SCHEMA_VERSION}`,
          };
        }
        if (ver > LATEST_SCHEMA_VERSION) {
          return {
            ok: false,
            schemaVersion: ver,
            latestVersion: LATEST_SCHEMA_VERSION,
            error: `Schema version ${ver} ahead of supported ${LATEST_SCHEMA_VERSION}`,
          };
        }
        return { ok: true, schemaVersion: ver, latestVersion: LATEST_SCHEMA_VERSION };
      } catch (err) {
        return {
          ok: false,
          schemaVersion: 0,
          latestVersion: LATEST_SCHEMA_VERSION,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },

    withTransaction<T>(fn: () => T): T {
      const savepointName = `sp_${txDepth}`;
      if (txDepth === 0) {
        raw.exec('BEGIN IMMEDIATE');
      } else {
        raw.exec(`SAVEPOINT ${savepointName}`);
      }
      txDepth += 1;
      try {
        const result = fn();
        txDepth -= 1;
        if (txDepth === 0) {
          raw.exec('COMMIT');
        } else {
          raw.exec(`RELEASE SAVEPOINT ${savepointName}`);
        }
        return result;
      } catch (err) {
        txDepth -= 1;
        if (txDepth === 0) {
          raw.exec('ROLLBACK');
        } else {
          raw.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
          raw.exec(`RELEASE SAVEPOINT ${savepointName}`);
        }
        throw err;
      }
    },

    getTenantConfig(tenantId = 'default'): TenantConfig {
      return measure('getTenantConfig', () => {
        const row = raw.prepare('SELECT * FROM tenant_config WHERE id = ?').get(tenantId);
        if (!row) {
          const ts = nowIso();
          const fallback: TenantConfig = {
            id: tenantId,
            companyName:
              appMode === 'production' ? 'OmniFactory 企业工作空间' : 'OmniFactory 智造示范工厂',
            activePresetId: 'FULL_SUITE',
            selectedSystems: [...SYSTEM_CODES],
            updatedAt: ts,
            aiSettings: { provider: 'builtin' },
          };
          raw
            .prepare(
              `INSERT INTO tenant_config (id, tenant_id, company_name, active_preset_id, selected_systems_json, ai_settings_json, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              fallback.id,
              tenantId,
              fallback.companyName,
              fallback.activePresetId,
              JSON.stringify(fallback.selectedSystems),
              JSON.stringify(fallback.aiSettings),
              ts,
            );
          return fallback;
        }
        return rowToTenantConfig(row);
      });
    },

    updateTenantConfig(
      patch: Partial<Omit<TenantConfig, 'id' | 'updatedAt'>>,
      tenantId = 'default',
    ): TenantConfig {
      return measure('updateTenantConfig', () => {
        const current = db.getTenantConfig(tenantId);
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
             WHERE id = ?`,
          )
          .run(
            next.companyName,
            next.activePresetId,
            JSON.stringify(next.selectedSystems),
            next.aiSettings ? JSON.stringify(next.aiSettings) : null,
            next.updatedAt,
            tenantId,
          );

        return next;
      });
    },

    listRecords(systemCode, filters) {
      return measure('listRecords', () => {
        const tenantId = filters?.tenantId ?? 'default';
        const clauses = ['tenant_id = ?', 'system_code = ?'];
        const params: (string | number)[] = [tenantId, systemCode];

        if (!filters?.includeDeleted) {
          clauses.push('deleted_at IS NULL');
        }
        if (filters?.excludeDemo) {
          clauses.push('is_demo = 0');
        }
        if (filters?.status && filters.status !== 'all') {
          clauses.push('status = ?');
          params.push(filters.status);
        }
        if (filters?.search && filters.search.trim()) {
          const pattern = `%${filters.search.trim().toLowerCase()}%`;
          clauses.push('search_text LIKE ?');
          params.push(pattern);
        }

        const rows = raw
          .prepare(
            `SELECT * FROM system_records WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC`,
          )
          .all(...params);
        return rows.map(rowToRecord);
      });
    },

    listRecordsPaginated(systemCode, opts = {}) {
      return measure('listRecordsPaginated', () => {
        const tenantId = opts.tenantId ?? 'default';
        const limit = Math.max(1, Math.min(200, Number(opts.limit ?? 50)));
        const offset = Math.max(0, Number(opts.offset ?? 0));

        const baseClauses = ['tenant_id = ?', 'system_code = ?'];
        const baseParams: (string | number)[] = [tenantId, systemCode];

        if (!opts.includeDeleted) {
          baseClauses.push('deleted_at IS NULL');
        }
        if (opts.excludeDemo) {
          baseClauses.push('is_demo = 0');
        }
        if (opts.status && opts.status !== 'all') {
          baseClauses.push('status = ?');
          baseParams.push(opts.status);
        }
        if (opts.search && opts.search.trim()) {
          const pattern = `%${opts.search.trim().toLowerCase()}%`;
          baseClauses.push('search_text LIKE ?');
          baseParams.push(pattern);
        }

        const totalRow = raw
          .prepare(`SELECT COUNT(*) AS cnt FROM system_records WHERE ${baseClauses.join(' AND ')}`)
          .get(...baseParams);
        const total = Number(totalRow?.cnt ?? 0);

        const pageClauses = [...baseClauses];
        const pageParams = [...baseParams];
        let usedOffset = offset;

        if (opts.cursor) {
          const decoded = Buffer.from(opts.cursor, 'base64url').toString('utf8');
          const [cursorTs, cursorId] = decoded.split('|');
          if (cursorTs && cursorId) {
            pageClauses.push('(updated_at < ? OR (updated_at = ? AND id < ?))');
            pageParams.push(cursorTs, cursorTs, cursorId);
            usedOffset = 0;
          }
        }

        const rows = raw
          .prepare(
            `SELECT * FROM system_records WHERE ${pageClauses.join(' AND ')} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`,
          )
          .all(...pageParams, limit + 1, usedOffset);

        const hasMore = rows.length > limit;
        const pageRows = hasMore ? rows.slice(0, limit) : rows;
        const items = pageRows.map(rowToRecord);
        const last = items.at(-1);
        const nextCursor =
          hasMore && last
            ? Buffer.from(`${last.updatedAt}|${last.id}`, 'utf8').toString('base64url')
            : null;

        return {
          items,
          pagination: {
            total,
            limit,
            offset: usedOffset,
            hasMore,
            nextCursor,
          },
        };
      });
    },

    getSystemRecordCounts(excludeDemo = false, tenantId = 'default'): Record<SystemCode, number> {
      return measure('getSystemRecordCounts', () => {
        const counts = SYSTEM_CODES.reduce(
          (acc, code) => {
            acc[code] = 0;
            return acc;
          },
          {} as Record<SystemCode, number>,
        );

        const clauses = ['tenant_id = ?', 'deleted_at IS NULL'];
        const params: (string | number)[] = [tenantId];
        if (excludeDemo) {
          clauses.push('is_demo = 0');
        }

        const rows = raw
          .prepare(
            `SELECT system_code, COUNT(*) AS cnt FROM system_records WHERE ${clauses.join(' AND ')} GROUP BY system_code`,
          )
          .all(...params);
        for (const row of rows) {
          const code = String(row.system_code) as SystemCode;
          if (code in counts) counts[code] = Number(row.cnt ?? 0);
        }
        return counts;
      });
    },

    getRecord(id: string, includeDeleted = false): SystemRecord | null {
      return measure('getRecord', () => {
        const sql = includeDeleted
          ? 'SELECT * FROM system_records WHERE id = ?'
          : 'SELECT * FROM system_records WHERE id = ? AND deleted_at IS NULL';
        const row = raw.prepare(sql).get(id);
        return row ? rowToRecord(row) : null;
      });
    },

    getRecordByNo(systemCode, recordNo, tenantId = 'default'): SystemRecord | null {
      return measure('getRecordByNo', () => {
        const row = raw
          .prepare(
            'SELECT * FROM system_records WHERE tenant_id = ? AND system_code = ? AND record_no = ? AND deleted_at IS NULL',
          )
          .get(tenantId, systemCode, recordNo);
        return row ? rowToRecord(row) : null;
      });
    },

    createRecord(input): SystemRecord {
      return measure('createRecord', () => {
        const id = input.id ?? `rec-${input.systemCode.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}`;
        const tenantId = input.tenantId ?? 'default';
        const ts = nowIso();
        const searchText = buildSearchText({
          recordNo: input.recordNo,
          title: input.title,
          status: input.status,
          owner: input.owner,
          batchNo: input.batchNo ?? null,
          version: input.version ?? null,
        });

        try {
          raw
            .prepare(
              `INSERT INTO system_records (
                id, tenant_id, system_code, record_no, title, status, step_index, priority, owner,
                due_date, version, batch_no, quantity, unit, row_version, deleted_at, search_text,
                is_demo, payload_json, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, ?, ?, ?)`,
            )
            .run(
              id,
              tenantId,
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
              searchText,
              input.isDemo ? 1 : 0,
              JSON.stringify(input.payload ?? {}),
              ts,
              ts,
            );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('UNIQUE constraint failed')) {
            throw new AppError(
              409,
              'RECORD_NO_CONFLICT',
              `${input.systemCode} 已存在单据号 "${input.recordNo}"。`,
            );
          }
          throw err;
        }

        return db.getRecord(id, true)!;
      });
    },

    updateRecord(id, patch): SystemRecord | null {
      return measure('updateRecord', () => {
        const existing = db.getRecord(id);
        if (!existing) return null;

        const currentVersion = existing.rowVersion ?? 1;
        if (
          patch.expectedRowVersion !== undefined &&
          Number(patch.expectedRowVersion) !== currentVersion
        ) {
          throw new AppError(
            409,
            'VERSION_CONFLICT',
            `单据 ${existing.recordNo} 已被他人修改（期望版本 v${patch.expectedRowVersion}，当前版本 v${currentVersion}），请刷新后重试。`,
            { currentVersion, expectedVersion: patch.expectedRowVersion },
          );
        }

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
          ...(patch.isDemo !== undefined ? { isDemo: patch.isDemo } : {}),
          ...(patch.payload !== undefined ? { payload: patch.payload } : {}),
          updatedAt: nowIso(),
        };

        const searchText = buildSearchText({
          recordNo: updated.recordNo,
          title: updated.title,
          status: updated.status,
          owner: updated.owner,
          batchNo: updated.batchNo ?? null,
          version: updated.version ?? null,
        });

        try {
          const result = raw
            .prepare(
              `UPDATE system_records
               SET record_no = ?, title = ?, status = ?, step_index = ?, priority = ?, owner = ?,
                   due_date = ?, version = ?, batch_no = ?, quantity = ?, unit = ?,
                   row_version = row_version + 1, search_text = ?, payload_json = ?, updated_at = ?
               WHERE id = ? AND deleted_at IS NULL AND row_version = ?`,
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
              searchText,
              JSON.stringify(updated.payload ?? {}),
              updated.updatedAt,
              id,
              currentVersion,
            );
          if (Number(result.changes) === 0) {
            throw new AppError(
              409,
              'VERSION_CONFLICT',
              `单据 ${existing.recordNo} 并发写入冲突，请刷新后重试。`,
            );
          }
        } catch (err) {
          if (err instanceof AppError) throw err;
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('UNIQUE constraint failed')) {
            throw new AppError(
              409,
              'RECORD_NO_CONFLICT',
              `${existing.systemCode} 已存在单据号 "${updated.recordNo}"。`,
            );
          }
          throw err;
        }

        return db.getRecord(id);
      });
    },

    softDeleteRecord(id: string, tenantId = 'default'): boolean {
      return measure('softDeleteRecord', () => {
        const ts = nowIso();
        const result = raw
          .prepare(
            'UPDATE system_records SET deleted_at = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL',
          )
          .run(ts, ts, id, tenantId);
        return Number(result.changes) > 0;
      });
    },

    deleteRecord(id: string): boolean {
      return db.softDeleteRecord(id, 'default');
    },

    hardDeleteRecord(id: string): boolean {
      return measure('hardDeleteRecord', () => {
        const result = raw.prepare('DELETE FROM system_records WHERE id = ?').run(id);
        return Number(result.changes) > 0;
      });
    },

    getAllRecordsByCodes(codes, opts = {}) {
      return measure('getAllRecordsByCodes', () => {
        if (codes.length === 0) return [];
        const tenantId = opts.tenantId ?? 'default';
        const placeholders = codes.map(() => '?').join(', ');
        const clauses = ['tenant_id = ?', 'deleted_at IS NULL', `system_code IN (${placeholders})`];
        const params: (string | number)[] = [tenantId, ...codes];
        if (opts.excludeDemo) clauses.push('is_demo = 0');
        const rows = raw
          .prepare(
            `SELECT * FROM system_records WHERE ${clauses.join(' AND ')} ORDER BY system_code ASC, updated_at DESC`,
          )
          .all(...params);
        return rows.map(rowToRecord);
      });
    },

    listEvents(filters) {
      return measure('listEvents', () => {
        const tenantId = filters?.tenantId ?? 'default';
        const clauses = ['tenant_id = ?'];
        const params: string[] = [tenantId];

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

        const rows = raw
          .prepare(
            `SELECT * FROM integration_events WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, created_at DESC`,
          )
          .all(...params);
        return rows.map(rowToEvent);
      });
    },

    listEventsPaginated(opts = {}) {
      return measure('listEventsPaginated', () => {
        const tenantId = opts.tenantId ?? 'default';
        const limit = Math.max(1, Math.min(200, Number(opts.limit ?? 50)));
        const offset = Math.max(0, Number(opts.offset ?? 0));
        const clauses = ['tenant_id = ?'];
        const params: (string | number)[] = [tenantId];

        if (opts.status) {
          clauses.push('status = ?');
          params.push(opts.status);
        }
        if (opts.sourceSystem) {
          clauses.push('source_system = ?');
          params.push(opts.sourceSystem);
        }
        if (opts.targetSystem) {
          clauses.push('target_system = ?');
          params.push(opts.targetSystem);
        }

        const totalRow = raw
          .prepare(`SELECT COUNT(*) AS cnt FROM integration_events WHERE ${clauses.join(' AND ')}`)
          .get(...params);
        const total = Number(totalRow?.cnt ?? 0);

        const rows = raw
          .prepare(
            `SELECT * FROM integration_events WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?`,
          )
          .all(...params, limit, offset);
        const items = rows.map(rowToEvent);

        return {
          items,
          pagination: {
            total,
            limit,
            offset,
            hasMore: offset + items.length < total,
          },
        };
      });
    },

    getEventByEventId(eventId) {
      return measure('getEventByEventId', () => {
        const row = raw.prepare('SELECT * FROM integration_events WHERE event_id = ?').get(eventId);
        return row ? rowToEvent(row) : null;
      });
    },

    saveEvent(event) {
      return measure('saveEvent', () => {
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
              id, tenant_id, event_id, event_type, source_system, target_system, mode, status,
              attempt_count, payload_json, voucher_no, ack_message, created_at, updated_at
            ) VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      });
    },

    enqueueOutboxJob(input) {
      return measure('enqueueOutboxJob', () => {
        const existing = db.getOutboxJobByEventId(input.eventId);
        if (existing) return existing;

        const id = `obx-${crypto.randomUUID().slice(0, 8)}`;
        const tenantId = input.tenantId ?? 'default';
        const ts = nowIso();
        raw
          .prepare(
            `INSERT INTO outbox_jobs (
              id, tenant_id, event_id, adapter_name, target_url, status,
              attempt_count, max_attempts, next_retry_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?, ?, ?, ?)`,
          )
          .run(
            id,
            tenantId,
            input.eventId,
            input.adapterName ?? 'http_erp',
            input.targetUrl ?? null,
            input.maxAttempts ?? 5,
            ts,
            ts,
            ts,
          );
        metrics.incOutboxJob('PENDING', input.adapterName ?? 'http_erp');
        return db.getOutboxJob(id)!;
      });
    },

    getOutboxJob(id) {
      return measure('getOutboxJob', () => {
        const row = raw.prepare('SELECT * FROM outbox_jobs WHERE id = ?').get(id);
        return row ? rowToOutbox(row) : null;
      });
    },

    getOutboxJobByEventId(eventId) {
      return measure('getOutboxJobByEventId', () => {
        const row = raw.prepare('SELECT * FROM outbox_jobs WHERE event_id = ?').get(eventId);
        return row ? rowToOutbox(row) : null;
      });
    },

    listOutboxJobs(opts = {}) {
      return measure('listOutboxJobs', () => {
        const tenantId = opts.tenantId ?? 'default';
        const limit = Math.max(1, Math.min(200, Number(opts.limit ?? 50)));
        const offset = Math.max(0, Number(opts.offset ?? 0));
        const clauses = ['tenant_id = ?'];
        const params: (string | number)[] = [tenantId];

        if (opts.status) {
          clauses.push('status = ?');
          params.push(opts.status);
        }

        const totalRow = raw
          .prepare(`SELECT COUNT(*) AS cnt FROM outbox_jobs WHERE ${clauses.join(' AND ')}`)
          .get(...params);
        const total = Number(totalRow?.cnt ?? 0);

        const rows = raw
          .prepare(
            `SELECT * FROM outbox_jobs WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?`,
          )
          .all(...params, limit, offset);
        const items = rows.map(rowToOutbox);
        return {
          items,
          pagination: { total, limit, offset, hasMore: offset + items.length < total },
        };
      });
    },

    claimDueOutboxJobs(limit = 10) {
      return db.withTransaction(() => {
        const now = nowIso();
        const rows = raw
          .prepare(
            `SELECT * FROM outbox_jobs
             WHERE status IN ('PENDING', 'RETRY_SCHEDULED')
               AND (next_retry_at IS NULL OR next_retry_at <= ?)
             ORDER BY created_at ASC
             LIMIT ?`,
          )
          .all(now, limit);
        const claimed: OutboxJob[] = [];
        const update = raw.prepare(
          "UPDATE outbox_jobs SET status = 'PROCESSING', updated_at = ? WHERE id = ?",
        );
        for (const r of rows) {
          const id = String(r.id);
          update.run(now, id);
          const refreshed = db.getOutboxJob(id);
          if (refreshed) claimed.push(refreshed);
        }
        return claimed;
      });
    },

    updateOutboxJob(id, patch) {
      return measure('updateOutboxJob', () => {
        const existing = db.getOutboxJob(id);
        if (!existing) return null;
        const ts = nowIso();
        raw
          .prepare(
            `UPDATE outbox_jobs
             SET adapter_name = ?, target_url = ?, status = ?, attempt_count = ?, max_attempts = ?,
                 next_retry_at = ?, last_error = ?, remote_voucher_no = ?, reconciled_at = ?,
                 reconciled_by = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            patch.adapterName ?? existing.adapterName,
            patch.targetUrl ?? existing.targetUrl ?? null,
            patch.status ?? existing.status,
            patch.attemptCount ?? existing.attemptCount,
            patch.maxAttempts ?? existing.maxAttempts,
            patch.nextRetryAt ?? existing.nextRetryAt ?? null,
            patch.lastError ?? existing.lastError ?? null,
            patch.remoteVoucherNo ?? existing.remoteVoucherNo ?? null,
            patch.reconciledAt ?? existing.reconciledAt ?? null,
            patch.reconciledBy ?? existing.reconciledBy ?? null,
            ts,
            id,
          );
        if (patch.status && patch.status !== existing.status) {
          metrics.incOutboxJob(patch.status, patch.adapterName ?? existing.adapterName);
        }
        return db.getOutboxJob(id);
      });
    },

    listLineageEdges(tenantId = 'default') {
      return measure('listLineageEdges', () => {
        const rows = raw
          .prepare('SELECT * FROM lineage_edges WHERE tenant_id = ? ORDER BY timestamp ASC, id ASC')
          .all(tenantId);
        return rows.map(rowToLineageEdge);
      });
    },

    addLineageEdge(edge) {
      return measure('addLineageEdge', () => {
        const tenantId = edge.tenantId ?? 'default';
        const existing = raw
          .prepare(
            'SELECT * FROM lineage_edges WHERE tenant_id = ? AND from_node = ? AND to_node = ? AND relation = ?',
          )
          .get(tenantId, edge.fromNode, edge.toNode, edge.relation);
        if (existing) {
          return rowToLineageEdge(existing);
        }

        const id = edge.id ?? `lin-${crypto.randomUUID().slice(0, 8)}`;
        raw
          .prepare(
            `INSERT INTO lineage_edges (
              id, tenant_id, from_node, from_label, from_type, from_system,
              to_node, to_label, to_type, to_system, relation, quantity, unit, timestamp
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            tenantId,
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
      });
    },

    saveAiConversationMessage(msg) {
      return measure('saveAiConversationMessage', () => {
        const id = msg.id ?? `msg-${crypto.randomUUID().slice(0, 8)}`;
        const createdAt = msg.createdAt ?? nowIso();
        const tenantId = msg.tenantId ?? 'default';
        const userId = msg.userId ?? 'legacy';
        raw
          .prepare(
            `INSERT INTO ai_messages (
              id, tenant_id, user_id, session_id, role, content, mode, active_systems_json,
              focused_system, reasoning_steps_json, action_cards_json, used_tools_json,
              degraded, degrade_reason, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            tenantId,
            userId,
            msg.sessionId,
            msg.role,
            msg.content,
            msg.mode,
            JSON.stringify(msg.activeSystems ?? []),
            msg.focusedSystem ?? null,
            msg.reasoningSteps ? JSON.stringify(msg.reasoningSteps) : null,
            msg.actionCards ? JSON.stringify(msg.actionCards) : null,
            msg.usedTools ? JSON.stringify(msg.usedTools) : null,
            msg.degraded ? 1 : 0,
            msg.degradeReason ?? null,
            createdAt,
          );
        const row = raw.prepare('SELECT * FROM ai_messages WHERE id = ?').get(id);
        return rowToAiMessage(row!);
      });
    },

    listAiMessages(sessionId, userId, tenantId = 'default') {
      return measure('listAiMessages', () => {
        const rows = userId
          ? raw
              .prepare(
                'SELECT * FROM ai_messages WHERE tenant_id = ? AND session_id = ? AND user_id = ? ORDER BY created_at ASC, rowid ASC',
              )
              .all(tenantId, sessionId, userId)
          : raw
              .prepare(
                'SELECT * FROM ai_messages WHERE tenant_id = ? AND session_id = ? ORDER BY created_at ASC, rowid ASC',
              )
              .all(tenantId, sessionId);
        return rows.map(rowToAiMessage);
      });
    },

    clearAiMessages(sessionId, userId, tenantId = 'default') {
      return measure('clearAiMessages', () => {
        const result = userId
          ? raw
              .prepare(
                'DELETE FROM ai_messages WHERE tenant_id = ? AND session_id = ? AND user_id = ?',
              )
              .run(tenantId, sessionId, userId)
          : raw
              .prepare('DELETE FROM ai_messages WHERE tenant_id = ? AND session_id = ?')
              .run(tenantId, sessionId);
        return Number(result.changes);
      });
    },

    createActionProposal(input) {
      return measure('createActionProposal', () => {
        const id = input.id ?? `prop-${crypto.randomUUID().slice(0, 12)}`;
        const ts = nowIso();
        raw
          .prepare(
            `INSERT INTO ai_action_proposals (
              id, tenant_id, session_id, proposer_id, proposer_name, title, description,
              target_system, action_type, risk_level, payload_json, payload_hash, status,
              expires_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            input.tenantId ?? 'default',
            input.sessionId,
            input.proposerId,
            input.proposerName,
            input.title,
            input.description,
            input.targetSystem,
            input.actionType,
            input.riskLevel,
            JSON.stringify(input.payload ?? {}),
            input.payloadHash,
            input.status ?? 'PENDING_APPROVAL',
            input.expiresAt,
            ts,
            ts,
          );
        return db.getActionProposal(id, input.tenantId ?? 'default')!;
      });
    },

    getActionProposal(id, tenantId = 'default') {
      return measure('getActionProposal', () => {
        const row = raw
          .prepare('SELECT * FROM ai_action_proposals WHERE id = ? AND tenant_id = ?')
          .get(id, tenantId);
        return row ? rowToProposal(row) : null;
      });
    },

    listActionProposals(opts = {}) {
      return measure('listActionProposals', () => {
        const tenantId = opts.tenantId ?? 'default';
        const limit = Math.max(1, Math.min(200, Number(opts.limit ?? 50)));
        const offset = Math.max(0, Number(opts.offset ?? 0));
        const clauses = ['tenant_id = ?'];
        const params: (string | number)[] = [tenantId];
        if (opts.status) {
          clauses.push('status = ?');
          params.push(opts.status);
        }
        if (opts.sessionId) {
          clauses.push('session_id = ?');
          params.push(opts.sessionId);
        }
        const rows = raw
          .prepare(
            `SELECT * FROM ai_action_proposals WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
          )
          .all(...params, limit, offset);
        return rows.map(rowToProposal);
      });
    },

    updateActionProposal(id, patch) {
      return measure('updateActionProposal', () => {
        const row = raw.prepare('SELECT * FROM ai_action_proposals WHERE id = ?').get(id);
        if (!row) return null;
        const existing = rowToProposal(row);
        const ts = nowIso();
        raw
          .prepare(
            `UPDATE ai_action_proposals
             SET status = ?, approved_by = ?, approved_at = ?, rejected_by = ?, rejected_at = ?,
                 rejection_reason = ?, executed_by = ?, executed_at = ?, execution_result = ?,
                 event_id = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            patch.status ?? existing.status,
            patch.approvedBy ?? existing.approvedBy ?? null,
            patch.approvedAt ?? existing.approvedAt ?? null,
            patch.rejectedBy ?? existing.rejectedBy ?? null,
            patch.rejectedAt ?? existing.rejectedAt ?? null,
            patch.rejectionReason ?? existing.rejectionReason ?? null,
            patch.executedBy ?? existing.executedBy ?? null,
            patch.executedAt ?? existing.executedAt ?? null,
            patch.executionResult ?? existing.executionResult ?? null,
            patch.eventId ?? existing.eventId ?? null,
            ts,
            id,
          );
        const updated = raw.prepare('SELECT * FROM ai_action_proposals WHERE id = ?').get(id);
        return updated ? rowToProposal(updated) : null;
      });
    },

    addApprovalLog(input) {
      const id = `apr-${crypto.randomUUID().slice(0, 10)}`;
      const createdAt = nowIso();
      raw
        .prepare(
          `INSERT INTO ai_approval_logs (
            id, tenant_id, proposal_id, actor_id, actor_name, actor_role, decision, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId,
          input.proposalId,
          input.actorId,
          input.actorName,
          input.actorRole,
          input.decision,
          input.reason ?? null,
          createdAt,
        );
      return { id, ...input, createdAt };
    },

    listApprovalLogs(proposalId) {
      const rows = raw
        .prepare('SELECT * FROM ai_approval_logs WHERE proposal_id = ? ORDER BY created_at ASC')
        .all(proposalId);
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        proposalId: String(r.proposal_id),
        actorId: String(r.actor_id),
        actorName: String(r.actor_name),
        actorRole: String(r.actor_role),
        decision: String(r.decision) as ApprovalLogEntry['decision'],
        ...(r.reason ? { reason: String(r.reason) } : {}),
        createdAt: String(r.created_at),
      }));
    },

    recordAiUsage(input) {
      const id = `aiu-${crypto.randomUUID().slice(0, 10)}`;
      const createdAt = nowIso();
      raw
        .prepare(
          `INSERT INTO ai_usage_logs (
            id, tenant_id, user_id, provider, model, prompt_tokens, completion_tokens,
            latency_ms, degraded, degrade_reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId,
          input.userId ?? null,
          input.provider,
          input.model ?? null,
          input.promptTokens,
          input.completionTokens,
          input.latencyMs,
          input.degraded ? 1 : 0,
          input.degradeReason ?? null,
          createdAt,
        );
      return { id, ...input, createdAt };
    },

    countAiUsageToday(tenantId = 'default') {
      const dayStart = `${nowIso().slice(0, 10)}T00:00:00.000Z`;
      const row = raw
        .prepare(
          'SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE tenant_id = ? AND created_at >= ? AND provider != ?',
        )
        .get(tenantId, dayStart, 'builtin');
      return Number(row?.cnt ?? 0);
    },

    listAiUsageLogs(limit = 50, tenantId = 'default') {
      const rows = raw
        .prepare(
          'SELECT * FROM ai_usage_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
        )
        .all(tenantId, limit);
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        ...(r.user_id ? { userId: String(r.user_id) } : {}),
        provider: String(r.provider),
        ...(r.model ? { model: String(r.model) } : {}),
        promptTokens: Number(r.prompt_tokens ?? 0),
        completionTokens: Number(r.completion_tokens ?? 0),
        latencyMs: Number(r.latency_ms ?? 0),
        degraded: Number(r.degraded ?? 0) === 1,
        ...(r.degrade_reason ? { degradeReason: String(r.degrade_reason) } : {}),
        createdAt: String(r.created_at),
      }));
    },

    createUser(input) {
      const id = input.id ?? `usr-${crypto.randomUUID().slice(0, 8)}`;
      const tenantId = input.tenantId ?? 'default';
      const ts = nowIso();
      try {
        raw
          .prepare(
            `INSERT INTO users (
              id, tenant_id, username, display_name, password_hash, role, status,
              failed_attempts, locked_until, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
          )
          .run(
            id,
            tenantId,
            input.username,
            input.displayName,
            input.passwordHash,
            input.role,
            input.status ?? 'active',
            ts,
            ts,
          );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('UNIQUE constraint failed')) {
          throw new AppError(409, 'USERNAME_EXISTS', `用户名 "${input.username}" 已存在。`);
        }
        throw err;
      }
      return toPublicUser(db.getUserById(id)!);
    },

    getUserById(id) {
      const row = raw.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return row ? rowToUser(row) : null;
    },

    getUserByUsername(username, tenantId = 'default') {
      const row = raw
        .prepare('SELECT * FROM users WHERE tenant_id = ? AND username = ?')
        .get(tenantId, username);
      return row ? rowToUser(row) : null;
    },

    listUsers(tenantId = 'default') {
      const rows = raw
        .prepare('SELECT * FROM users WHERE tenant_id = ? ORDER BY created_at ASC')
        .all(tenantId);
      return rows.map((r) => toPublicUser(rowToUser(r)));
    },

    updateUser(id, patch) {
      const existing = db.getUserById(id);
      if (!existing) return null;
      const ts = nowIso();
      raw
        .prepare(
          `UPDATE users
           SET display_name = ?, role = ?, status = ?, password_hash = ?,
               failed_attempts = ?, locked_until = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.displayName ?? existing.displayName,
          patch.role ?? existing.role,
          patch.status ?? existing.status,
          patch.passwordHash ?? existing.passwordHash,
          patch.failedAttempts ?? existing.failedAttempts,
          patch.lockedUntil === undefined ? (existing.lockedUntil ?? null) : patch.lockedUntil,
          ts,
          id,
        );
      return toPublicUser(db.getUserById(id)!);
    },

    createSession(input) {
      const id = `ses-${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = nowIso();
      raw
        .prepare(
          `INSERT INTO sessions (
            id, tenant_id, user_id, token_hash, csrf_token, expires_at, revoked_at,
            ip_address, user_agent, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId ?? 'default',
          input.userId,
          input.tokenHash,
          input.csrfToken,
          input.expiresAt,
          input.ipAddress ?? null,
          input.userAgent ?? null,
          createdAt,
        );
      return {
        id,
        tenantId: input.tenantId ?? 'default',
        userId: input.userId,
        tokenHash: input.tokenHash,
        csrfToken: input.csrfToken,
        expiresAt: input.expiresAt,
        revokedAt: null,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        createdAt,
      };
    },

    getSessionByTokenHash(tokenHash) {
      const row = raw.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
      if (!row) return null;
      return {
        id: String(row.id),
        tenantId: String(row.tenant_id),
        userId: String(row.user_id),
        tokenHash: String(row.token_hash),
        csrfToken: String(row.csrf_token),
        expiresAt: String(row.expires_at),
        revokedAt: row.revoked_at ? String(row.revoked_at) : null,
        ...(row.ip_address ? { ipAddress: String(row.ip_address) } : {}),
        ...(row.user_agent ? { userAgent: String(row.user_agent) } : {}),
        createdAt: String(row.created_at),
      };
    },

    revokeSession(sessionId) {
      raw
        .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
        .run(nowIso(), sessionId);
    },

    revokeUserSessions(userId) {
      raw
        .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .run(nowIso(), userId);
    },

    createServiceAccount(input) {
      const id = `sa-${crypto.randomUUID().slice(0, 8)}`;
      const createdAt = nowIso();
      raw
        .prepare(
          `INSERT INTO service_accounts (
            id, tenant_id, name, role, scopes_json, key_prefix, key_hash, status, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
        )
        .run(
          id,
          input.tenantId ?? 'default',
          input.name,
          input.role,
          JSON.stringify(input.scopes),
          input.keyPrefix,
          input.keyHash,
          input.expiresAt ?? null,
          createdAt,
        );
      const row = raw.prepare('SELECT * FROM service_accounts WHERE id = ?').get(id);
      return toPublicServiceAccount(rowToServiceAccount(row!));
    },

    getServiceAccountByKeyHash(keyHash) {
      const row = raw.prepare('SELECT * FROM service_accounts WHERE key_hash = ?').get(keyHash);
      return row ? rowToServiceAccount(row) : null;
    },

    listServiceAccounts(tenantId = 'default') {
      const rows = raw
        .prepare('SELECT * FROM service_accounts WHERE tenant_id = ? ORDER BY created_at DESC')
        .all(tenantId);
      return rows.map((r) => toPublicServiceAccount(rowToServiceAccount(r)));
    },

    updateServiceAccount(id, patch) {
      const row = raw.prepare('SELECT * FROM service_accounts WHERE id = ?').get(id);
      if (!row) return null;
      const existing = rowToServiceAccount(row);
      raw
        .prepare(
          `UPDATE service_accounts
           SET status = ?, key_prefix = ?, key_hash = ?, last_used_at = ?, expires_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.status ?? existing.status,
          patch.keyPrefix ?? existing.keyPrefix,
          patch.keyHash ?? existing.keyHash,
          patch.lastUsedAt ?? existing.lastUsedAt ?? null,
          patch.expiresAt === undefined ? (existing.expiresAt ?? null) : patch.expiresAt,
          id,
        );
      const updated = raw.prepare('SELECT * FROM service_accounts WHERE id = ?').get(id);
      return updated ? toPublicServiceAccount(rowToServiceAccount(updated)) : null;
    },

    // Append-only audit logs: intentionally NO update/delete methods.
    insertAuditLog(input) {
      const id = `aud-${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = nowIso();
      raw
        .prepare(
          `INSERT INTO audit_logs (
            id, tenant_id, actor_id, actor_name, actor_role, actor_type, action,
            resource_type, resource_id, system_code, before_summary_json,
            after_summary_json, request_id, ip_address, result, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId,
          input.actorId,
          input.actorName,
          input.actorRole,
          input.actorType,
          input.action,
          input.resourceType,
          input.resourceId,
          input.systemCode ?? null,
          input.beforeSummary ? JSON.stringify(input.beforeSummary) : null,
          input.afterSummary ? JSON.stringify(input.afterSummary) : null,
          input.requestId,
          input.ipAddress ?? null,
          input.result,
          createdAt,
        );
      return { id, ...input, createdAt };
    },

    listAuditLogs(opts = {}) {
      const tenantId = opts.tenantId ?? 'default';
      const limit = Math.max(1, Math.min(500, Number(opts.limit ?? 50)));
      const offset = Math.max(0, Number(opts.offset ?? 0));
      const clauses = ['tenant_id = ?'];
      const params: (string | number)[] = [tenantId];

      if (opts.action) {
        clauses.push('action = ?');
        params.push(opts.action);
      }
      if (opts.actorId) {
        clauses.push('actor_id = ?');
        params.push(opts.actorId);
      }
      if (opts.resourceType) {
        clauses.push('resource_type = ?');
        params.push(opts.resourceType);
      }
      if (opts.result) {
        clauses.push('result = ?');
        params.push(opts.result);
      }
      if (opts.from) {
        clauses.push('created_at >= ?');
        params.push(opts.from);
      }
      if (opts.to) {
        clauses.push('created_at <= ?');
        params.push(opts.to);
      }

      const totalRow = raw
        .prepare(`SELECT COUNT(*) AS cnt FROM audit_logs WHERE ${clauses.join(' AND ')}`)
        .get(...params);
      const total = Number(totalRow?.cnt ?? 0);

      const rows = raw
        .prepare(
          `SELECT * FROM audit_logs WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset);
      const items = rows.map(rowToAudit);
      return {
        items,
        pagination: { total, limit, offset, hasMore: offset + items.length < total },
      };
    },

    getIdempotencyKey(key, tenantId = 'default') {
      const row = raw
        .prepare(
          'SELECT payload_hash, status_code, response_json, expires_at FROM idempotency_keys WHERE tenant_id = ? AND idempotency_key = ?',
        )
        .get(tenantId, key);
      if (!row) return null;
      return {
        payloadHash: String(row.payload_hash),
        statusCode: Number(row.status_code),
        responseJson: String(row.response_json),
        expiresAt: String(row.expires_at),
      };
    },

    saveIdempotencyKey(input) {
      const id = `idp-${crypto.randomUUID().slice(0, 10)}`;
      raw
        .prepare(
          `INSERT OR REPLACE INTO idempotency_keys (
            id, tenant_id, idempotency_key, method, route, payload_hash,
            status_code, response_json, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId ?? 'default',
          input.idempotencyKey,
          input.method,
          input.route,
          input.payloadHash,
          input.statusCode,
          input.responseJson,
          input.expiresAt,
          nowIso(),
        );
    },

    listFeatureFlags() {
      const rows = raw.prepare('SELECT * FROM feature_flags ORDER BY key ASC').all();
      return rows.map(rowToFeatureFlag);
    },

    getFeatureFlag(key) {
      const row = raw.prepare('SELECT * FROM feature_flags WHERE key = ?').get(key);
      return row ? rowToFeatureFlag(row) : null;
    },

    setFeatureFlag(key, enabled, updatedBy, description) {
      const existing = db.getFeatureFlag(key);
      const ts = nowIso();
      if (existing) {
        raw
          .prepare(
            'UPDATE feature_flags SET enabled = ?, updated_by = ?, updated_at = ? WHERE key = ?',
          )
          .run(enabled ? 1 : 0, updatedBy ?? null, ts, key);
      } else {
        raw
          .prepare(
            'INSERT INTO feature_flags (key, enabled, description, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)',
          )
          .run(key, enabled ? 1 : 0, description ?? key, updatedBy ?? null, ts);
      }
      return db.getFeatureFlag(key)!;
    },

    listKpiDefinitions(tenantId = 'default') {
      const rows = raw
        .prepare('SELECT * FROM kpi_definitions WHERE tenant_id = ? ORDER BY id ASC')
        .all(tenantId);
      return rows.map(rowToKpiDef);
    },

    getKpiDefinition(id, tenantId = 'default') {
      const row = raw
        .prepare('SELECT * FROM kpi_definitions WHERE tenant_id = ? AND id = ?')
        .get(tenantId, id);
      return row ? rowToKpiDef(row) : null;
    },

    createImportBatch(input) {
      const id = `imp-${crypto.randomUUID().slice(0, 10)}`;
      const ts = nowIso();
      raw
        .prepare(
          `INSERT INTO import_batches (
            id, tenant_id, entity_type, system_code, file_name, status, total_rows,
            valid_rows, error_rows, errors_json, committed_ids_json, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'STAGED', ?, ?, ?, ?, '[]', ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId ?? 'default',
          input.entityType,
          input.systemCode ?? null,
          input.fileName ?? null,
          input.totalRows,
          input.validRows,
          input.errorRows,
          JSON.stringify(input.errors),
          input.createdBy,
          ts,
          ts,
        );
      const created = db.getImportBatch(id, input.tenantId ?? 'default')!;
      const { committedIds: _c, ...pub } = created;
      return pub;
    },

    addImportBatchRow(input) {
      const id = `imr-${crypto.randomUUID().slice(0, 10)}`;
      raw
        .prepare(
          `INSERT INTO import_batch_rows (
            id, batch_id, row_number, raw_json, normalized_json, is_valid, errors_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.batchId,
          input.rowNumber,
          input.rawJson,
          input.normalizedJson ?? null,
          input.isValid ? 1 : 0,
          JSON.stringify(input.errors),
        );
    },

    getImportBatch(id, tenantId = 'default') {
      const row = raw
        .prepare('SELECT * FROM import_batches WHERE id = ? AND tenant_id = ?')
        .get(id, tenantId);
      return row ? rowToImportBatch(row) : null;
    },

    listImportBatches(tenantId = 'default') {
      const rows = raw
        .prepare('SELECT * FROM import_batches WHERE tenant_id = ? ORDER BY created_at DESC')
        .all(tenantId);
      return rows.map((r) => {
        const { committedIds: _c, ...pub } = rowToImportBatch(r);
        return pub;
      });
    },

    listImportBatchRows(batchId) {
      const rows = raw
        .prepare('SELECT * FROM import_batch_rows WHERE batch_id = ? ORDER BY row_number ASC')
        .all(batchId);
      return rows.map((r) => ({
        id: String(r.id),
        rowNumber: Number(r.row_number),
        rawJson: String(r.raw_json),
        ...(r.normalized_json ? { normalizedJson: String(r.normalized_json) } : {}),
        isValid: Number(r.is_valid ?? 0) === 1,
        errors: parseJson<ImportValidationError[]>(r.errors_json, []),
      }));
    },

    updateImportBatch(id, patch) {
      const row = raw.prepare('SELECT * FROM import_batches WHERE id = ?').get(id);
      if (!row) return null;
      const existing = rowToImportBatch(row);
      const ts = nowIso();
      raw
        .prepare(
          `UPDATE import_batches
           SET status = ?, committed_ids_json = ?, committed_by = ?, rolled_back_by = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.status ?? existing.status,
          JSON.stringify(patch.committedIds ?? existing.committedIds),
          patch.committedBy ?? existing.committedBy ?? null,
          patch.rolledBackBy ?? existing.rolledBackBy ?? null,
          ts,
          id,
        );
      const updated = db.getImportBatch(id, existing.tenantId);
      if (!updated) return null;
      const { committedIds: _c, ...pub } = updated;
      return pub;
    },

    insertTelemetryError(input) {
      const id = `tel-${crypto.randomUUID().slice(0, 10)}`;
      const createdAt = nowIso();
      raw
        .prepare(
          `INSERT INTO frontend_telemetry_errors (
            id, tenant_id, user_id, route, message, stack_truncated, app_version,
            vitals_json, request_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId,
          input.userId ?? null,
          input.route ?? null,
          input.message,
          input.stackTruncated ?? null,
          input.appVersion ?? null,
          input.vitals ? JSON.stringify(input.vitals) : null,
          input.requestId ?? null,
          createdAt,
        );
      return { id, ...input, createdAt };
    },

    listTelemetryErrors(limit = 50) {
      const rows = raw
        .prepare('SELECT * FROM frontend_telemetry_errors ORDER BY created_at DESC LIMIT ?')
        .all(limit);
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        ...(r.user_id ? { userId: String(r.user_id) } : {}),
        ...(r.route ? { route: String(r.route) } : {}),
        message: String(r.message),
        ...(r.stack_truncated ? { stackTruncated: String(r.stack_truncated) } : {}),
        ...(r.app_version ? { appVersion: String(r.app_version) } : {}),
        ...(r.vitals_json
          ? { vitals: parseJson<Record<string, unknown>>(r.vitals_json, {}) }
          : {}),
        ...(r.request_id ? { requestId: String(r.request_id) } : {}),
        createdAt: String(r.created_at),
      }));
    },
  };

  return db;
}
