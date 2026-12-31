export type SystemCode =
  | 'MES'
  | 'WMS'
  | 'APS'
  | 'QMS'
  | 'SRM'
  | 'CRM'
  | 'SCADA'
  | 'PLM'
  | 'EAM'
  | 'TMS'
  | 'ERP'
  | 'OMS'
  | 'SCM'
  | 'MDM'
  | 'WCS'
  | 'LIMS';

export type SystemGroup =
  | 'planning'
  | 'commercial'
  | 'shopfloor'
  | 'logistics'
  | 'quality';

export interface SystemAiSkill {
  id: string;
  title: string;
  prompt: string;
  description: string;
  targetAction?: string;
}

export interface SystemInterface {
  peer: SystemCode;
  direction: 'upstream' | 'downstream' | 'bidirectional';
  dataObjects: string;
  note?: string;
}

export interface SystemCapability {
  title: string;
  detail: string;
}

export interface SystemDefinition {
  code: SystemCode;
  name: string;
  englishName: string;
  group: SystemGroup;
  tagline: string;
  valuePillars: string[];
  workflowSteps: string[];
  coreCapabilities: SystemCapability[];
  primaryKeys: string[];
  upstream: SystemInterface[];
  downstream: SystemInterface[];
  aiSkills: SystemAiSkill[];
  annualBasePriceUsd: number;
  annualBasePriceCny: number;
  implementationDays: number;
  recommendedWith: SystemCode[];
  color: string;
}

export interface PresetTemplate {
  id: string;
  name: string;
  englishName: string;
  category: 'production_mode' | 'maturity_stage';
  orderEntryPoint: SystemCode;
  description: string;
  systems: SystemCode[];
  businessScenario: string;
}

export interface SotRule {
  domainId: string;
  domainName: string;
  primaryOwner: SystemCode;
  fallbackOrder: SystemCode[];
  activeOwner: SystemCode | 'MANUAL';
  isFallback: boolean;
  boundaryNote: string;
}

export interface IntegrationLink {
  from: SystemCode;
  to: SystemCode;
  label: string;
  mode: 'sync_query' | 'async_event' | 'batch_exchange';
  status: 'active' | 'fallback' | 'inactive';
  ownerNote?: string;
}

export interface GovernanceWarning {
  severity: 'info' | 'warning' | 'critical';
  code: string;
  message: string;
  recommendedSystems?: SystemCode[];
}

export interface CommercialQuote {
  systemCount: number;
  annualLicenseCny: number;
  annualLicenseUsd: number;
  bundleDiscountPct: number;
  finalAnnualCny: number;
  finalAnnualUsd: number;
  aiMeshIncluded: boolean;
  estimatedDays: number;
  tier: 'Starter' | 'Growth' | 'Enterprise' | 'Flagship';
}

export interface GovernanceReport {
  selectedSystems: SystemCode[];
  sotRules: SotRule[];
  links: IntegrationLink[];
  warnings: GovernanceWarning[];
  antiDoublePostingRules: string[];
  quote: CommercialQuote;
  maturityScore: number;
}

export interface TenantConfig {
  id: string;
  companyName: string;
  activePresetId: string | null;
  selectedSystems: SystemCode[];
  updatedAt: string;
  aiSettings?: {
    provider: 'builtin' | 'openai_compatible';
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  };
}

export interface SystemRecord {
  id: string;
  systemCode: SystemCode;
  recordNo: string;
  title: string;
  status: string;
  stepIndex: number;
  priority: 'low' | 'normal' | 'high' | 'critical';
  owner: string;
  dueDate?: string;
  version?: string;
  batchNo?: string;
  quantity?: number;
  unit?: string;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationEvent {
  id: string;
  eventId: string;
  eventType: string;
  sourceSystem: SystemCode;
  targetSystem: SystemCode;
  mode: 'sync_query' | 'async_event' | 'batch_exchange';
  status: 'PROCESSED' | 'DELIVERED_ACK_LOST' | 'DUPLICATE_BLOCKED' | 'FAILED' | 'RECONCILED';
  attemptCount: number;
  payload: Record<string, unknown>;
  voucherNo?: string;
  ackMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export type LineageNodeType =
  | 'raw_batch'
  | 'work_order'
  | 'prod_batch'
  | 'serial'
  | 'inspection'
  | 'shipment'
  | 'customer_order'
  | 'ecn';

export interface LineageEdge {
  id: string;
  fromNode: string;
  fromLabel: string;
  fromType: LineageNodeType;
  fromSystem: SystemCode;
  toNode: string;
  toLabel: string;
  toType: LineageNodeType;
  toSystem: SystemCode;
  relation: string;
  quantity?: number;
  unit?: string;
  timestamp: string;
}

export interface KpiMetric {
  id: string;
  name: string;
  value: number;
  unit: string;
  target: number;
  trend: 'up' | 'down' | 'flat';
  delta: string;
  status: 'healthy' | 'warning' | 'critical';
  requiredSystems: SystemCode[];
  formula: string;
  updatedAt: string;
  drilldownCount: number;
}

export interface AiReasoningStep {
  step: number;
  system: SystemCode | 'ORCHESTRATOR';
  action: string;
  finding: string;
  evidenceCount?: number;
}

export interface AiActionCard {
  id: string;
  title: string;
  description: string;
  targetSystem: SystemCode;
  actionType:
    | 'update_status'
    | 'create_record'
    | 'emit_event'
    | 'reconcile_event'
    | 'hold_batch'
    | 'release_batch'
    | 'reschedule_wo'
    | 'create_capa';
  riskLevel: 'low' | 'medium' | 'high';
  payload: Record<string, unknown>;
  executed?: boolean;
  executionResult?: string;
}

export interface AiMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: 'builtin_live_data' | 'llm_openai_compatible';
  activeSystems: SystemCode[];
  focusedSystem?: SystemCode;
  reasoningSteps?: AiReasoningStep[];
  actionCards?: AiActionCard[];
  usedTools?: string[];
  createdAt: string;
}
