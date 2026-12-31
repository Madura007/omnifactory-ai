import {
  SYSTEM_MAP,
  type AiActionCard,
  type AiReasoningStep,
  type evaluateGovernance,
  type SystemCode,
  type SystemRecord,
} from '@omnifactory/shared';

export interface AnalyzerContext {
  activeSystems: SystemCode[];
  excludeDemo: boolean;
  listRecords: (code: SystemCode) => SystemRecord[];
  listEvents: (status?: string) => Array<{
    eventId: string;
    eventType: string;
    sourceSystem: SystemCode;
    targetSystem: SystemCode;
    status: string;
    attemptCount: number;
    voucherNo?: string;
    ackMessage?: string;
    payload: Record<string, unknown>;
  }>;
  traceLineage: (query: string) => {
    query: string;
    matchedNodes: Array<{ id: string; label: string; type: string; system: SystemCode }>;
    backwardEdges: Array<{
      id: string;
      fromNode: string;
      fromSystem: SystemCode;
      toNode: string;
      toSystem: SystemCode;
      relation: string;
      quantity?: number;
      unit?: string;
    }>;
    forwardEdges: Array<{
      id: string;
      fromNode: string;
      fromSystem: SystemCode;
      toNode: string;
      toSystem: SystemCode;
      relation: string;
      quantity?: number;
      unit?: string;
    }>;
    nodes: Array<{ id: string; label: string; type: string; system: SystemCode }>;
    impactSummary: {
      totalEdges: number;
      upstreamCount: number;
      downstreamCount: number;
      affectedSystems: SystemCode[];
      affectedWorkOrders: string[];
      affectedBatches: string[];
      affectedSerials: string[];
      affectedInspections: string[];
      affectedShipments: string[];
      affectedOrders: string[];
    };
  };
}

export interface ProposedCardDraft {
  title: string;
  description: string;
  targetSystem: SystemCode;
  actionType: AiActionCard['actionType'];
  riskLevel: 'low' | 'medium' | 'high';
  payload: Record<string, unknown>;
}

export interface AnalyzerResult {
  content: string;
  reasoningSteps: AiReasoningStep[];
  proposedCards: ProposedCardDraft[];
  usedTools: string[];
}

export const SYSTEM_TOOL_NAME_MAP: Record<SystemCode, string> = {
  MES: 'query_mes_shopfloor',
  WMS: 'query_wms_inventory',
  APS: 'query_aps_capacity',
  QMS: 'query_qms_quality',
  SRM: 'query_srm_suppliers',
  CRM: 'query_crm_pipeline',
  SCADA: 'query_scada_telemetry',
  PLM: 'query_plm_bom_ecn',
  EAM: 'query_eam_assets',
  TMS: 'query_tms_logistics',
  ERP: 'query_erp_planning',
  OMS: 'query_oms_orders',
  SCM: 'query_scm_network',
  MDM: 'query_mdm_masterdata',
  WCS: 'query_wcs_automation',
  LIMS: 'query_lims_lab',
};

const DOMAIN_BY_SYSTEM: Partial<Record<SystemCode, string>> = {
  MDM: 'master_data',
  PLM: 'bom_engineering',
  OMS: 'sales_order',
  APS: 'finite_scheduling',
  SRM: 'procurement',
  MES: 'shopfloor_execution',
  WMS: 'inventory_location',
  QMS: 'quality_release',
  EAM: 'equipment_asset',
  TMS: 'transport_pod',
};

export function pickNumber(
  obj: Record<string, unknown> | undefined,
  keys: string[],
): number | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) {
      return Number(val);
    }
  }
  return undefined;
}

export function pickString(
  obj: Record<string, unknown> | undefined,
  keys: string[],
): string | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

export function fallbackNoteForSystem(
  governance: ReturnType<typeof evaluateGovernance>,
  code: SystemCode,
): string {
  const domainId = DOMAIN_BY_SYSTEM[code];
  const rule = domainId ? governance.sotRules.find((r) => r.domainId === domainId) : undefined;
  if (!rule) return `未启用 ${code}（${SYSTEM_MAP[code].name}），无法读取该系统实时单据`;
  if (rule.activeOwner === 'MANUAL') {
    return `未启用 ${code}，当前“${rule.domainName}”无兜底托管系统（需人工台账核验）`;
  }
  return `未启用 ${code}，当前“${rule.domainName}”由 **${rule.activeOwner}** 兜底托管`;
}

