import type {
  ActionProposal,
  ActionProposalStatus,
  AiMessage,
  ApiErrorEnvelope,
  AppMode,
  AuditLogEntry,
  AuthMeResponse,
  FeatureFlag,
  GovernanceReport,
  ImportBatch,
  IntegrationEvent,
  KpiMetric,
  LineageEdge,
  LineageNodeType,
  OutboxJob,
  PaginationMeta,
  PresetTemplate,
  ServiceAccountSummary,
  SystemCode,
  SystemDefinition,
  SystemRecord,
  TenantConfig,
  UserProfile,
  UserRole,
} from '@omnifactory/shared';

const API_BASE = '/api/v1';

// In-memory CSRF token ONLY — never stored in localStorage / sessionStorage
let csrfTokenMemory: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  csrfTokenMemory = token;
}

export function getCsrfToken(): string | null {
  return csrfTokenMemory;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  code: string;
  requestId?: string;
  details?: unknown;

  constructor(
    message: string,
    options: { status: number; code: string; requestId?: string; details?: unknown },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId;
    this.details = options.details;
  }
}

export interface SystemWithStats extends SystemDefinition {
  recordCount: number;
  enabled: boolean;
}

export interface WorkspaceResponse {
  config: TenantConfig;
  governance: GovernanceReport;
  presets: PresetTemplate[];
  systemCount?: number;
  appMode?: AppMode;
}

export interface HealthResponse {
  status: string;
  appMode?: AppMode;
  version?: string;
  schemaVersion?: number;
  [key: string]: unknown;
}

export interface PaginatedRecordsResult {
  records: SystemRecord[];
  pagination: PaginationMeta;
}

export interface PaginatedEventsResult {
  events: IntegrationEvent[];
  pagination: PaginationMeta;
}

export interface PaginatedOutboxResult {
  jobs: OutboxJob[];
  pagination: PaginationMeta;
}

export interface PaginatedAuditResult {
  logs: AuditLogEntry[];
  pagination: PaginationMeta;
}

export interface EventEmitInput {
  eventId: string;
  eventType: string;
  sourceSystem: SystemCode;
  targetSystem: SystemCode;
  mode?: IntegrationEvent['mode'];
  payload: Record<string, unknown>;
  simulateLostAck?: boolean;
}

export interface EventEmitResult {
  event: IntegrationEvent;
  deduplicated: boolean;
  message: string;
}

export interface EventReconcileResult {
  event: IntegrationEvent | null;
  action: string;
}

export interface LineageNode {
  id: string;
  label: string;
  type: LineageNodeType;
  system: SystemCode;
  quantity?: number;
  unit?: string;
  timestamp?: string;
}

export interface LineageTraceResult {
  query: string;
  matchedNodes: string[];
  forwardEdges: LineageEdge[];
  backwardEdges: LineageEdge[];
  nodes: LineageNode[];
  edges: LineageEdge[];
  impactSummary: {
    upstreamCount?: number;
    downstreamCount?: number;
    affectedSystems?: SystemCode[];
    affectedWorkOrders?: string[];
    affectedSerials?: string[];
    affectedShipments?: string[];
    summaryText?: string;
    [key: string]: unknown;
  };
}

export interface KpiDrilldownResult {
  metric: KpiMetric;
  records: SystemRecord[];
  explanation?: string;
  isUnupdated?: boolean;
  [key: string]: unknown;
}

export interface AiToolMetadata {
  name: string;
  system: SystemCode | 'GOVERNANCE' | 'ORCHESTRATOR';
  description: string;
  parameters?: Record<string, unknown>;
  enabled: boolean;
  reason?: string;
  fallbackOwner?: SystemCode;
}

export interface AiSettingsState {
  provider: 'builtin' | 'openai_compatible';
  baseUrl?: string;
  model?: string;
  hasApiKey?: boolean;
  configured?: boolean;
  source?: string;
  byokEnabled?: boolean;
}

export interface AiScenarioPreset {
  id: string;
  title: string;
  prompt: string;
  systems?: SystemCode[];
  description?: string;
}

