import type {
  CommercialQuote,
  GovernanceReport,
  GovernanceWarning,
  IntegrationLink,
  SotRule,
  SystemCode,
} from './types.js';
import { SYSTEM_MAP } from './systems.js';

export interface SotDomainDefinition {
  domainId: string;
  domainName: string;
  primaryOwner: SystemCode;
  fallbackOrder: SystemCode[];
  boundaryNote: string;
}

export const SOT_DOMAIN_DEFS: SotDomainDefinition[] = [
  {
    domainId: 'master_data',
    domainName: '主数据编码',
    primaryOwner: 'MDM',
    fallbackOrder: ['ERP', 'PLM'],
    boundaryNote: '物料、客商、设备与组织编码必须单点生成并版本化分发，严禁各系统私自建码。',
  },
  {
    domainId: 'bom_engineering',
    domainName: '产品BOM与工程版本',
    primaryOwner: 'PLM',
    fallbackOrder: ['ERP', 'MDM'],
    boundaryNote: '图纸、工艺版本与 ECN 生效范围以 PLM 为源，未部署时由 ERP 维护量产 BOM。',
  },
  {
    domainId: 'sales_order',
    domainName: '销售订单与履约',
    primaryOwner: 'OMS',
    fallbackOrder: ['CRM', 'ERP'],
    boundaryNote: '拆单分配与行级履约进度归属 OMS；未启用时由 CRM 或 ERP 承接承诺与跟踪。',
  },
  {
    domainId: 'finite_scheduling',
    domainName: '有限产能排程',
    primaryOwner: 'APS',
    fallbackOrder: ['ERP', 'MES'],
    boundaryNote: 'APS 负责多约束工序排程并冻结版本，未部署时退回 ERP 粗排或 MES 班组派工。',
  },
  {
    domainId: 'procurement',
    domainName: '采购与供应商承诺',
    primaryOwner: 'SRM',
    fallbackOrder: ['ERP', 'SCM'],
    boundaryNote: 'PO 协同、送货预约(ASN)与对账评分以 SRM 为准，缺失时退回 ERP 采购模块。',
  },
  {
    domainId: 'shopfloor_execution',
    domainName: '现场工单执行',
    primaryOwner: 'MES',
    fallbackOrder: ['ERP', 'SCADA'],
    boundaryNote: '工序派工、扫码投料与实绩报工以 MES 为唯一现场执行源。',
  },
  {
    domainId: 'inventory_location',
    domainName: '库位与批次库存',
    primaryOwner: 'WMS',
    fallbackOrder: ['ERP', 'WCS'],
    boundaryNote: '实物库位、条码与批次余额以 WMS 为准；ERP 仅保留汇总财务库存账。',
  },
  {
    domainId: 'quality_release',
    domainName: '质量判定与放行',
    primaryOwner: 'QMS',
    fallbackOrder: ['LIMS', 'MES', 'ERP'],
    boundaryNote: '批次能否放行/冻结仅由 QMS 裁决，LIMS 仅提供原始检测报告输入。',
  },
  {
    domainId: 'equipment_asset',
    domainName: '设备资产与点检',
    primaryOwner: 'EAM',
    fallbackOrder: ['MES', 'SCADA'],
    boundaryNote: '点检策略、维修履历与备件消耗以 EAM 为主源，维护窗口同步 APS。',
  },
  {
    domainId: 'transport_pod',
    domainName: '运输与签收回单',
    primaryOwner: 'TMS',
    fallbackOrder: ['WMS', 'OMS', 'ERP'],
    boundaryNote: '运单配载、在途节点、电子签收量与运费结算以 TMS 为唯一事实源。',
  },
];