export function extractHighestUtilizationResource(apsRecords: SystemRecord[]): {
  record?: SystemRecord;
  resourceCode?: string;
  utilizationPct?: number;
  tempC?: number;
} {
  let best: {
    record: SystemRecord;
    resourceCode?: string;
    utilizationPct: number;
    tempC?: number;
  } | null = null;

  for (const rec of apsRecords) {
    const resources = rec.payload?.resources;
    if (Array.isArray(resources)) {
      for (const item of resources) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const util = pickNumber(obj, ['utilizationPct', 'loadPct', 'load']);
        if (util === undefined) continue;
        const code = pickString(obj, ['code', 'resource', 'name']);
        const tempC = pickNumber(obj, ['tempC', 'temperature']);
        if (!best || util > best.utilizationPct) {
          best = { record: rec, resourceCode: code, utilizationPct: util, tempC };
        }
      }
    } else {
      const util = pickNumber(rec.payload, ['utilizationPct', 'loadPct', 'load']);
      if (util !== undefined && (!best || util > best.utilizationPct)) {
        best = {
          record: rec,
          resourceCode: pickString(rec.payload, ['resourceCode', 'machine', 'resource']),
          utilizationPct: util,
          tempC: pickNumber(rec.payload, ['tempC', 'temperature']),
        };
      }
    }
  }

  return best ?? { record: apsRecords[0] };
}

export function findAlarmTelemetryRecord(scadaRecords: SystemRecord[]): {
  record?: SystemRecord;
  currentValue?: number;
  threshold?: number;
  unit?: string;
  equipmentCode?: string;
} {
  for (const rec of scadaRecords) {
    const currentValue = pickNumber(rec.payload, ['currentValue', 'temperature', 'temp', 'value']);
    const threshold = pickNumber(rec.payload, ['threshold', 'alarmThreshold', 'maxTemp']);
    const isAlarm =
      rec.payload?.alarmActive === true ||
      (currentValue !== undefined && threshold !== undefined && currentValue >= threshold) ||
      /告警|预警|ALARM|WARN|HIGH/i.test(rec.status);
    if (isAlarm) {
      return {
        record: rec,
        currentValue,
        threshold,
        unit: pickString(rec.payload, ['unit']) ?? '°C',
        equipmentCode: pickString(rec.payload, ['equipmentCode', 'machineCode', 'assetCode']),
      };
    }
  }
  return {};
}

export function matchRecordsByPromptTokens(
  records: SystemRecord[],
  prompt: string,
): SystemRecord[] {
  const tokens = prompt
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9_-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return records;
  const scored = records
    .map((r) => {
      const hay = `${r.recordNo} ${r.title} ${r.status} ${r.batchNo ?? ''} ${r.version ?? ''}`.toLowerCase();
      const hits = tokens.filter((t) => hay.includes(t.toLowerCase())).length;
      return { rec: r, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  return scored.length > 0 ? scored.map((x) => x.rec) : records;
}

export function isRiskStatus(status: string): boolean {
  return /HOLD|ALERT|WARN|DELAY|OVERDUE|FAIL|URGENT|CRITICAL|冻结|预警|告警|延期|异常|待检|瓶颈|偏低|超时|不合格/i.test(
    status,
  );
}

export function extractReferenceToken(prompt: string): string | null {
  const patterns = [
    /\b([A-Z]{2,5}-[A-Z0-9]+-[A-Z0-9-]+)\b/i,
    /\b([A-Z]{1,4}-\d{2,}[A-Z0-9-]*)\b/i,
  ];
  for (const regex of patterns) {
    const match = prompt.match(regex);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function extractFirstNumber(prompt: string): number | undefined {
  const match = prompt.match(/\b(\d+)\s*(?:台|件|套|个|批)?/);
  if (!match?.[1]) return undefined;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}