export interface AiCapabilities {
  activeSystems: SystemCode[];
  enabledTools: AiToolMetadata[];
  disabledTools: AiToolMetadata[];
  provider?: AiSettingsState;
  flagshipScenarios?: AiScenarioPreset[];
  llmConfigured?: boolean;
  byokEnabled?: boolean;
  circuitOpen?: boolean;
  dailyQuotaUsed?: number;
  dailyQuotaLimit?: number;
  [key: string]: unknown;
}

export interface AiActionExecuteResult {
  success: boolean;
  result: string;
  proposal?: ActionProposal;
  event?: IntegrationEvent;
  updatedRecord?: SystemRecord;
  createdRecord?: SystemRecord;
}

export interface ServiceAccountCreateResult {
  serviceAccount: ServiceAccountSummary;
  apiKey: string;
}

export interface SystemStatusResponse {
  version: string;
  appMode: AppMode;
  schemaVersion: number;
  dbSizeBytes?: number;
  uptimeSeconds?: number;
  outboxBacklog?: number;
  outboxDeadLetter?: number;
  aiCircuitOpen?: boolean;
  aiDailyUsed?: number;
  aiDailyQuota?: number;
  lastConsistencyCheck?: string | null;
  lastBackupAt?: string | null;
  [key: string]: unknown;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function defaultPagination(length: number): PaginationMeta {
  return {
    total: length,
    limit: Math.max(length, 50),
    offset: 0,
    hasMore: false,
    nextCursor: null,
  };
}

function unwrapArray<T>(data: unknown, keys: string[]): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    for (const key of keys) {
      if (Array.isArray(obj[key])) return obj[key] as T[];
    }
  }
  return [];
}

function unwrapPagination(data: unknown, fallbackLength: number): PaginationMeta {
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (obj.pagination && typeof obj.pagination === 'object') {
      return obj.pagination as PaginationMeta;
    }
    if (typeof obj.total === 'number') {
      return {
        total: obj.total,
        limit: typeof obj.limit === 'number' ? obj.limit : 50,
        offset: typeof obj.offset === 'number' ? obj.offset : 0,
        hasMore: Boolean(obj.hasMore),
        nextCursor: (obj.nextCursor as string | null | undefined) ?? null,
      };
    }
  }
  return defaultPagination(fallbackLength);
}

