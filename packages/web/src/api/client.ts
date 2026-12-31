import type {
  AiActionCard,
  AiMessage,
  GovernanceReport,
  IntegrationEvent,
  KpiMetric,
  LineageEdge,
  LineageNodeType,
  PresetTemplate,
  SystemCode,
  SystemDefinition,
  SystemRecord,
  TenantConfig,
} from '@omnifactory/shared';

export interface SystemWithStats extends SystemDefinition {
  recordCount: number;
  enabled: boolean;
}

export interface WorkspaceResponse {
  config: TenantConfig;
  governance: GovernanceReport;
  presets: PresetTemplate[];
  systemCount?: number;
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
  apiKey?: string;
  model?: string;
  hasApiKey?: boolean;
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
  [key: string]: unknown;
}

export interface AiActionExecuteResult {
  success: boolean;
  result: string;
  event?: IntegrationEvent;
  updatedRecord?: SystemRecord;
  createdRecord?: SystemRecord;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    let errText = `${res.status} ${res.statusText}`;
    try {
      const data = (await res.json()) as { error?: string; message?: string };
      errText = data.error || data.message || errText;
    } catch {
      try {
        const text = await res.text();
        if (text) errText = text;
      } catch {
        // keep status text
      }
    }
    throw new Error(errText);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

function unwrapArray<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object' && key in data) {
    const val = (data as Record<string, unknown>)[key];
    if (Array.isArray(val)) return val as T[];
  }
  return [];
}

function buildQuery(params?: Record<string, string | undefined>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      search.set(k, v);
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export const api = {
  // Workspace & Governance
  getWorkspace: () => request<WorkspaceResponse>('/api/workspace'),
  updateWorkspace: (patch: {
    selectedSystems?: SystemCode[];
    companyName?: string;
    activePresetId?: string | null;
  }) =>
    request<WorkspaceResponse>('/api/workspace', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  applyPreset: (presetId: string) =>
    request<WorkspaceResponse>('/api/workspace/preset', {
      method: 'POST',
      body: JSON.stringify({ presetId }),
    }),
  getGovernance: () => request<GovernanceReport>('/api/workspace/governance'),

  // Systems & Operational Records
  getSystems: async (): Promise<SystemWithStats[]> => {
    const data = await request<unknown>('/api/systems');
    return unwrapArray<SystemWithStats>(data, 'systems');
  },
  getSystemRecords: async (
    code: SystemCode,
    filters?: { status?: string; search?: string },
  ): Promise<SystemRecord[]> => {
    const data = await request<unknown>(
      `/api/systems/${code}/records${buildQuery(filters)}`,
    );
    return unwrapArray<SystemRecord>(data, 'records');
  },
  createSystemRecord: (
    code: SystemCode,
    body: Partial<Omit<SystemRecord, 'id' | 'systemCode' | 'createdAt' | 'updatedAt'>> & {
      title: string;
    },
  ) =>
    request<SystemRecord>(`/api/systems/${code}/records`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSystemRecord: (
    code: SystemCode,
    id: string,
    patch: Partial<Omit<SystemRecord, 'id' | 'systemCode' | 'createdAt'>>,
  ) =>
    request<SystemRecord>(`/api/systems/${code}/records/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  advanceSystemRecord: (code: SystemCode, id: string) =>
    request<SystemRecord>(
      `/api/systems/${code}/records/${encodeURIComponent(id)}/advance`,
      { method: 'POST' },
    ),
  deleteSystemRecord: (code: SystemCode, id: string) =>
    request<{ success?: boolean; deleted?: boolean }>(
      `/api/systems/${code}/records/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),

  // Integration Event Bus & Lineage Traceability
  getIntegrationEvents: async (filters?: {
    status?: IntegrationEvent['status'];
    sourceSystem?: SystemCode;
    targetSystem?: SystemCode;
  }): Promise<IntegrationEvent[]> => {
    const data = await request<unknown>(
      `/api/integration/events${buildQuery(filters as Record<string, string | undefined>)}`,
    );
    return unwrapArray<IntegrationEvent>(data, 'events');
  },
  emitEvent: (body: EventEmitInput) =>
    request<EventEmitResult>('/api/integration/events/emit', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reconcileEvent: (eventId: string) =>
    request<EventReconcileResult>(
      `/api/integration/events/${encodeURIComponent(eventId)}/reconcile`,
      { method: 'POST' },
    ),
  simulateLostAck: (body?: Partial<EventEmitInput>) =>
    request<EventEmitResult>('/api/integration/simulate-lost-ack', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),
  traceLineage: (q: string) =>
    request<LineageTraceResult>(`/api/integration/trace${buildQuery({ q })}`),

  // Analytics & Blueprint Export
  getKpis: async (): Promise<KpiMetric[]> => {
    const data = await request<unknown>('/api/analytics/kpis');
    return unwrapArray<KpiMetric>(data, 'kpis');
  },
  getKpiDrilldown: (id: string) =>
    request<KpiDrilldownResult>(
      `/api/analytics/kpis/${encodeURIComponent(id)}/drilldown`,
    ),
  exportBlueprint: (format: 'json' | 'md') =>
    request<string | Record<string, unknown>>(
      `/api/analytics/blueprint-export${buildQuery({ format })}`,
    ),

  // AI Command Center & Scoped Copilot
  getAiCapabilities: () => request<AiCapabilities>('/api/ai/capabilities'),
  getAiSettings: () => request<AiSettingsState>('/api/ai/settings'),
  updateAiSettings: (settings: {
    provider: 'builtin' | 'openai_compatible';
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }) =>
    request<AiSettingsState>('/api/ai/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  getAiHistory: async (sessionId = 'global'): Promise<AiMessage[]> => {
    const data = await request<unknown>(`/api/ai/history${buildQuery({ sessionId })}`);
    return unwrapArray<AiMessage>(data, 'messages');
  },
  clearAiHistory: (sessionId = 'global') =>
    request<{ cleared?: number; success?: boolean }>(
      `/api/ai/history${buildQuery({ sessionId })}`,
      { method: 'DELETE' },
    ),
  aiChat: (body: { message: string; sessionId?: string; focusedSystem?: SystemCode }) =>
    request<AiMessage>('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  aiSystemCopilot: (body: {
    systemCode: SystemCode;
    prompt: string;
    skillId?: string;
    sessionId?: string;
  }) =>
    request<AiMessage>('/api/ai/system-copilot', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  executeAiAction: (card: AiActionCard) =>
    request<AiActionExecuteResult>('/api/ai/actions/execute', {
      method: 'POST',
      body: JSON.stringify({ card }),
    }),
};