export const ANTI_DOUBLE_POSTING_RULES: string[] = [
  '【幂等键强制】所有跨系统异步事件必须携带全局唯一 eventId（格式: {SOURCE}-{ENTITY}-{DOC}-{SEQ}），接收端写入前执行唯一索引去重，重复消息直接标记 DUPLICATE_BLOCKED。',
  '【单据与账务解耦】WMS 与 MES 负责物理批次与工序实绩，ERP 仅依据已汇总的过账事件生成记账凭证（voucherNo），禁止多系统同时向总账过账。',
  '【ACK 丢失可重入】发生 DELIVERED_ACK_LOST 时，禁止盲目新建业务单据，必须通过原 eventId 执行状态查询与幂等对账（Reconcile）。',
  '【主数据只写源头】除当前生效的 Source-of-Truth 主源系统外，其余系统对主数据编码与批次放行状态仅保有只读副本权限。',
  '【质量门禁单一裁决】未收到 QMS 放行判定前，WMS 与 MES 严禁将待检批次用于拣配发运或转入下道工序，LIMS 仅回传数值不得越权改判库位。',
  '【版本断点生效】ECN 工程变更与 APS 排程发布均以版本号 + 生效时间窗传递，旧版本已报工数据不得被新版本覆盖重算。',
];

interface CanonicalLinkDef {
  from: SystemCode;
  to: SystemCode;
  label: string;
  mode: IntegrationLink['mode'];
  fallbackFrom?: SystemCode[];
  fallbackTo?: SystemCode[];
  ownerNote?: string;
}

const INTEGRATION_CATALOG: CanonicalLinkDef[] = [
  {
    from: 'MDM',
    to: 'ERP',
    label: '黄金主数据分发',
    mode: 'async_event',
    fallbackFrom: ['PLM'],
    ownerNote: '统一物料/客商/组织编码',
  },
  { from: 'MDM', to: 'MES', label: '产线与物料编码', mode: 'async_event', fallbackFrom: ['ERP'] },
  { from: 'MDM', to: 'WMS', label: '条码与包装规格', mode: 'async_event', fallbackFrom: ['ERP'] },
  { from: 'PLM', to: 'ERP', label: '发布版 MBOM', mode: 'async_event' },
  {
    from: 'PLM',
    to: 'MES',
    label: 'SOP 与 ECN 生效范围',
    mode: 'async_event',
    fallbackFrom: ['ERP'],
  },
  { from: 'CRM', to: 'OMS', label: '成交订单移交', mode: 'async_event', fallbackTo: ['ERP'] },
  { from: 'CRM', to: 'SCM', label: '滚动销售预测', mode: 'batch_exchange', fallbackTo: ['ERP'] },
  { from: 'OMS', to: 'WMS', label: '发货波次分配', mode: 'async_event', fallbackFrom: ['ERP'] },
  { from: 'OMS', to: 'ERP', label: '核准订单与收入', mode: 'async_event', fallbackFrom: ['CRM'] },
  {
    from: 'SCM',
    to: 'APS',
    label: '跨厂配额与供货日',
    mode: 'batch_exchange',
    fallbackFrom: ['ERP'],
  },
  { from: 'ERP', to: 'APS', label: '工单需求与库存快照', mode: 'batch_exchange' },
  { from: 'APS', to: 'MES', label: '有限排程版本发布', mode: 'async_event', fallbackFrom: ['ERP'] },
  { from: 'APS', to: 'OMS', label: '动态 CTP 交期回算', mode: 'sync_query' },
  { from: 'ERP', to: 'SRM', label: '核准采购订单(PO)', mode: 'async_event' },
  { from: 'SRM', to: 'WMS', label: '预约送货单(ASN)', mode: 'async_event', fallbackFrom: ['ERP'] },
  {
    from: 'MES',
    to: 'ERP',
    label: '完工入库与工时反冲',
    mode: 'async_event',
    ownerNote: '单一过账汇总凭证',
  },
  {
    from: 'WMS',
    to: 'ERP',
    label: '库存变动过账凭证',
    mode: 'async_event',
    ownerNote: '幂等 eventId 防双记账',
  },
  { from: 'MES', to: 'WMS', label: '线边备料与完工移库', mode: 'async_event' },
  { from: 'WMS', to: 'WCS', label: '搬运任务指令与回执', mode: 'sync_query' },
  { from: 'WMS', to: 'QMS', label: '来料待检通知', mode: 'async_event', fallbackTo: ['ERP'] },
  { from: 'MES', to: 'QMS', label: '过程/完工报检', mode: 'async_event' },
  { from: 'LIMS', to: 'QMS', label: '检测报告(COA)回传', mode: 'async_event' },
  { from: 'QMS', to: 'WMS', label: '批次放行/冻结指令', mode: 'sync_query' },
  { from: 'QMS', to: 'SRM', label: '来料不良 SCAR 整改', mode: 'async_event', fallbackTo: ['ERP'] },
  { from: 'SCADA', to: 'MES', label: '实时节拍与工艺参数', mode: 'sync_query' },
  { from: 'SCADA', to: 'EAM', label: '设备告警触发维修', mode: 'async_event', fallbackTo: ['MES'] },
  { from: 'EAM', to: 'APS', label: '保养停机窗口约束', mode: 'batch_exchange' },
  { from: 'WMS', to: 'TMS', label: '装车清单与交接时间', mode: 'async_event' },
  { from: 'TMS', to: 'OMS', label: '在途节点与电子签收', mode: 'async_event', fallbackTo: ['ERP'] },
  { from: 'TMS', to: 'ERP', label: '运费结算凭证', mode: 'batch_exchange' },
];

