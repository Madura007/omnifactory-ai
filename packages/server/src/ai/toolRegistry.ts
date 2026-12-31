import {
  evaluateGovernance,
  SYSTEM_CODES,
  SYSTEM_MAP,
  type IntegrationEvent,
  type LineageEdge,
  type SystemCode,
  type SystemRecord,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { projectRecordForLlm } from './promptGuard.js';

export type ToolSystemScope = SystemCode | 'GOVERNANCE';

export interface ToolDefinition {
  name: string;
  system: ToolSystemScope;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required?: string[];
  };
  enabled: boolean;
  disabledReason?: string;
  reason?: string;
  fallbackOwner?: SystemCode | 'MANUAL';
}

export interface ToolExecutionOptions {
  projectForLlm?: boolean;
  excludeDemo?: boolean;
}

export interface ToolExecutionResult {
  tool: string;
  system: ToolSystemScope;
  ok: boolean;
  summary: string;
  count: number;
  data: unknown;
}

interface InternalToolSpec {
  name: string;
  system: ToolSystemScope;
  description: string;
  parameters: ToolDefinition['parameters'];
  domainId?: string;
}

export const SYSTEM_TOOL_NAMES: Record<SystemCode, string> = {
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

const SYSTEM_DOMAIN_MAP: Partial<Record<SystemCode, string>> = {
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

const DOMAIN_TOOL_SPECS: InternalToolSpec[] = [
  {
    name: SYSTEM_TOOL_NAMES.MES,
    system: 'MES',
    domainId: 'shopfloor_execution',
    description: '查询 MES 车间工单、工序进度、报工实绩、在制品(WIP)与生产异常。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按工单号、标题、批次模糊检索' },
        status: { type: 'string', description: '按工单状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.WMS,
    system: 'WMS',
    domainId: 'inventory_location',
    description: '查询 WMS 库位批次库存、可用/待检冻结数量、波次拣选与收发货记录。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按库位、批次或单号检索' },
        status: { type: 'string', description: '按库存/任务状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.APS,
    system: 'APS',
    domainId: 'finite_scheduling',
    description: '查询 APS 有限产能排程计划、资源负荷率、瓶颈机台与交期承诺评估。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按资源名、排程版本或工单检索' },
        status: { type: 'string', description: '按排程状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.QMS,
    system: 'QMS',
    domainId: 'quality_release',
    description: '查询 QMS 来料/过程/成品检验批、待检冻结状态、放行判定与 CAPA 改进单。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按检验批、批次号或缺陷关键词检索' },
        status: { type: 'string', description: '按判定状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.SRM,
    system: 'SRM',
    domainId: 'procurement',
    description: '查询 SRM 采购订单(PO)承诺交期、延期批次、预约送货单(ASN)与供应商绩效。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按采购单号、供应商或物料检索' },
        status: { type: 'string', description: '按履约状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.CRM,
    system: 'CRM',
    description: '查询 CRM 客户商机管道、配置报价版本、重点客户承诺与售后反馈。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按客户、商机或报价单号检索' },
        status: { type: 'string', description: '按商机/报价状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.SCADA,
    system: 'SCADA',
    description: '查询 SCADA 设备数采点位、越限告警阈值与产线节拍。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按设备编号或点位名称检索' },
        status: { type: 'string', description: '按告警/运行状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.PLM,
    system: 'PLM',
    domainId: 'bom_engineering',
    description: '查询 PLM 产品图纸、EBOM/MBOM 版本差异与工程变更(ECN)生效范围。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按图号、ECN 编号或版本检索' },
        status: { type: 'string', description: '按审批/发布状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.EAM,
    system: 'EAM',
    domainId: 'equipment_asset',
    description: '查询 EAM 设备资产台账、预警状态、预防性保养(PM)工单与关键备件库存。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按设备编号、维修工单或备件检索' },
        status: { type: 'string', description: '按设备/保养单状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.TMS,
    system: 'TMS',
    domainId: 'transport_pod',
    description: '查询 TMS 运单配载、在途跟踪节点、签收量(POD)与承运商运费结算。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按运单号、承运商或目的地区域检索' },
        status: { type: 'string', description: '按发运/签收状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.ERP,
    system: 'ERP',
    description: '查询 ERP 主生产需求(MRP)、采购/生产工单汇总、过账凭证与成本核算状态。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按物料号、单据号或凭证号检索' },
        status: { type: 'string', description: '按单据状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.OMS,
    system: 'OMS',
    domainId: 'sales_order',
    description: '查询 OMS 销售订单行级履约进度、库存占用、拆单分配与发货批次。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按订单号、客户或产品检索' },
        status: { type: 'string', description: '按履约状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.SCM,
    system: 'SCM',
    description: '查询 SCM 跨工厂供应配额、区域调拨建议、在途运力与产销供需平衡。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按工厂、物料或供应方案检索' },
        status: { type: 'string', description: '按计划状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.MDM,
    system: 'MDM',
    domainId: 'master_data',
    description: '查询 MDM 黄金主数据编码、版本发布记录与下游系统同步回执状态。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按统一编码或对象名称检索' },
        status: { type: 'string', description: '按发布/同步状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.WCS,
    system: 'WCS',
    description: '查询 WCS 立体库堆垛机、输送线与 AGV 搬运任务及交接点执行结果。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按搬运任务号、设备或货箱检索' },
        status: { type: 'string', description: '按任务执行状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
  {
    name: SYSTEM_TOOL_NAMES.LIMS,
    system: 'LIMS',
    description: '查询 LIMS 实验室委托样品、检测方法、原始读数与 COA 检测报告签发进度。',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '按样品编号、检测批次或报告号检索' },
        status: { type: 'string', description: '按检测/审核状态过滤' },
        limit: { type: 'number', description: '返回最大条数，默认 20' },
      },
    },
  },
];

