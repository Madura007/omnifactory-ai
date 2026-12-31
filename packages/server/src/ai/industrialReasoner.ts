import type {
  AiActionCard,
  AiReasoningStep,
  AppMode,
  IntegrationEvent,
  SystemCode,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { analyzeCapacity } from './analyzers/capacity.js';
import { analyzeDelivery, analyzeGenericQuery } from './analyzers/delivery.js';
import { analyzeEcn } from './analyzers/ecn.js';
import type { AnalyzerContext, ProposedCardDraft } from './analyzers/helpers.js';
import {
  analyzeGovernance,
  analyzeReconciliation,
  analyzeSystemCopilot,
} from './analyzers/reconciliation.js';
import { analyzeTrace } from './analyzers/trace.js';
import { traceLineageGraph } from './toolRegistry.js';

export interface FlagshipScenario {
  id: string;
  title: string;
  prompt: string;
  description: string;
  recommendedSystems: SystemCode[];
  demoOnly?: boolean;
}

const DEMO_FLAGSHIP_SCENARIOS: FlagshipScenario[] = [
  {
    id: 'delivery-gap',
    title: '订单交付缺口与齐套分析',
    prompt: '请综合当前销售订单、可用库存、待检冻结、在制工单、采购承诺与产能瓶颈，分析交付缺口并给出建议。',
    description: '串联 OMS/WMS/QMS/LIMS/PLM/ERP/SRM/MES/APS/TMS 生成可执行提案卡。',
    recommendedSystems: ['OMS', 'WMS', 'QMS', 'LIMS', 'PLM', 'ERP', 'SRM', 'MES', 'APS', 'TMS'],
  },
  {
    id: 'ecn-impact',
    title: 'ECN 工程变更影响分析',
    prompt: '分析当前工程变更单(ECN)与多版本 BOM 对在制工单、库存批次的影响范围与断点建议。',
    description: '基于 PLM/MES/WMS 实时版本字段核查新旧版隔离。',
    recommendedSystems: ['PLM', 'ERP', 'MES', 'WMS', 'OMS'],
  },
  {
    id: 'batch-lineage',
    title: '批次正反向质量追溯',
    prompt: '请追溯关键原料批次的正向与反向影响范围，列出关联工单、检验批、发运单与订单并建议处置方案。',
    description: '遍历 lineage_edges 谱系图谱，生成隔离与 CAPA 提案。',
    recommendedSystems: ['MES', 'WMS', 'QMS', 'OMS', 'TMS', 'PLM'],
  },
  {
    id: 'capacity-alarm',
    title: '设备告警与排程瓶颈诊断',
    prompt: '排查当前 SCADA 越限告警与 APS 排程负荷瓶颈，评估对在制工单的影响并建议维护与重排。',
    description: '联动实时告警点位、资源负荷与 EAM 保养工单。',
    recommendedSystems: ['SCADA', 'EAM', 'APS', 'MES'],
  },
  {
    id: 'event-reconcile',
    title: '回执丢失与幂等对账',
    prompt: '检查集成事件总线是否存在回执丢失(DELIVERED_ACK_LOST)、重复拦截或失败事件并建议核销。',
    description: '定位异常事件并签发幂等对账核销提案。',
    recommendedSystems: ['WMS', 'ERP', 'MES', 'MDM'],
  },
  {
    id: 'governance-boundary',
    title: '系统组合职责边界评估',
    prompt: '评估当前已启用系统的 Source-of-Truth 主源职责边界、兜底接管关系、依赖告警与售前测算。',
    description: '实时运行治理解析器与商业订阅测算。',
    recommendedSystems: ['ERP', 'MES', 'WMS', 'QMS', 'MDM'],
  },
];

export const FLAGSHIP_SCENARIOS: FlagshipScenario[] = DEMO_FLAGSHIP_SCENARIOS;

export function getScenariosForMode(appMode: AppMode): FlagshipScenario[] {
  if (appMode === 'production') {
    return DEMO_FLAGSHIP_SCENARIOS.filter((s) => !s.demoOnly);
  }
  return DEMO_FLAGSHIP_SCENARIOS;
}

export interface ReasonerOutput {
  content: string;
  reasoningSteps: AiReasoningStep[];
  actionCards: AiActionCard[];
  proposedCards: ProposedCardDraft[];
  usedTools: string[];
}

function makeCardId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).slice(-5)}-${Math.floor(Math.random() * 900 + 100)}`;
}

function buildContext(
  db: AppDatabase,
  activeSystems: SystemCode[],
  excludeDemo: boolean,
): AnalyzerContext {
  return {
    activeSystems,
    excludeDemo,
    listRecords: (code) =>
      db
        .listRecords(code)
        .filter((r) => !r.deletedAt && (!excludeDemo || !r.isDemo)),
    listEvents: (status) =>
      db
        .listEvents(status ? { status: status as IntegrationEvent['status'] } : undefined)
        .map((e) => ({
          eventId: e.eventId,
          eventType: e.eventType,
          sourceSystem: e.sourceSystem,
          targetSystem: e.targetSystem,
          status: e.status,
          attemptCount: e.attemptCount,
          voucherNo: e.voucherNo,
          ackMessage: e.ackMessage,
          payload: e.payload,
        })),
    traceLineage: (query) => traceLineageGraph(db, query),
  };
}

function toPreviewActionCards(drafts: ProposedCardDraft[]): AiActionCard[] {
  return drafts.map((d) => ({
    id: makeCardId('prop'),
    title: d.title,
    description: d.description,
    targetSystem: d.targetSystem,
    actionType: d.actionType,
    riskLevel: d.riskLevel,
    payload: d.payload,
  }));
}

export function runCrossSystemReasoning(
  db: AppDatabase,
  prompt: string,
  activeSystems: SystemCode[],
  focusedSystem?: SystemCode,
  options: { excludeDemo?: boolean } = {},
): ReasonerOutput {
  const cleanPrompt = prompt.trim();
  const ctx = buildContext(db, activeSystems, Boolean(options.excludeDemo));

  let res;
  if (/交付|缺口|齐套|交期|按期|订单风险|\d+\s*台/i.test(cleanPrompt)) {
    res = analyzeDelivery(ctx, cleanPrompt);
  } else if (/ECN|工程变更|BOM|版本切换|变更影响/i.test(cleanPrompt)) {
    res = analyzeEcn(ctx);
  } else if (/追溯|召回|批次|影响范围|血缘|谱系/i.test(cleanPrompt)) {
    res = analyzeTrace(ctx, cleanPrompt);
  } else if (/排程|APS|产能|过热|SCADA|EAM|温度|瓶颈|负荷|告警/i.test(cleanPrompt)) {
    res = analyzeCapacity(ctx);
  } else if (/扣账|回执|对账|幂等|ACK|事件|EVT-|重复/i.test(cleanPrompt)) {
    res = analyzeReconciliation(ctx);
  } else if (/组合|边界|重叠|选型|报价|SOT|职责|主源|兜底|折扣/i.test(cleanPrompt)) {
    res = analyzeGovernance(ctx);
  } else {
    res = analyzeGenericQuery(ctx, cleanPrompt, focusedSystem);
  }

  return {
    content: res.content,
    reasoningSteps: res.reasoningSteps,
    proposedCards: res.proposedCards,
    actionCards: toPreviewActionCards(res.proposedCards),
    usedTools: res.usedTools,
  };
}

export function runSystemCopilot(
  db: AppDatabase,
  systemCode: SystemCode,
  activeSystems: SystemCode[],
  prompt: string,
  skillId?: string,
  options: { excludeDemo?: boolean } = {},
): ReasonerOutput {
  const ctx = buildContext(db, activeSystems, Boolean(options.excludeDemo));
  const res = analyzeSystemCopilot(ctx, systemCode, prompt, skillId);
  return {
    content: res.content,
    reasoningSteps: res.reasoningSteps,
    proposedCards: res.proposedCards,
    actionCards: toPreviewActionCards(res.proposedCards),
    usedTools: res.usedTools,
  };
}
