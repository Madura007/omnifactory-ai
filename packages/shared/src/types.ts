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

export type SystemGroup = 'planning' | 'commercial' | 'shopfloor' | 'logistics' | 'quality';

export type AppMode = 'production' | 'demo';

export type UserRole = 'admin' | 'planner' | 'supervisor' | 'viewer';

export interface UserProfile {
  id: string;
  tenantId: string;
  username: string;
  displayName: string;
  role: UserRole;
  status: 'active' | 'disabled' | 'locked';
  lockedUntil?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthMeResponse {
  user: UserProfile;
  permissions: string[];
  csrfToken: string;
  appMode: AppMode;
  featureFlags: Record<string, boolean>;
}

export interface ServiceAccountSummary {
  id: string;
  tenantId: string;
  name: string;
  role: UserRole;
  scopes: string[];
  keyPrefix: string;
  status: 'active' | 'revoked';
  expiresAt?: string;
  lastUsedAt?: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  tenantId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  actorType: 'user' | 'service_account' | 'system';
  action: string;
  resourceType: string;
  resourceId: string;
  systemCode?: SystemCode;
  beforeSummary?: Record<string, unknown>;
  afterSummary?: Record<string, unknown>;
  requestId: string;
  ipAddress?: string;
  result: 'success' | 'denied' | 'failed';
  createdAt: string;
}

export type ActionProposalStatus =
  'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'EXECUTING' | 'EXECUTED' | 'FAILED' | 'EXPIRED';

export interface OutboxJob {
  id: string;
  tenantId: string;
  eventId: string;
  adapterName: string;
  targetUrl?: string;
  status: 'PENDING' | 'PROCESSING' | 'DELIVERED' | 'RETRY_SCHEDULED' | 'DEAD_LETTER' | 'PAUSED';
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt?: string;
  lastError?: string;
  remoteVoucherNo?: string;
  reconciledAt?: string;
  reconciledBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ImportValidationError {
  row: number;
  field: string;
  code: string;
  message: string;
}

export interface ImportBatch {
  id: string;
  tenantId: string;
  entityType: string;
  systemCode?: SystemCode;
  fileName?: string;
  status: 'STAGED' | 'VALIDATED' | 'COMMITTED' | 'ROLLED_BACK' | 'FAILED';
  totalRows: number;
  validRows: number;
  errorRows: number;
  errors: ImportValidationError[];
  createdBy: string;
  committedBy?: string;
  rolledBackBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  description: string;
  updatedBy?: string;
  updatedAt: string;
}

export interface PaginationMeta {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  nextCursor?: string | null;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId: string;
  };
  code: string;
  message: string;
  requestId: string;
}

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
    hasApiKey?: boolean;
    model?: string;
  };
}

export interface SystemRecord {
  id: string;
  tenantId?: string;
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
  rowVersion?: number;
  deletedAt?: string | null;
  isDemo?: boolean;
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
  formulaVersion?: string;
  effectiveFrom?: string;
  rawValue?: number | null;
  dataStatus?: 'live' | 'unupdated' | 'zero_actual';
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

export interface ActionProposal {
  id: string;
  tenantId: string;
  sessionId: string;
  proposerId: string;
  proposerName: string;
  title: string;
  description: string;
  targetSystem: SystemCode;
  actionType: AiActionCard['actionType'];
  riskLevel: 'low' | 'medium' | 'high';
  payload: Record<string, unknown>;
  payloadHash: string;
  status: ActionProposalStatus;
  approvedBy?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  executedBy?: string;
  executedAt?: string;
  executionResult?: string;
  eventId?: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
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
  proposals?: ActionProposal[];
  degraded?: boolean;
  degradeReason?: string;
  usedTools?: string[];
  createdAt: string;
}