const GOVERNANCE_TOOL_SPECS: InternalToolSpec[] = [
  {
    name: 'get_governance_boundaries',
    system: 'GOVERNANCE',
    description: '评估当前已启用系统的 Source-of-Truth 主源职责边界、兜底接管规则、依赖告警与售前测算。',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'trace_batch_lineage',
    system: 'GOVERNANCE',
    description: '沿跨系统谱系图谱正向/反向追踪原料批次、ECN变更、工单、序列号、检验批、运单与客户订单影响范围。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要追溯的节点 ID 或名称' },
      },
      required: ['query'],
    },
  },
  {
    name: 'check_event_reconciliation',
    system: 'GOVERNANCE',
    description: '检查跨系统集成事件总线中的回执丢失(DELIVERED_ACK_LOST)、失败(FAILED)与幂等防重拦截记录。',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          description: '按事件状态过滤',
          enum: ['PROCESSED', 'DELIVERED_ACK_LOST', 'DUPLICATE_BLOCKED', 'FAILED', 'RECONCILED'],
        },
      },
    },
  },
];

const ALL_TOOL_SPECS: InternalToolSpec[] = [...DOMAIN_TOOL_SPECS, ...GOVERNANCE_TOOL_SPECS];
const TOOL_SPEC_MAP = new Map<string, InternalToolSpec>(ALL_TOOL_SPECS.map((t) => [t.name, t]));
const TOOL_TO_SYSTEM_CODE = new Map<string, SystemCode>(
  DOMAIN_TOOL_SPECS.map((t) => [t.name, t.system as SystemCode]),
);

const LINEAGE_TRIGGER_SYSTEMS: SystemCode[] = ['MES', 'WMS', 'QMS', 'OMS'];