function buildQuery(params?: Record<string, string | number | boolean | undefined>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      search.set(k, String(v));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

async function request<T>(
  path: string,
  init?: RequestInit & { skipAuthCallback?: boolean },
): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (MUTATING_METHODS.has(method) && csrfTokenMemory) {
    headers['X-CSRF-Token'] = csrfTokenMemory;
  }

  const url = path.startsWith('/api/') ? path : `${API_BASE}${path}`;
  const res = await fetch(url, {
    ...init,
    method,
    headers,
    credentials: 'include',
  });

  const headerRequestId = res.headers.get('x-request-id') ?? undefined;

  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let message = `${res.status} ${res.statusText}`;
    let requestId = headerRequestId;
    let details: unknown;

    try {
      const data = (await res.json()) as Partial<ApiErrorEnvelope> & {
        error?: string | ApiErrorEnvelope['error'];
        message?: string;
        code?: string;
        requestId?: string;
        details?: unknown;
      };
      if (data.error && typeof data.error === 'object') {
        code = data.error.code || data.code || code;
        message = data.error.message || data.message || message;
        requestId = data.error.requestId || data.requestId || requestId;
        details = data.error.details ?? data.details;
      } else {
        code = data.code || code;
        message =
          (typeof data.error === 'string' ? data.error : undefined) || data.message || message;
        requestId = data.requestId || requestId;
        details = data.details;
      }
    } catch {
      try {
        const text = await res.text();
        if (text) message = text.slice(0, 300);
      } catch {
        // retain HTTP status text
      }
    }

    if (
      res.status === 401 &&
      !init?.skipAuthCallback &&
      !path.startsWith('/auth/login') &&
      !path.startsWith('/auth/me')
    ) {
      unauthorizedHandler?.();
    }

    throw new ApiError(message, { status: res.status, code, requestId, details });
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export const api = {
  // Public Health
  getHealth: () => request<HealthResponse>('/api/health', { skipAuthCallback: true }),

  // Auth & Session (Cookie + in-memory CSRF)
  login: async (username: string, password: string): Promise<AuthMeResponse> => {
    const res = await request<AuthMeResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
      skipAuthCallback: true,
    });
    if (res.csrfToken) setCsrfToken(res.csrfToken);
    return res;
  },
  logout: async (): Promise<{ ok?: boolean }> => {
    try {
      return await request<{ ok?: boolean }>('/auth/logout', {
        method: 'POST',
        skipAuthCallback: true,
      });
    } finally {
      setCsrfToken(null);
    }
  },
  getMe: async (): Promise<AuthMeResponse> => {
    const res = await request<AuthMeResponse>('/auth/me', { skipAuthCallback: true });
    if (res.csrfToken) setCsrfToken(res.csrfToken);
    return res;
  },
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok?: boolean; success?: boolean }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // Workspace & Governance
  getWorkspace: () => request<WorkspaceResponse>('/workspace'),
  updateWorkspace: (patch: {
    selectedSystems?: SystemCode[];
    companyName?: string;
    activePresetId?: string | null;
  }) =>
    request<WorkspaceResponse>('/workspace', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  applyPreset: (presetId: string) =>
    request<WorkspaceResponse>('/workspace/preset', {
      method: 'POST',
      body: JSON.stringify({ presetId }),
    }),
  getGovernance: () => request<GovernanceReport>('/workspace/governance'),

  // Systems & Paginated Operational Records
  getSystems: async (): Promise<SystemWithStats[]> => {
    const data = await request<unknown>('/systems');
    return unwrapArray<SystemWithStats>(data, ['systems', 'items']);
  },
  getSystemRecords: async (
    code: SystemCode,
    filters?: {
      status?: string;
      search?: string;
      limit?: number;
      offset?: number;
      cursor?: string;
    },
  ): Promise<PaginatedRecordsResult> => {
    const data = await request<unknown>(`/systems/${code}/records${buildQuery(filters)}`);
    const records = unwrapArray<SystemRecord>(data, ['records', 'items']);
    return { records, pagination: unwrapPagination(data, records.length) };
  },
  createSystemRecord: (
    code: SystemCode,
    body: Partial<Omit<SystemRecord, 'id' | 'systemCode' | 'createdAt' | 'updatedAt'>> & {
      title: string;
    },
  ) =>
    request<SystemRecord>(`/systems/${code}/records`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSystemRecord: (
    code: SystemCode,
    id: string,
    patch: Partial<Omit<SystemRecord, 'id' | 'systemCode' | 'createdAt'>> & {
      rowVersion?: number;
    },
  ) =>
    request<SystemRecord>(`/systems/${code}/records/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  advanceSystemRecord: (code: SystemCode, id: string, rowVersion?: number) =>
    request<SystemRecord>(`/systems/${code}/records/${encodeURIComponent(id)}/advance`, {
      method: 'POST',
      body: rowVersion !== undefined ? JSON.stringify({ rowVersion }) : undefined,
    }),
  deleteSystemRecord: (code: SystemCode, id: string) =>
    request<{ success?: boolean; deleted?: boolean }>(
      `/systems/${code}/records/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),

  // Staging Imports (F-05)
  listImports: async (): Promise<ImportBatch[]> => {
    const data = await request<unknown>('/imports');
    return unwrapArray<ImportBatch>(data, ['batches', 'imports', 'items']);
  },
  stageImport: (body: {
    entityType: string;
    systemCode?: SystemCode;
    fileName?: string;
    format?: 'json' | 'csv';
    rows?: Record<string, unknown>[];
    csv?: string;
  }) =>
    request<ImportBatch>('/imports/stage', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  commitImport: (batchId: string) =>
    request<ImportBatch>(`/imports/${encodeURIComponent(batchId)}/commit`, {
      method: 'POST',
    }),
  rollbackImport: (batchId: string) =>
    request<ImportBatch>(`/imports/${encodeURIComponent(batchId)}/rollback`, {
      method: 'POST',
    }),

  // Integration Event Bus, Outbox & Lineage Traceability
  getIntegrationEvents: async (filters?: {
    status?: IntegrationEvent['status'];
    sourceSystem?: SystemCode;
    targetSystem?: SystemCode;
    limit?: number;
    offset?: number;
  }): Promise<PaginatedEventsResult> => {
    const data = await request<unknown>(`/integration/events${buildQuery(filters)}`);
    const events = unwrapArray<IntegrationEvent>(data, ['events', 'items']);
    return { events, pagination: unwrapPagination(data, events.length) };
  },
  emitEvent: (body: EventEmitInput) =>
    request<EventEmitResult>('/integration/events/emit', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reconcileEvent: (eventId: string) =>
    request<EventReconcileResult>(`/integration/events/${encodeURIComponent(eventId)}/reconcile`, {
      method: 'POST',
    }),
  simulateLostAck: (body?: Partial<EventEmitInput>) =>
    request<EventEmitResult>('/integration/simulate-lost-ack', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),
  getOutbox: async (filters?: {
    status?: OutboxJob['status'];
    limit?: number;
    offset?: number;
  }): Promise<PaginatedOutboxResult> => {
    const data = await request<unknown>(`/integration/outbox${buildQuery(filters)}`);
    const jobs = unwrapArray<OutboxJob>(data, ['jobs', 'outbox', 'items']);
    return { jobs, pagination: unwrapPagination(data, jobs.length) };
  },
  replayOutboxJob: (id: string) =>
    request<{ job?: OutboxJob; success?: boolean; message?: string }>(
      `/integration/outbox/${encodeURIComponent(id)}/replay`,
      { method: 'POST' },
    ),
  syncInbound: (body?: Record<string, unknown>) =>
    request<{ synced?: number; message?: string; [key: string]: unknown }>(
      '/integration/inbound/sync',
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
    ),
  traceLineage: (q: string) =>
    request<LineageTraceResult>(`/integration/trace${buildQuery({ q })}`),

  // Analytics & Blueprint Export
  getKpis: async (): Promise<KpiMetric[]> => {
    const data = await request<unknown>('/analytics/kpis');
    return unwrapArray<KpiMetric>(data, ['kpis', 'items']);
  },
  getKpiDrilldown: (id: string) =>
    request<KpiDrilldownResult>(`/analytics/kpis/${encodeURIComponent(id)}/drilldown`),
  exportBlueprint: (format: 'json' | 'md') =>
    request<string | Record<string, unknown>>(
      `/analytics/blueprint-export${buildQuery({ format })}`,
    ),

  // AI Command Center, Proposals & BYOK Settings
  getAiCapabilities: () => request<AiCapabilities>('/ai/capabilities'),
  getAiSettings: () => request<AiSettingsState>('/ai/settings'),
  updateAiSettings: (settings: {
    provider: 'builtin' | 'openai_compatible';
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }) =>
    request<AiSettingsState>('/ai/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  getAiHistory: async (sessionId = 'global'): Promise<AiMessage[]> => {
    const data = await request<unknown>(`/ai/history${buildQuery({ sessionId })}`);
    return unwrapArray<AiMessage>(data, ['messages', 'items']);
  },
  clearAiHistory: (sessionId = 'global') =>
    request<{ cleared?: number; success?: boolean }>(`/ai/history${buildQuery({ sessionId })}`, {
      method: 'DELETE',
    }),
  aiChat: (body: { message: string; sessionId?: string; focusedSystem?: SystemCode }) =>
    request<AiMessage>('/ai/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  aiSystemCopilot: (body: {
    systemCode: SystemCode;
    prompt: string;
    skillId?: string;
    sessionId?: string;
  }) =>
    request<AiMessage>('/ai/system-copilot', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAiProposals: async (status?: ActionProposalStatus): Promise<ActionProposal[]> => {
    const data = await request<unknown>(`/ai/proposals${buildQuery({ status })}`);
    return unwrapArray<ActionProposal>(data, ['proposals', 'items']);
  },
  getAiProposal: (cardId: string) =>
    request<ActionProposal>(`/ai/proposals/${encodeURIComponent(cardId)}`),
  approveProposal: (cardId: string) =>
    request<ActionProposal>(`/ai/proposals/${encodeURIComponent(cardId)}/approve`, {
      method: 'POST',
    }),
  rejectProposal: (cardId: string, reason?: string) =>
    request<ActionProposal>(`/ai/proposals/${encodeURIComponent(cardId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason ?? '' }),
    }),
  // Server-authoritative execution by cardId ONLY (never submits raw client payload!)
  executeProposal: (cardId: string, idempotencyKey?: string) =>
    request<AiActionExecuteResult>('/ai/actions/execute', {
      method: 'POST',
      body: JSON.stringify({ cardId, idempotencyKey }),
    }),

  // Admin Operations Console (admin role only)
  listUsers: async (): Promise<UserProfile[]> => {
    const data = await request<unknown>('/admin/users');
    return unwrapArray<UserProfile>(data, ['users', 'items']);
  },
  createUser: (body: { username: string; displayName: string; role: UserRole; password: string }) =>
    request<UserProfile>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateUser: (
    id: string,
    patch: Partial<{
      displayName: string;
      role: UserRole;
      status: UserProfile['status'];
      password: string;
    }>,
  ) =>
    request<UserProfile>(`/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  getAuditLogs: async (filters?: {
    actor?: string;
    resourceType?: string;
    resourceId?: string;
    requestId?: string;
    result?: AuditLogEntry['result'];
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  }): Promise<PaginatedAuditResult> => {
    const data = await request<unknown>(`/admin/audit${buildQuery(filters)}`);
    const logs = unwrapArray<AuditLogEntry>(data, ['logs', 'auditLogs', 'items']);
    return { logs, pagination: unwrapPagination(data, logs.length) };
  },
  exportAuditLogs: (
    format: 'csv' | 'json',
    filters?: {
      actor?: string;
      resourceType?: string;
      resourceId?: string;
      requestId?: string;
      result?: AuditLogEntry['result'];
      from?: string;
      to?: string;
    },
  ) => request<string>(`/admin/audit${buildQuery({ ...filters, format, limit: 1000 })}`),
  listFeatureFlags: async (): Promise<FeatureFlag[]> => {
    const data = await request<unknown>('/admin/feature-flags');
    return unwrapArray<FeatureFlag>(data, ['flags', 'featureFlags', 'items']);
  },
  updateFeatureFlag: (key: string, enabled: boolean) =>
    request<FeatureFlag>(`/admin/feature-flags/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
  listServiceAccounts: async (): Promise<ServiceAccountSummary[]> => {
    const data = await request<unknown>('/admin/service-accounts');
    return unwrapArray<ServiceAccountSummary>(data, ['serviceAccounts', 'accounts', 'items']);
  },
  createServiceAccount: (body: {
    name: string;
    role: UserRole;
    scopes: string[];
    expiresAt?: string;
  }) =>
    request<ServiceAccountCreateResult>('/admin/service-accounts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  revokeServiceAccount: (id: string) =>
    request<ServiceAccountSummary>(`/admin/service-accounts/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
    }),
  rotateServiceAccount: (id: string) =>
    request<ServiceAccountCreateResult>(
      `/admin/service-accounts/${encodeURIComponent(id)}/rotate`,
      { method: 'POST' },
    ),
  getSystemStatus: () => request<SystemStatusResponse>('/admin/system-status'),

  // Telemetry
  reportClientError: (payload: Record<string, unknown>) =>
    request<{ ok?: boolean }>('/telemetry/client-error', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuthCallback: true,
    }),
};