export function getIntegrationCatalog(): CanonicalLinkDef[] {
  return INTEGRATION_CATALOG.map((item) => ({ ...item }));
}

export function calculateCommercialQuote(selected: SystemCode[]): CommercialQuote {
  const unique = Array.from(new Set(selected)).filter((code) => Boolean(SYSTEM_MAP[code]));
  const systemCount = unique.length;

  let annualLicenseCny = 0;
  let annualLicenseUsd = 0;
  let rawDays = 0;

  for (const code of unique) {
    const def = SYSTEM_MAP[code];
    annualLicenseCny += def.annualBasePriceCny;
    annualLicenseUsd += def.annualBasePriceUsd;
    rawDays += def.implementationDays;
  }

  let bundleDiscountPct = 0;
  let tier: CommercialQuote['tier'] = 'Starter';
  let aiMeshIncluded = false;

  if (systemCount >= 12) {
    bundleDiscountPct = 25;
    tier = 'Flagship';
    aiMeshIncluded = true;
  } else if (systemCount >= 7) {
    bundleDiscountPct = 18;
    tier = 'Enterprise';
    aiMeshIncluded = true;
  } else if (systemCount >= 4) {
    bundleDiscountPct = 10;
    tier = 'Growth';
    aiMeshIncluded = true;
  }

  const multiplier = (100 - bundleDiscountPct) / 100;
  const finalAnnualCny = Math.round(annualLicenseCny * multiplier);
  const finalAnnualUsd = Math.round(annualLicenseUsd * multiplier);

  // Parallel implementation wave synergy: core wave + overlapping secondary waves
  const estimatedDays =
    systemCount === 0
      ? 0
      : systemCount === 1
        ? rawDays
        : Math.round(rawDays * (systemCount >= 12 ? 0.36 : systemCount >= 7 ? 0.45 : 0.62));

  return {
    systemCount,
    annualLicenseCny,
    annualLicenseUsd,
    bundleDiscountPct,
    finalAnnualCny,
    finalAnnualUsd,
    aiMeshIncluded,
    estimatedDays,
    tier,
  };
}