export function getToolCatalog(activeSystems: SystemCode[]): ToolDefinition[] {
  const uniqueActive = Array.from(new Set(activeSystems)).filter((c) => Boolean(SYSTEM_MAP[c]));
  const activeSet = new Set<SystemCode>(uniqueActive);
  const governance = evaluateGovernance(uniqueActive);
  const sotByDomain = new Map(governance.sotRules.map((r) => [r.domainId, r]));

  const lineageEnabled = LINEAGE_TRIGGER_SYSTEMS.some((code) => activeSet.has(code));
  const reconEnabled = uniqueActive.length >= 2;

  return ALL_TOOL_SPECS.map((spec): ToolDefinition => {
    if (spec.system !== 'GOVERNANCE') {
      const code = spec.system;
      const enabled = activeSet.has(code);
      const domainId = spec.domainId ?? SYSTEM_DOMAIN_MAP[code];
      const sotRule = domainId ? sotByDomain.get(domainId) : undefined;
      const fallbackOwner = !enabled && sotRule ? sotRule.activeOwner : undefined;
      const disabledReason = `未启用 ${code}（${SYSTEM_MAP[code].name}）${
        fallbackOwner && fallbackOwner !== 'MANUAL'
          ? `，当前由 ${fallbackOwner} 兜底托管`
          : fallbackOwner === 'MANUAL'
            ? '，当前需人工台账托管'
            : ''
      }`;
      return {
        name: spec.name,
        system: spec.system,
        description: spec.description,
        parameters: spec.parameters,
        enabled,
        ...(enabled
          ? {}
          : {
              disabledReason,
              reason: disabledReason,
              ...(fallbackOwner ? { fallbackOwner } : {}),
            }),
      };
    }

    if (spec.name === 'get_governance_boundaries') {
      return {
        name: spec.name,
        system: spec.system,
        description: spec.description,
        parameters: spec.parameters,
        enabled: true,
      };
    }

    if (spec.name === 'trace_batch_lineage') {
      const disabledReason = '需至少启用 MES / WMS / QMS / OMS 之一才能执行跨系统批次谱系追溯';
      return {
        name: spec.name,
        system: spec.system,
        description: spec.description,
        parameters: spec.parameters,
        enabled: lineageEnabled,
        ...(lineageEnabled ? {} : { disabledReason, reason: disabledReason }),
      };
    }

    const disabledReason = '需至少启用 2 套系统才会产生跨系统事件对账需求';
    return {
      name: spec.name,
      system: spec.system,
      description: spec.description,
      parameters: spec.parameters,
      enabled: reconEnabled,
      ...(reconEnabled ? {} : { disabledReason, reason: disabledReason }),
    };
  });
}

export function getAvailableTools(activeSystems: SystemCode[]): ToolDefinition[] {
  return getToolCatalog(activeSystems).filter((tool) => tool.enabled);
}