export function evaluateGovernance(selected: SystemCode[]): GovernanceReport {
  const unique = Array.from(new Set(selected)).filter((code) => Boolean(SYSTEM_MAP[code]));
  const selectedSet = new Set<SystemCode>(unique);

  // 1. Evaluate 10 Source-of-Truth domains with dynamic fallback logic
  const sotRules: SotRule[] = SOT_DOMAIN_DEFS.map((domain) => {
    if (selectedSet.has(domain.primaryOwner)) {
      return {
        domainId: domain.domainId,
        domainName: domain.domainName,
        primaryOwner: domain.primaryOwner,
        fallbackOrder: [...domain.fallbackOrder],
        activeOwner: domain.primaryOwner,
        isFallback: false,
        boundaryNote: domain.boundaryNote,
      };
    }

    const fallback = domain.fallbackOrder.find((candidate) => selectedSet.has(candidate));
    if (fallback) {
      return {
        domainId: domain.domainId,
        domainName: domain.domainName,
        primaryOwner: domain.primaryOwner,
        fallbackOrder: [...domain.fallbackOrder],
        activeOwner: fallback,
        isFallback: true,
        boundaryNote: `${domain.boundaryNote}（当前未启用 ${domain.primaryOwner}，临时由 ${fallback} 兜底托管。）`,
      };
    }

    return {
      domainId: domain.domainId,
      domainName: domain.domainName,
      primaryOwner: domain.primaryOwner,
      fallbackOrder: [...domain.fallbackOrder],
      activeOwner: 'MANUAL',
      isFallback: true,
      boundaryNote: `${domain.boundaryNote}（当前无可用托管系统，需人工/离线表格维护。）`,
    };
  });

  // 2. Evaluate integration links (active / fallback / inactive)
  const links: IntegrationLink[] = INTEGRATION_CATALOG.map((def) => {
    const hasFrom = selectedSet.has(def.from);
    const hasTo = selectedSet.has(def.to);

    if (hasFrom && hasTo) {
      return {
        from: def.from,
        to: def.to,
        label: def.label,
        mode: def.mode,
        status: 'active',
        ownerNote: def.ownerNote,
      };
    }

    const altFrom = hasFrom ? def.from : def.fallbackFrom?.find((s) => selectedSet.has(s));
    const altTo = hasTo ? def.to : def.fallbackTo?.find((s) => selectedSet.has(s));

    if (altFrom && altTo && altFrom !== altTo) {
      return {
        from: altFrom,
        to: altTo,
        label: `${def.label}（兜底）`,
        mode: def.mode,
        status: 'fallback',
        ownerNote: `原路径 ${def.from} → ${def.to}，当前降级为 ${altFrom} → ${altTo}`,
      };
    }

    return {
      from: def.from,
      to: def.to,
      label: def.label,
      mode: def.mode,
      status: 'inactive',
      ownerNote: def.ownerNote,
    };
  });

  // 3. Governance dependency & architecture warnings
  const warnings: GovernanceWarning[] = [];

  if (unique.length === 0) {
    warnings.push({
      severity: 'critical',
      code: 'EMPTY_SELECTION',
      message: '尚未选择任何业务系统，至少需启用 ERP 或核心执行系统以构建治理视图。',
      recommendedSystems: ['ERP', 'MES', 'WMS', 'QMS'],
    });
  }

  if (selectedSet.has('WCS') && !selectedSet.has('WMS')) {
    warnings.push({
      severity: 'critical',
      code: 'WCS_WITHOUT_WMS',
      message:
        '已启用 WCS（仓储控制系统）但缺少 WMS（仓库管理系统），搬运设备将缺乏库位账务与指令来源。',
      recommendedSystems: ['WMS'],
    });
  }

  if (selectedSet.has('LIMS') && !selectedSet.has('QMS')) {
    warnings.push({
      severity: 'warning',
      code: 'LIMS_WITHOUT_QMS',
      message:
        '已启用 LIMS（实验室信息管理）但缺少 QMS（质量管理系统），检测报告无法自动驱动批次放行或冻结门禁。',
      recommendedSystems: ['QMS'],
    });
  }

  if (selectedSet.has('APS') && !selectedSet.has('MES')) {
    warnings.push({
      severity: 'warning',
      code: 'APS_WITHOUT_MES',
      message:
        '已启用 APS（高级计划排程）但缺少 MES（制造执行系统），排程缺乏工序报工实绩反馈，易出现“计划与执行脱节”。',
      recommendedSystems: ['MES'],
    });
  }

  if (selectedSet.has('SCADA') && !selectedSet.has('MES') && !selectedSet.has('EAM')) {
    warnings.push({
      severity: 'warning',
      code: 'SCADA_ISOLATED',
      message: 'SCADA 已启用但缺少 MES 与 EAM，实时告警与工艺参数无法形成生产停线或维修闭环。',
      recommendedSystems: ['MES', 'EAM'],
    });
  }

  if (selectedSet.has('OMS') && !selectedSet.has('WMS') && !selectedSet.has('ERP')) {
    warnings.push({
      severity: 'warning',
      code: 'OMS_WITHOUT_FULFILLMENT',
      message: '已启用 OMS（订单管理）但缺少 WMS 或 ERP，无法进行库存占用与发运履约闭环。',
      recommendedSystems: ['WMS', 'ERP'],
    });
  }

  if (selectedSet.has('TMS') && !selectedSet.has('WMS') && !selectedSet.has('OMS')) {
    warnings.push({
      severity: 'warning',
      code: 'TMS_WITHOUT_DISPATCH_SOURCE',
      message: '已启用 TMS（运输管理系统）但缺少 WMS 或 OMS，缺乏装车复核清单与发货指令上游。',
      recommendedSystems: ['WMS', 'OMS'],
    });
  }

  if (unique.length > 5 && !selectedSet.has('MDM')) {
    warnings.push({
      severity: 'warning',
      code: 'MISSING_MDM_MULTI_SYSTEM',
      message: `当前已组合 ${unique.length} 套系统但未启用 MDM（主数据管理），存在“一物多码”及字段定义不一致风险。`,
      recommendedSystems: ['MDM'],
    });
  }

  if (unique.length >= 3 && !selectedSet.has('ERP')) {
    warnings.push({
      severity: 'warning',
      code: 'MISSING_ERP_BACKBONE',
      message: '多系统组合建议启用 ERP 作为业财一体化与库存汇总过账主干。',
      recommendedSystems: ['ERP'],
    });
  }

  const fallbackDomains = sotRules.filter((r) => r.isFallback && r.activeOwner !== 'MANUAL');
  const manualDomains = sotRules.filter((r) => r.activeOwner === 'MANUAL');

  if (fallbackDomains.length > 0) {
    warnings.push({
      severity: 'info',
      code: 'FALLBACK_OWNERSHIP_ACTIVE',
      message: `有 ${fallbackDomains.length} 个主源域正在使用兜底系统托管（如 ${fallbackDomains
        .slice(0, 3)
        .map((d) => `${d.domainName}→${d.activeOwner}`)
        .join('、')}），后续演进时可按主源边界平滑切换。`,
      recommendedSystems: Array.from(new Set(fallbackDomains.map((d) => d.primaryOwner))),
    });
  }

  if (manualDomains.length > 0 && unique.length > 0) {
    warnings.push({
      severity: 'info',
      code: 'MANUAL_DOMAINS_PRESENT',
      message: `有 ${manualDomains.length} 个主源域当前无托管系统（需人工台账维护）：${manualDomains
        .map((d) => d.domainName)
        .join('、')}。`,
      recommendedSystems: Array.from(new Set(manualDomains.map((d) => d.primaryOwner))),
    });
  }

  // 4. Commercial quote
  const quote = calculateCommercialQuote(unique);

  // 5. Maturity score (0 - 100)
  const coverageScore = (unique.length / 16) * 45;
  const primaryOwnedCount = sotRules.filter((r) => !r.isFallback).length;
  const sotScore = (primaryOwnedCount / sotRules.length) * 35;
  const criticalCount = warnings.filter((w) => w.severity === 'critical').length;
  const warningCount = warnings.filter((w) => w.severity === 'warning').length;
  const hygieneScore =
    unique.length === 0 ? 0 : Math.max(0, 20 - criticalCount * 8 - warningCount * 3);
  const maturityScore = Math.min(100, Math.round(coverageScore + sotScore + hygieneScore));

  return {
    selectedSystems: unique,
    sotRules,
    links,
    warnings,
    antiDoublePostingRules: [...ANTI_DOUBLE_POSTING_RULES],
    quote,
    maturityScore,
  };
}