export function toOpenAiTools(tools: ToolDefinition[]): Array<{
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: ToolDefinition['parameters'];
  };
}> {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export interface LineageTraceResult {
  query: string;
  matchedNodes: Array<{ id: string; label: string; type: LineageEdge['fromType']; system: SystemCode }>;
  backwardEdges: LineageEdge[];
  forwardEdges: LineageEdge[];
  nodes: Array<{ id: string; label: string; type: LineageEdge['fromType']; system: SystemCode }>;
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
}

export function traceLineageGraph(db: AppDatabase, rawQuery: string): LineageTraceResult {
  const query = rawQuery.trim();
  const qLower = query.toLowerCase();
  const allEdges = db.listLineageEdges();

  const nodeMap = new Map<
    string,
    { id: string; label: string; type: LineageEdge['fromType']; system: SystemCode }
  >();
  const forwardAdj = new Map<string, LineageEdge[]>();
  const backwardAdj = new Map<string, LineageEdge[]>();

  for (const edge of allEdges) {
    if (!nodeMap.has(edge.fromNode)) {
      nodeMap.set(edge.fromNode, {
        id: edge.fromNode,
        label: edge.fromLabel,
        type: edge.fromType,
        system: edge.fromSystem,
      });
    }
    if (!nodeMap.has(edge.toNode)) {
      nodeMap.set(edge.toNode, {
        id: edge.toNode,
        label: edge.toLabel,
        type: edge.toType,
        system: edge.toSystem,
      });
    }
    const fwd = forwardAdj.get(edge.fromNode) ?? [];
    fwd.push(edge);
    forwardAdj.set(edge.fromNode, fwd);

    const bwd = backwardAdj.get(edge.toNode) ?? [];
    bwd.push(edge);
    backwardAdj.set(edge.toNode, bwd);
  }

  const matchedNodes = Array.from(nodeMap.values()).filter((node) => {
    if (!qLower) return true;
    return node.id.toLowerCase().includes(qLower) || node.label.toLowerCase().includes(qLower);
  });

  const forwardEdges: LineageEdge[] = [];
  const forwardEdgeIds = new Set<string>();
  const forwardVisited = new Set<string>(matchedNodes.map((n) => n.id));
  const fwdQueue = matchedNodes.map((n) => n.id);
  while (fwdQueue.length > 0) {
    const curr = fwdQueue.shift()!;
    for (const edge of forwardAdj.get(curr) ?? []) {
      if (!forwardEdgeIds.has(edge.id)) {
        forwardEdgeIds.add(edge.id);
        forwardEdges.push(edge);
      }
      if (!forwardVisited.has(edge.toNode)) {
        forwardVisited.add(edge.toNode);
        fwdQueue.push(edge.toNode);
      }
    }
  }

  const backwardEdges: LineageEdge[] = [];
  const backwardEdgeIds = new Set<string>();
  const backwardVisited = new Set<string>(matchedNodes.map((n) => n.id));
  const bwdQueue = matchedNodes.map((n) => n.id);
  while (bwdQueue.length > 0) {
    const curr = bwdQueue.shift()!;
    for (const edge of backwardAdj.get(curr) ?? []) {
      if (!backwardEdgeIds.has(edge.id)) {
        backwardEdgeIds.add(edge.id);
        backwardEdges.push(edge);
      }
      if (!backwardVisited.has(edge.fromNode)) {
        backwardVisited.add(edge.fromNode);
        bwdQueue.push(edge.fromNode);
      }
    }
  }

  const involvedIds = new Set<string>(matchedNodes.map((n) => n.id));
  for (const e of [...backwardEdges, ...forwardEdges]) {
    involvedIds.add(e.fromNode);
    involvedIds.add(e.toNode);
  }
  const nodes = Array.from(involvedIds)
    .map((id) => nodeMap.get(id)!)
    .filter(Boolean);

  return {
    query,
    matchedNodes,
    backwardEdges,
    forwardEdges,
    nodes,
    impactSummary: {
      totalEdges: backwardEdges.length + forwardEdges.length,
      upstreamCount: Math.max(0, backwardVisited.size - matchedNodes.length),
      downstreamCount: Math.max(0, forwardVisited.size - matchedNodes.length),
      affectedSystems: Array.from(new Set(nodes.map((n) => n.system))),
      affectedWorkOrders: nodes.filter((n) => n.type === 'work_order').map((n) => n.id),
      affectedBatches: nodes
        .filter((n) => n.type === 'prod_batch' || n.type === 'raw_batch')
        .map((n) => n.id),
      affectedSerials: nodes.filter((n) => n.type === 'serial').map((n) => n.id),
      affectedInspections: nodes.filter((n) => n.type === 'inspection').map((n) => n.id),
      affectedShipments: nodes.filter((n) => n.type === 'shipment').map((n) => n.id),
      affectedOrders: nodes.filter((n) => n.type === 'customer_order').map((n) => n.id),
    },
  };
}

function filterLiveRecords(records: SystemRecord[], excludeDemo: boolean): SystemRecord[] {
  return records.filter((r) => {
    if (r.deletedAt) return false;
    if (excludeDemo && r.isDemo) return false;
    return true;
  });
}

export function executeTool(
  db: AppDatabase,
  name: string,
  args: Record<string, unknown> = {},
  activeSystems?: SystemCode[],
  options: ToolExecutionOptions = {},
): ToolExecutionResult {
  const spec = TOOL_SPEC_MAP.get(name);
  if (!spec) {
    return {
      tool: name,
      system: 'GOVERNANCE',
      ok: false,
      summary: `未知工具: ${name}`,
      count: 0,
      data: null,
    };
  }

  const effectiveSystems = activeSystems ?? db.getTenantConfig().selectedSystems;
  const catalogEntry = getToolCatalog(effectiveSystems).find((t) => t.name === name);
  if (catalogEntry && !catalogEntry.enabled) {
    return {
      tool: name,
      system: spec.system,
      ok: false,
      summary: catalogEntry.disabledReason ?? `工具 ${name} 在当前系统组合下未启用`,
      count: 0,
      data: {
        disabled: true,
        reason: catalogEntry.disabledReason,
        fallbackOwner: catalogEntry.fallbackOwner,
      },
    };
  }

  const systemCode = TOOL_TO_SYSTEM_CODE.get(name);
  if (systemCode) {
    const search = typeof args.search === 'string' && args.search.trim() ? args.search.trim() : undefined;
    const status = typeof args.status === 'string' && args.status.trim() ? args.status.trim() : undefined;
    const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 50) : 20;

    const rawRecords = db.listRecords(systemCode, {
      ...(search ? { search } : {}),
      ...(status ? { status } : {}),
    });
    const records = filterLiveRecords(rawRecords, Boolean(options.excludeDemo));
    const sliced = records.slice(0, limit).map((r) =>
      options.projectForLlm
        ? projectRecordForLlm(r)
        : {
            id: r.id,
            systemCode: r.systemCode,
            recordNo: r.recordNo,
            title: r.title,
            status: r.status,
            stepIndex: r.stepIndex,
            priority: r.priority,
            owner: r.owner,
            dueDate: r.dueDate,
            version: r.version,
            batchNo: r.batchNo,
            quantity: r.quantity,
            unit: r.unit,
            payload: r.payload,
          },
    );

    return {
      tool: name,
      system: systemCode,
      ok: true,
      summary: `${systemCode}（${SYSTEM_MAP[systemCode].name}）共检索到 ${records.length} 条记录`,
      count: records.length,
      data: sliced,
    };
  }

  if (name === 'get_governance_boundaries') {
    const report = evaluateGovernance(effectiveSystems);
    return {
      tool: name,
      system: 'GOVERNANCE',
      ok: true,
      summary: `当前启用 ${report.selectedSystems.length}/${SYSTEM_CODES.length} 套系统，成熟度 ${report.maturityScore} 分，${report.warnings.length} 条治理提示`,
      count: report.sotRules.length,
      data: {
        selectedSystems: report.selectedSystems,
        maturityScore: report.maturityScore,
        sotRules: report.sotRules,
        warnings: report.warnings,
        quote: report.quote,
        antiDoublePostingRules: report.antiDoublePostingRules,
      },
    };
  }

  if (name === 'trace_batch_lineage') {
    const query = typeof args.query === 'string' ? args.query : '';
    const trace = traceLineageGraph(db, query);
    return {
      tool: name,
      system: 'GOVERNANCE',
      ok: true,
      summary: `追溯 "${query}" 命中 ${trace.matchedNodes.length} 个起点节点，上游 ${trace.backwardEdges.length} 条边、下游 ${trace.forwardEdges.length} 条边`,
      count: trace.impactSummary.totalEdges,
      data: trace,
    };
  }

  const statusFilter =
    typeof args.status === 'string' && args.status.trim()
      ? (args.status.trim() as IntegrationEvent['status'])
      : undefined;
  const events = db.listEvents(statusFilter ? { status: statusFilter } : undefined);
  const allEvents = statusFilter ? db.listEvents() : events;

  const counts = {
    PROCESSED: allEvents.filter((e) => e.status === 'PROCESSED').length,
    DELIVERED_ACK_LOST: allEvents.filter((e) => e.status === 'DELIVERED_ACK_LOST').length,
    DUPLICATE_BLOCKED: allEvents.filter((e) => e.status === 'DUPLICATE_BLOCKED').length,
    FAILED: allEvents.filter((e) => e.status === 'FAILED').length,
    RECONCILED: allEvents.filter((e) => e.status === 'RECONCILED').length,
  };

  return {
    tool: name,
    system: 'GOVERNANCE',
    ok: true,
    summary: `集成事件共 ${allEvents.length} 条，其中 ${counts.DELIVERED_ACK_LOST} 条 ACK 丢失待对账、${counts.FAILED} 条失败、${counts.DUPLICATE_BLOCKED} 条重复已拦截`,
    count: events.length,
    data: {
      counts,
      pendingAttention: allEvents
        .filter((e) => e.status === 'DELIVERED_ACK_LOST' || e.status === 'FAILED')
        .slice(0, 20)
        .map((e) => ({
          eventId: e.eventId,
          eventType: e.eventType,
          sourceSystem: e.sourceSystem,
          targetSystem: e.targetSystem,
          status: e.status,
          voucherNo: e.voucherNo,
          attemptCount: e.attemptCount,
          ackMessage: e.ackMessage,
        })),
      events: events.slice(0, 20).map((e) => ({
        eventId: e.eventId,
        eventType: e.eventType,
        sourceSystem: e.sourceSystem,
        targetSystem: e.targetSystem,
        status: e.status,
        voucherNo: e.voucherNo,
        attemptCount: e.attemptCount,
      })),
    },
  };
}
