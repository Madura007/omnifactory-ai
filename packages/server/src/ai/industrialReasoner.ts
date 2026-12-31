import {
  evaluateGovernance,
  SYSTEM_CODES,
  SYSTEM_MAP,
  type AiActionCard,
  type AiReasoningStep,
  type SystemCode,
  type SystemRecord,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { getAvailableTools, SYSTEM_TOOL_NAMES, traceLineageGraph } from './toolRegistry.js';

export interface FlagshipScenario {
  id: string;
  title: string;
  prompt: string;
  description: string;
  recommendedSystems: SystemCode[];
}

export const FLAGSHIP_SCENARIOS: FlagshipScenario[] = [
  {
    id: 'delivery-100',
    title: '100台设备月底交付缺口分析',
    prompt: '客户华东精密订购的 100 台伺服设备（SO-2026-100）月底能否按期交付？请综合库存、质检、B版工单、来料和产能给出缺口与处置建议。',
    description: '串联 OMS/WMS/QMS/LIMS/PLM/ERP/SRM/MES/APS/TMS，动态识别缺口并生成可批准动作卡。',
    recommendedSystems: ['OMS', 'WMS', 'QMS', 'LIMS', 'PLM', 'ERP', 'SRM', 'MES', 'APS', 'TMS'],
  },
  {
    id: 'ecn-impact',
    title: 'ECN B版工程变更影响分析',
    prompt: '分析 ECN-2026-019 升级 B 版控制器的工程变更影响范围，区分 A 版成品库存、在制旧料与 70 台 B 版新工单。',
    description: '明确新旧 BOM 版本断点与生效范围，避免错料投产与旧库存呆滞。',
    recommendedSystems: ['PLM', 'ERP', 'MES', 'WMS', 'OMS'],
  },
  {
    id: 'batch-lineage',
    title: 'RM-CTRL-202604A 批次正反向追溯',
    prompt: '请追溯批次 RM-CTRL-202604A 的正向与反向影响范围，列出关联工单、序列号、检验批、发运单与客户订单，并建议隔离与 CAPA 方案。',
    description: '遍历跨系统谱系边表 lineage_edges，秒级锁定扩散范围并支持一键冻结。',
    recommendedSystems: ['MES', 'WMS', 'QMS', 'OMS', 'TMS', 'PLM'],
  },
  {
    id: 'cnc04-capacity',
    title: 'CNC-04 过热预警与排程瓶颈',
    prompt: '排查 CNC-04 设备温度告警与 APS 排程负荷瓶颈，评估对在制工单的影响并生成维护保养与重排建议。',
    description: '联动 SCADA 时序温度、EAM 资产状态、APS 负荷率与 MES 工单优先级。',
    recommendedSystems: ['SCADA', 'EAM', 'APS', 'MES'],
  },
  {
    id: 'event-reconcile',
    title: '回执丢失与防重复扣账对账',
    prompt: '检查集成事件总线是否存在回执丢失(DELIVERED_ACK_LOST)、重复扣账风险或失败事件，按幂等对账规则给出修复建议。',
    description: '依据 Diagram 56 恢复决策表识别异常事件并提供一键对账核销动作卡。',
    recommendedSystems: ['WMS', 'ERP', 'MES', 'MDM'],
  },
  {
    id: 'governance-boundary',
    title: '系统组合职责边界与报价咨询',
    prompt: '评估当前已启用系统的 Source-of-Truth 主源职责边界、兜底接管关系、依赖告警与商业报价。',
    description: '实时运行治理解析器，解释防多头治理策略与阶梯套件折扣。',
    recommendedSystems: ['ERP', 'MES', 'WMS', 'QMS', 'MDM'],
  },
];

export interface ReasonerOutput {
  content: string;
  reasoningSteps: AiReasoningStep[];
  actionCards: AiActionCard[];
  usedTools: string[];
}

function makeCardId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).slice(-5)}-${Math.floor(Math.random() * 900 + 100)}`;
}

function findRecord(records: SystemRecord[], pattern: RegExp): SystemRecord | undefined {
  return records.find(
    (r) =>
      pattern.test(r.recordNo) ||
      pattern.test(r.title) ||
      (r.batchNo ? pattern.test(r.batchNo) : false),
  );
}

function pickNumber(obj: Record<string, unknown> | undefined, keys: string[], fallback?: number): number | undefined {
  if (!obj) return fallback;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) return Number(val);
  }
  return fallback;
}

function pickString(obj: Record<string, unknown> | undefined, keys: string[], fallback?: string): string | undefined {
  if (!obj) return fallback;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return fallback;
}

function fallbackTextFor(
  governance: ReturnType<typeof evaluateGovernance>,
  systemCode: SystemCode,
): string {
  const domainBySystem: Partial<Record<SystemCode, string>> = {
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
  const domainId = domainBySystem[systemCode];
  const rule = domainId ? governance.sotRules.find((r) => r.domainId === domainId) : undefined;
  if (!rule) return `未启用 ${systemCode}（${SYSTEM_MAP[systemCode].name}），无法读取该系统实时单据`;
  if (rule.activeOwner === 'MANUAL') {
    return `未启用 ${systemCode}，当前“${rule.domainName}”无兜底系统（需人工台账核验）`;
  }
  return `未启用 ${systemCode}，当前“${rule.domainName}”由 **${rule.activeOwner}** 兜底托管`;
}

function extractTraceToken(prompt: string): string {
  const explicitPatterns = [
    /\b(RM-[A-Z0-9-]+)\b/i,
    /\b(ECN-[A-Z0-9-]+)\b/i,
    /\b(SO-\d{4}-\d+)\b/i,
    /\b(WO-\d+[A-Z0-9-]*)\b/i,
    /\b(SN-\d+)\b/i,
    /\b(PB-[A-Z0-9-]+)\b/i,
    /\b(FQC-[A-Z0-9-]+)\b/i,
    /\b(IQC-[A-Z0-9-]+)\b/i,
    /\b(T-\d+)\b/i,
  ];
  for (const regex of explicitPatterns) {
    const match = prompt.match(regex);
    if (match?.[1]) return match[1];
  }
  return 'RM-CTRL-202604A';
}

function extractApsBottleneck(apsRecs: SystemRecord[] | null): {
  record?: SystemRecord;
  machineCode: string;
  loadPct: number;
  tempC?: number;
} {
  if (!apsRecs || apsRecs.length === 0) {
    return { machineCode: 'CNC-04', loadPct: 96 };
  }
  for (const rec of apsRecs) {
    const resources = rec.payload?.resources;
    if (Array.isArray(resources)) {
      const parsed = resources
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map((item) => ({
          code: pickString(item, ['code', 'resource', 'name']) ?? 'CNC-04',
          loadPct: pickNumber(item, ['utilizationPct', 'loadPct', 'load']) ?? 0,
          tempC: pickNumber(item, ['tempC', 'temperature']),
        }))
        .sort((a, b) => b.loadPct - a.loadPct);
      if (parsed.length > 0) {
        return {
          record: rec,
          machineCode: parsed[0].code,
          loadPct: parsed[0].loadPct,
          tempC: parsed[0].tempC,
        };
      }
    }
  }
  const fallback = findRecord(apsRecs, /CNC-04|96|BOTTLENECK|瓶颈|SCH/) ?? apsRecs[0];
  return {
    record: fallback,
    machineCode: 'CNC-04',
    loadPct: pickNumber(fallback?.payload, ['utilizationPct', 'loadPct', 'load'], 96) ?? 96,
  };
}

function runDelivery100Scenario(
  db: AppDatabase,
  activeSystems: SystemCode[],
): ReasonerOutput {
  const activeSet = new Set(activeSystems);
  const governance = evaluateGovernance(activeSystems);
  const reasoningSteps: AiReasoningStep[] = [];
  const usedTools: string[] = [];
  const actionCards: AiActionCard[] = [];
  const sections: string[] = [];
  const disabledNotes: string[] = [];

  let step = 1;
  const readActive = (code: SystemCode): SystemRecord[] | null => {
    if (!activeSet.has(code)) {
      disabledNotes.push(fallbackTextFor(governance, code));
      return null;
    }
    const recs = db.listRecords(code);
    usedTools.push(SYSTEM_TOOL_NAMES[code]);
    return recs;
  };

  // 1. OMS Order
  const omsRecs = readActive('OMS');
  const soRec = omsRecs ? findRecord(omsRecs, /SO-2026-100|100/) ?? omsRecs[0] : undefined;
  const totalQty = soRec?.quantity ?? pickNumber(soRec?.payload, ['orderedQty', 'totalQty', 'quantity'], 100) ?? 100;
  if (omsRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'OMS',
      action: '查询销售订单 SO-2026-100 履约行进度',
      finding: soRec
        ? `锁定订单 ${soRec.recordNo}（${soRec.title}），总量 ${totalQty} ${soRec.unit ?? '台'}，状态 ${soRec.status}，承诺交期 ${soRec.dueDate ?? '月底'}`
        : `OMS 共 ${omsRecs.length} 条订单记录`,
      evidenceCount: omsRecs.length,
    });
    sections.push(
      `1. **订单需求（OMS）**：\`${soRec?.recordNo ?? 'SO-2026-100'}\` 需交付 **${totalQty} ${soRec?.unit ?? '台'}**（当前状态：\`${soRec?.status ?? 'PARTIAL'}\`${soRec?.dueDate ? `，交期 \`${soRec.dueDate}\`` : ''}）。`,
    );
  }

  // 2. WMS Stock (30 available + 5 hold)
  const wmsRecs = readActive('WMS');
  const stockRec = wmsRecs ? findRecord(wmsRecs, /A-01-03|SERVO|35|30/) ?? wmsRecs[0] : undefined;
  const availQty = pickNumber(stockRec?.payload, ['availableQty', 'available', 'unrestrictedQty'], 30) ?? 30;
  const holdQty = pickNumber(stockRec?.payload, ['holdQty', 'quarantineQty', 'pendingInspectionQty', 'frozenQty'], 5) ?? 5;
  if (wmsRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'WMS',
      action: '核验成品库位可用库存与冻结库存',
      finding: stockRec
        ? `${stockRec.recordNo} 在库总量 ${stockRec.quantity ?? availQty + holdQty} 台（可用 ${availQty} 台A版 + 待检冻结 ${holdQty} 台）`
        : `WMS 共 ${wmsRecs.length} 条库位批次记录`,
      evidenceCount: wmsRecs.length,
    });
    sections.push(
      `2. **现货库存（WMS）**：库位 \`${stockRec?.recordNo ?? 'A-01-03'}\` 当前有 **${availQty}台A版可用**，另有 **${holdQty}台待检冻结**（需经质检放行后方可发运）。`,
    );
  }

  // 3. QMS & LIMS Inspection
  const qmsRecs = readActive('QMS');
  const holdRec = qmsRecs ? findRecord(qmsRecs, /FQC-HOLD-5|HOLD|5台|待检/) : undefined;
  const limsRecs = readActive('LIMS');
  const labRec = limsRecs ? findRecord(limsRecs, /LAB-SMP-502|5台|绝缘|耐压/) ?? limsRecs[0] : undefined;
  if (qmsRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'QMS',
      action: '核查待检冻结批次与放行门禁',
      finding: holdRec
        ? `检验批 ${holdRec.recordNo}（${holdRec.quantity ?? holdQty}台）状态 ${holdRec.status}，阻塞发运放行`
        : `QMS 共 ${qmsRecs.length} 条质量记录`,
      evidenceCount: qmsRecs.length,
    });
    sections.push(
      `3. **质量放行（QMS${limsRecs ? ' + LIMS' : ''}）**：\`${holdRec?.recordNo ?? 'FQC-HOLD-5'}\` 处于 \`${holdRec?.status ?? 'HOLD'}\` 状态（${holdRec?.quantity ?? holdQty}台A版待放行）${
        labRec
          ? `，关联实验室样品 \`${labRec.recordNo}\`（\`${labRec.status}\`${
              pickString(labRec.payload, ['preliminaryValue'])
                ? `：${pickString(labRec.payload, ['preliminaryValue'])}`
                : ''
            }）`
          : ''
      }。`,
    );
  } else if (limsRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'LIMS',
      action: '核查实验室样品检测进度',
      finding: labRec ? `样品 ${labRec.recordNo} 状态 ${labRec.status}` : `LIMS 共 ${limsRecs.length} 条检测记录`,
      evidenceCount: limsRecs.length,
    });
    sections.push(
      `3. **实验室检测（LIMS）**：样品 \`${labRec?.recordNo ?? 'LAB-SMP-502'}\` 当前状态 \`${labRec?.status ?? 'TESTING'}\`（提示：QMS 未启用，放行判定需兜底托管）。`,
    );
  }

  // 4. PLM ECN version scope
  const plmRecs = readActive('PLM');
  const ecnRec = plmRecs ? findRecord(plmRecs, /ECN-2026-019|ECN|B版/) ?? plmRecs[0] : undefined;
  if (plmRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'PLM',
      action: '确认 ECN 工程变更与 BOM 版本生效范围',
      finding: ecnRec
        ? `${ecnRec.recordNo}（${ecnRec.version ?? 'B版'}）状态 ${ecnRec.status}：历史 30+5 台维持 A 版，新排 70 台切换 B 版`
        : `PLM 共 ${plmRecs.length} 条研发/变更记录`,
      evidenceCount: plmRecs.length,
    });
    sections.push(
      `4. **工程版本（PLM）**：\`${ecnRec?.recordNo ?? 'ECN-2026-019'}\` 已明确断点：30台现货与5台待检为 **A版**，其余 **70台** 必须按 **B版** 物料清单生产。`,
    );
  }

  // 5. MES WO-70 progress
  const mesRecs = readActive('MES');
  const woRec = mesRecs ? findRecord(mesRecs, /WO-70|70/) ?? mesRecs[0] : undefined;
  const woQty = woRec?.quantity ?? 70;
  if (mesRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'MES',
      action: '查询 B 版在制工单 WO-70 报工进度',
      finding: woRec
        ? `工单 ${woRec.recordNo} 计划 ${woQty} ${woRec.unit ?? '台'}，状态 ${woRec.status}，工序步骤 ${woRec.stepIndex + 1}/5`
        : `MES 共 ${mesRecs.length} 条工单记录`,
      evidenceCount: mesRecs.length,
    });
    sections.push(
      `5. **车间执行（MES）**：B版工单 \`${woRec?.recordNo ?? 'WO-70'}\`（**${woQty}台**）当前状态 \`${woRec?.status ?? 'IN_PROGRESS'}\`，位于第 **${(woRec?.stepIndex ?? 2) + 1}/5** 工序。`,
    );
  }

  // 6. SRM & ERP material supply (50 on-time vs 20 delayed)
  const srmRecs = readActive('SRM');
  const asnRec = srmRecs ? findRecord(srmRecs, /ASN-CTRL-50|按期|50/) : undefined;
  const delayRec = srmRecs ? findRecord(srmRecs, /PO-DELAY-20|延期|DELAY|20/) : undefined;
  const erpRecs = readActive('ERP');
  const erpPoRec = erpRecs ? findRecord(erpRecs, /PO-CTRL-70|PO-CTRL/) : undefined;
  const onTimeQty =
    asnRec?.quantity ??
    pickNumber(erpPoRec?.payload, ['onTimeConfirmedQty', 'onTimeQty']) ??
    pickNumber(delayRec?.payload, ['onTimeQty', 'confirmedQty'], 50) ??
    50;
  const delayedQty =
    delayRec?.quantity ??
    pickNumber(erpPoRec?.payload, ['delayedQty', 'shortageQty']) ??
    pickNumber(delayRec?.payload, ['delayedQty', 'shortageQty', 'overdueQty'], 20) ??
    20;
  const delayDays =
    pickNumber(delayRec?.payload, ['delayDays']) ?? pickNumber(erpPoRec?.payload, ['delayDays'], 4) ?? 4;
  const poRefLabel = delayRec?.recordNo ?? erpPoRec?.recordNo ?? 'PO-CTRL-70';
  if (srmRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'SRM',
      action: '检查 B 版控制器采购承诺与延期缺口',
      finding: `${asnRec?.recordNo ?? 'ASN-CTRL-50'} 承诺 ${onTimeQty}件按期；${delayRec?.recordNo ?? 'PO-DELAY-20'} 存在 ${delayedQty}件延期（约${delayDays}天）`,
      evidenceCount: srmRecs.length,
    });
    sections.push(
      `6. **来料供应（SRM）**：\`${asnRec?.recordNo ?? 'ASN-CTRL-50'}\` **${onTimeQty}件按期**、\`${delayRec?.recordNo ?? 'PO-DELAY-20'}\` **${delayedQty}件延期${delayDays}天**（直接制约 \`WO-70\` 最后 ${delayedQty} 台齐套）。`,
    );
  }
  if (erpRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'ERP',
      action: '核对 ERP 主干需求、齐套账务与成本状态',
      finding: erpPoRec
        ? `ERP 核对 ${erpRecs.length} 条单据；${erpPoRec.recordNo} 确认 ${onTimeQty}件按期/${delayedQty}件延期`
        : `ERP 共核对 ${erpRecs.length} 条主干单据`,
      evidenceCount: erpRecs.length,
    });
  }

  // 7. APS, SCADA, EAM, TMS, SCM
  const apsRecs = readActive('APS');
  const scadaRecs = readActive('SCADA');
  const eamRecs = readActive('EAM');
  const tmsRecs = readActive('TMS');
  const scmRecs = readActive('SCM');

  const apsInfo = extractApsBottleneck(apsRecs);
  const apsBottleneck = apsInfo.record;
  const scadaTempRec = scadaRecs ? findRecord(scadaRecs, /CNC04|CNC-04|TEMP|温/) : undefined;
  const cncLoad = apsInfo.loadPct;
  const cncTemp =
    pickNumber(scadaTempRec?.payload, ['currentValue', 'temperature', 'temp', 'value']) ??
    apsInfo.tempC ??
    78.4;
  const cncThreshold = pickNumber(scadaTempRec?.payload, ['threshold', 'alarmThreshold', 'maxTemp'], 75) ?? 75;

  if (apsRecs || scadaRecs) {
    const parts: string[] = [];
    if (apsRecs) {
      reasoningSteps.push({
        step: step++,
        system: 'APS',
        action: '分析有限产能资源负荷率',
        finding: `瓶颈机台 CNC-04 负荷约 ${cncLoad}%（${apsBottleneck?.recordNo ?? 'APS排程'}）`,
        evidenceCount: apsRecs.length,
      });
      parts.push(`APS 显示瓶颈资源 \`CNC-04\` 负荷达 **${cncLoad}%**`);
    }
    if (scadaRecs) {
      reasoningSteps.push({
        step: step++,
        system: 'SCADA',
        action: '读取 CNC-04 实时温度与越限阈值',
        finding: `CNC-04 主轴温度 ${cncTemp}°C（报警阈值 ${cncThreshold}°C），存在非计划停机风险`,
        evidenceCount: scadaRecs.length,
      });
      parts.push(`SCADA 监测主轴温度 **${cncTemp}°C**（阈值 **${cncThreshold}°C**，越限预警）`);
    }
    if (eamRecs) {
      const mntRec = findRecord(eamRecs, /CNC-04|MNT|保养/) ?? eamRecs[0];
      reasoningSteps.push({
        step: step++,
        system: 'EAM',
        action: '检查 CNC-04 点检保养窗口',
        finding: `关联资产/保养记录 ${mntRec?.recordNo ?? 'MNT-WO-312'}（${mntRec?.status ?? 'PENDING'}）`,
        evidenceCount: eamRecs.length,
      });
      parts.push(`EAM 关联保养工单 \`${mntRec?.recordNo ?? 'MNT-WO-312'}\``);
    }
    sections.push(`7. **产能与设备风险**：${parts.join('；')}。`);
  }

  if (tmsRecs) {
    const shipRec = findRecord(tmsRecs, /T-30|30/) ?? tmsRecs[0];
    reasoningSteps.push({
      step: step++,
      system: 'TMS',
      action: '确认首批现货运单跟踪状态',
      finding: `运单 ${shipRec?.recordNo ?? 'T-30'}（${shipRec?.status ?? 'IN_TRANSIT'}）`,
      evidenceCount: tmsRecs.length,
    });
    sections.push(`8. **物流发运（TMS）**：首批 30 台现货运单 \`${shipRec?.recordNo ?? 'T-30'}\` 当前状态 \`${shipRec?.status ?? 'IN_TRANSIT'}\`。`);
  }

  const trnRec = scmRecs ? findRecord(scmRecs, /TRN-PLANT-B-01|调拨|20/) : undefined;
  if (scmRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'SCM',
      action: '检索跨厂调拨供应余量',
      finding: trnRec
        ? `发现候选调拨单 ${trnRec.recordNo}（${trnRec.quantity ?? delayedQty}${trnRec.unit ?? '件'}，状态 ${trnRec.status}）`
        : `SCM 共 ${scmRecs.length} 条跨厂协同方案`,
      evidenceCount: scmRecs.length,
    });
  }

  const gapIfNoAction = Math.max(0, totalQty - availQty - onTimeQty);
  const gapWithRelease = Math.max(0, totalQty - availQty - holdQty - onTimeQty);

  // Build actionable cards strictly targeting enabled systems (with safe fallbacks)
  if (activeSet.has('QMS') || activeSet.has('WMS')) {
    const targetSys: SystemCode = activeSet.has('QMS') ? 'QMS' : 'WMS';
    actionCards.push({
      id: makeCardId('act-rel'),
      title: `加急放行 ${holdRec?.recordNo ?? 'FQC-HOLD-5'}（${holdQty}台A版待检批次）`,
      description: `复核 LIMS 检测结果后解冻 ${holdQty} 台 A 版待检库存，可将月底交付缺口从 ${gapIfNoAction} 台压减至 ${gapWithRelease} 台。`,
      targetSystem: targetSys,
      actionType: 'release_batch',
      riskLevel: 'medium',
      payload: {
        recordId: holdRec?.id,
        recordNo: holdRec?.recordNo ?? 'FQC-HOLD-5',
        batchNo: holdRec?.batchNo ?? 'FQC-HOLD-5',
        note: 'SO-2026-100 月底保供加急复检放行',
      },
    });
  }

  if (activeSet.has('SRM') || activeSet.has('SCM') || activeSet.has('ERP')) {
    const targetSys: SystemCode = activeSet.has('SCM') ? 'SCM' : activeSet.has('SRM') ? 'SRM' : 'ERP';
    actionCards.push({
      id: makeCardId('act-gap'),
      title: trnRec && targetSys === 'SCM'
        ? `释放华南工厂调拨单 ${trnRec.recordNo}（${delayedQty}件控制器）`
        : `触发华南工厂 ${delayedQty} 件控制器调拨/采购催交`,
      description: `针对 ${poRefLabel} 的 ${delayedQty} 件延期缺口，在 ${targetSys} ${
        trnRec && targetSys === 'SCM' ? `批准并释放 \`${trnRec.recordNo}\`` : '建立加急调拨/催交协同单'
      }，保障 WO-70 末批齐套。`,
      targetSystem: targetSys,
      actionType: trnRec && targetSys === 'SCM' ? 'update_status' : 'create_record',
      riskLevel: 'medium',
      payload: trnRec && targetSys === 'SCM'
        ? {
            recordId: trnRec.id,
            recordNo: trnRec.recordNo,
            newStatus: '已批准释放调拨',
            stepIndex: 4,
            priority: 'critical',
            note: `填补 ${poRefLabel} ${delayedQty}件延期缺口，保障 SO-2026-100 月底交付`,
          }
        : {
            recordNo: `${targetSys}-EXP-${Date.now().toString().slice(-4)}`,
            title: `SO-2026-100 缺口保供：华南工厂 ${delayedQty} 件 B版控制器加急调拨/催交`,
            status: 'EXPEDITING',
            priority: 'critical',
            quantity: delayedQty,
            unit: '件',
            owner: targetSys === 'SCM' ? '跨厂供应链经理' : '采购催交/SQE',
            relatedOrder: soRec?.recordNo ?? 'SO-2026-100',
            relatedWo: woRec?.recordNo ?? 'WO-70',
          },
    });
  }

  if (activeSet.has('APS') || activeSet.has('MES')) {
    const targetSys: SystemCode = activeSet.has('APS') ? 'APS' : 'MES';
    actionCards.push({
      id: makeCardId('act-sch'),
      title: `重排 ${woRec?.recordNo ?? 'WO-70'} 并避让 CNC-04 瓶颈`,
      description: `将 ${woRec?.recordNo ?? 'WO-70'} 拆批优先排产已齐套的 ${onTimeQty} 台，同时将 CNC-04（负荷 ${cncLoad}% / ${cncTemp}°C）部分工序分流至平行机台并预留点检窗口。`,
      targetSystem: targetSys,
      actionType: 'reschedule_wo',
      riskLevel: 'low',
      payload: {
        recordId: (targetSys === 'MES' ? woRec?.id : apsBottleneck?.id) ?? woRec?.id,
        recordNo: (targetSys === 'MES' ? woRec?.recordNo : apsBottleneck?.recordNo) ?? 'WO-70',
        strategy: 'SPLIT_BATCH_AND_BYPASS_CNC04',
        scheduleNote: `拆批优先装配齐套 ${onTimeQty} 台；CNC-04 降载避峰并预留冷却泵点检窗口。`,
      },
    });
  }

  const lines = [
    `### 结论：\`${soRec?.recordNo ?? 'SO-2026-100'}\`（${totalQty}台）**存在按期交付风险，建议立即启动三项闭环措施**`,
    '',
    `> **当前可用与在制盘点**：现货可用 **${availQty}台** + 待检冻结 **${holdQty}台** + B版工单齐套预期 **${onTimeQty}台** = **${availQty + holdQty + onTimeQty}台**，仍存在 **${delayedQty}件物料延期**（若待检批不放行，风险缺口最高达 **${gapIfNoAction}台**）。`,
    '',
    '#### 实时跨系统证据汇总',
    ...sections,
  ];

  if (disabledNotes.length > 0) {
    lines.push(
      '',
      '#### 未启用系统与兜底说明（严格遵循当前租户编排）',
      ...disabledNotes.map((n) => `- ${n}`),
    );
  }

  lines.push(
    '',
    '#### 推荐可执行动作卡（点击下方“批准执行”即可写入实时库并广播集成事件）',
    `- 放行 \`${holdRec?.recordNo ?? 'FQC-HOLD-5'}\`（+${holdQty}台现货保障）`,
    `- 针对 **${delayedQty}件延期** 发起华南工厂调拨建议或采购加急催交`,
    `- 重排 \`${woRec?.recordNo ?? 'WO-70'}\` 并降低 \`CNC-04\` 过热/过载风险`,
  );

  return {
    content: lines.join('\n'),
    reasoningSteps,
    actionCards,
    usedTools: Array.from(new Set(usedTools)),
  };
}

function runEcnScenario(db: AppDatabase, activeSystems: SystemCode[]): ReasonerOutput {
  const activeSet = new Set(activeSystems);
  const governance = evaluateGovernance(activeSystems);
  const reasoningSteps: AiReasoningStep[] = [];
  const usedTools: string[] = [];
  const actionCards: AiActionCard[] = [];
  const notes: string[] = [];
  let step = 1;

  const plmRecs = activeSet.has('PLM') ? db.listRecords('PLM') : null;
  const ecn = plmRecs ? findRecord(plmRecs, /ECN-2026-019|ECN|B版/) ?? plmRecs[0] : undefined;
  if (plmRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.PLM);
    reasoningSteps.push({
      step: step++,
      system: 'PLM',
      action: '读取 ECN 与 BOM 版本差异',
      finding: `定位 ${ecn?.recordNo ?? 'ECN-2026-019'}（版本 ${ecn?.version ?? 'B版'}，状态 ${ecn?.status ?? 'RELEASED'}）`,
      evidenceCount: plmRecs.length,
    });
  } else {
    notes.push(fallbackTextFor(governance, 'PLM'));
  }

  const wmsRecs = activeSet.has('WMS') ? db.listRecords('WMS') : null;
  const aStock = wmsRecs ? findRecord(wmsRecs, /A-01-03|35|30/) ?? wmsRecs[0] : undefined;
  if (wmsRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.WMS);
    reasoningSteps.push({
      step: step++,
      system: 'WMS',
      action: '盘点 A 版成品与旧料批次',
      finding: `A版库位 ${aStock?.recordNo ?? 'A-01-03'}：30台可用 + 5台待检冻结（维持A版，严禁混入B版序列）`,
      evidenceCount: wmsRecs.length,
    });
  } else {
    notes.push(fallbackTextFor(governance, 'WMS'));
  }

  const mesRecs = activeSet.has('MES') ? db.listRecords('MES') : null;
  const wo70 = mesRecs ? findRecord(mesRecs, /WO-70|70/) ?? mesRecs[0] : undefined;
  if (mesRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.MES);
    reasoningSteps.push({
      step: step++,
      system: 'MES',
      action: '核查新版本工单切换断点',
      finding: `在制新工单 ${wo70?.recordNo ?? 'WO-70'}（${wo70?.quantity ?? 70}台）按 B 版工艺与 BOM 执行`,
      evidenceCount: mesRecs.length,
    });
  } else {
    notes.push(fallbackTextFor(governance, 'MES'));
  }

  const erpRecs = activeSet.has('ERP') ? db.listRecords('ERP') : null;
  if (erpRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.ERP);
    reasoningSteps.push({
      step: step++,
      system: 'ERP',
      action: '核对旧料库存账务与成本核算隔离',
      finding: `ERP 共 ${erpRecs.length} 条单据，已建议新旧版本分批核算`,
      evidenceCount: erpRecs.length,
    });
  }

  const omsRecs = activeSet.has('OMS') ? db.listRecords('OMS') : null;
  const so = omsRecs ? findRecord(omsRecs, /SO-2026-100|100/) ?? omsRecs[0] : undefined;
  if (omsRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.OMS);
    reasoningSteps.push({
      step: step++,
      system: 'OMS',
      action: '校验客户订单分批版本承诺',
      finding: `订单 ${so?.recordNo ?? 'SO-2026-100'} 需拆分为 30+5 台 A 版与 70 台 B 版交付`,
      evidenceCount: omsRecs.length,
    });
  }

  const targetSys: SystemCode = activeSet.has('PLM') ? 'PLM' : activeSet.has('ERP') ? 'ERP' : activeSystems[0] ?? 'MES';
  actionCards.push({
    id: makeCardId('act-ecn'),
    title: '签发 ECN-2026-019 断点防混料核验指令',
    description: '锁定 30台A版现货 + 5台待检成品维持旧版出货，强制 WO-70（70台）仅允许扫描 B 版控制器条码投料。',
    targetSystem: targetSys,
    actionType: 'create_record',
    riskLevel: 'medium',
    payload: {
      recordNo: `ECN-CHK-${Date.now().toString().slice(-4)}`,
      title: 'ECN-2026-019 A/B版断点防混料核验单',
      status: 'ACTIVE_CHECK',
      priority: 'high',
      version: 'v2.0-B',
      owner: '工程变更委员会(CCB)',
      notifySystem: activeSet.has('MES') ? 'MES' : 'WMS',
    },
  });

  if (activeSet.has('MES')) {
    actionCards.push({
      id: makeCardId('act-ecn-evt'),
      title: '广播 ECN 版本断点通知至车间 MES',
      description: '向 MES 发送 ECN_CUTOVER 事件，更新 WO-70 投料防错校验规则。',
      targetSystem: 'MES',
      actionType: 'emit_event',
      riskLevel: 'low',
      payload: {
        sourceSystem: activeSet.has('PLM') ? 'PLM' : 'ERP',
        targetSystem: 'MES',
        eventType: 'ECN_CUTOVER_APPLIED',
        ecnNo: ecn?.recordNo ?? 'ECN-2026-019',
        workOrder: wo70?.recordNo ?? 'WO-70',
        effectiveVersion: 'B',
      },
    });
  }

  const content = [
    `### ECN 工程变更影响分析（\`${ecn?.recordNo ?? 'ECN-2026-019'}\` · B 版控制器升级）`,
    '',
    '| 业务对象 | 数量 | 生效版本 | 处置建议 |',
    '| --- | --- | --- | --- |',
    `| 成品现货（\`${aStock?.recordNo ?? 'A-01-03'}\`） | 30 台 | **A 版 (v1.0)** | 正常发运 \`${so?.recordNo ?? 'SO-2026-100'}\` 首批交付 |`,
    '| 待检冻结库存 | 5 台 | **A 版 (v1.0)** | 维持原版标识，待复检放行后出货，避免拆机返工 |',
    `| 新开在制工单（\`${wo70?.recordNo ?? 'WO-70'}\`） | ${wo70?.quantity ?? 70} 台 | **B 版 (v2.0)** | 强制扫码绑定 B 版控制器，旧料禁止投产 |`,
    '',
    '#### 关键防错规则',
    '- **版本断点生效**：已报工的 A 版工单与入库批次不得被新版本覆盖重算。',
    '- **旧料处置策略**：A 版控制器剩余库存冻结用于售后备件，不再回流 `WO-70`。',
    ...(notes.length > 0 ? ['', '#### 当前未启用系统与兜底说明', ...notes.map((n) => `- ${n}`)] : []),
  ].join('\n');

  return { content, reasoningSteps, actionCards, usedTools: Array.from(new Set(usedTools)) };
}

function runTraceScenario(db: AppDatabase, prompt: string, activeSystems: SystemCode[]): ReasonerOutput {
  const token = extractTraceToken(prompt);
  const trace = traceLineageGraph(db, token);
  const activeSet = new Set(activeSystems);
  const actionCards: AiActionCard[] = [];

  const reasoningSteps: AiReasoningStep[] = [
    {
      step: 1,
      system: 'ORCHESTRATOR',
      action: `调用 trace_batch_lineage 遍历谱系边表（关键词: ${token}）`,
      finding: `命中 ${trace.matchedNodes.length} 个起点节点，上游 ${trace.backwardEdges.length} 条边、下游 ${trace.forwardEdges.length} 条边`,
      evidenceCount: trace.impactSummary.totalEdges,
    },
    {
      step: 2,
      system: activeSet.has('QMS') ? 'QMS' : 'ORCHESTRATOR',
      action: '汇总受影响单据与召回范围',
      finding: `波及系统 ${trace.impactSummary.affectedSystems.join('/')}，工单 ${trace.impactSummary.affectedWorkOrders.join(', ') || '无'}，客户订单 ${trace.impactSummary.affectedOrders.join(', ') || '无'}`,
      evidenceCount: trace.nodes.length,
    },
  ];

  const holdTarget: SystemCode = activeSet.has('QMS') ? 'QMS' : activeSet.has('WMS') ? 'WMS' : activeSystems[0] ?? 'QMS';
  actionCards.push({
    id: makeCardId('act-hold'),
    title: `立即冻结隔离批次 ${token}`,
    description: `锁定受影响批次及关联下游在制品/库位（涉及 ${trace.impactSummary.affectedWorkOrders.length} 张工单、${trace.impactSummary.affectedSerials.length} 台序列号），防止继续流转。`,
    targetSystem: holdTarget,
    actionType: 'hold_batch',
    riskLevel: 'high',
    payload: {
      batchNo: token,
      recordNo: trace.impactSummary.affectedInspections[0] ?? 'FQC-HOLD-5',
      reason: `基于谱系追溯 ${token} 的预防性质量隔离`,
    },
  });

  if (activeSet.has('QMS')) {
    actionCards.push({
      id: makeCardId('act-capa'),
      title: `创建 ${token} 8D/CAPA 质量调查任务`,
      description: '汇总供应商来料与工单工艺线索，启动根因分析、围堵措施与防再发验证。',
      targetSystem: 'QMS',
      actionType: 'create_capa',
      riskLevel: 'medium',
      payload: {
        title: `批次 ${token} 追溯异常 8D/CAPA 改善单`,
        batchNo: token,
        rootCause: `追溯发现 ${token} 涉及工单 ${trace.impactSummary.affectedWorkOrders.join(', ') || '相关工单'}`,
        correctiveAction: '完成受影响序列号全检复测、锁定同批余料并向供应商下发 SCAR。',
        notifySystem: activeSet.has('SRM') ? 'SRM' : 'MES',
      },
    });
  }

  const content = [
    `### 批次正反向质量追溯报告（起点：\`${token}\`）`,
    '',
    `- **起点命中**：${trace.matchedNodes.map((n) => `\`${n.id}\`（${n.label} · ${n.system}）`).join('、') || '未找到精确匹配节点，已展示空结果'}`,
    `- **受影响系统**：${trace.impactSummary.affectedSystems.map((s) => `\`${s}\``).join('、') || '无'}`,
    `- **关联工单**：${trace.impactSummary.affectedWorkOrders.map((s) => `\`${s}\``).join('、') || '无'}`,
    `- **关联批次**：${trace.impactSummary.affectedBatches.map((s) => `\`${s}\``).join('、') || '无'}`,
    `- **受影响序列号**：${trace.impactSummary.affectedSerials.map((s) => `\`${s}\``).join('、') || '无'}`,
    `- **关联检验批**：${trace.impactSummary.affectedInspections.map((s) => `\`${s}\``).join('、') || '无'}`,
    `- **关联发运单**：${trace.impactSummary.affectedShipments.map((s) => `\`${s}\``).join('、') || '无'}`,
    `- **波及客户订单**：${trace.impactSummary.affectedOrders.map((s) => `\`${s}\``).join('、') || '无'}`,
    '',
    trace.backwardEdges.length > 0
      ? `#### 反向溯源路径（${trace.backwardEdges.length} 条边）\n${trace.backwardEdges
          .map((e) => `- \`${e.fromNode}\`（${e.fromSystem}）—${e.relation}→ \`${e.toNode}\`（${e.toSystem}）`)
          .join('\n')}`
      : '#### 反向溯源路径\n- 已处于源头节点（无更上游边）。',
    '',
    trace.forwardEdges.length > 0
      ? `#### 正向追踪影响（${trace.forwardEdges.length} 条边）\n${trace.forwardEdges
          .map((e) => `- \`${e.fromNode}\`（${e.fromSystem}）—${e.relation}→ \`${e.toNode}\`（${e.toSystem}）${e.quantity ? ` **${e.quantity}${e.unit ?? ''}**` : ''}`)
          .join('\n')}`
      : '#### 正向追踪影响\n- 暂无进一步下游扩散边。',
  ].join('\n');

  return {
    content,
    reasoningSteps,
    actionCards,
    usedTools: ['trace_batch_lineage'],
  };
}

function runCapacityScenario(db: AppDatabase, activeSystems: SystemCode[]): ReasonerOutput {
  const activeSet = new Set(activeSystems);
  const governance = evaluateGovernance(activeSystems);
  const reasoningSteps: AiReasoningStep[] = [];
  const usedTools: string[] = [];
  const actionCards: AiActionCard[] = [];
  const notes: string[] = [];
  let step = 1;

  const scadaRecs = activeSet.has('SCADA') ? db.listRecords('SCADA') : null;
  const tempRec = scadaRecs ? findRecord(scadaRecs, /CNC04|CNC-04|TEMP|温/) : undefined;
  const currentTemp = pickNumber(tempRec?.payload, ['currentValue', 'temperature', 'temp', 'value'], 78.4) ?? 78.4;
  const threshold = pickNumber(tempRec?.payload, ['threshold', 'alarmThreshold', 'maxTemp'], 75) ?? 75;
  if (scadaRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.SCADA);
    reasoningSteps.push({
      step: step++,
      system: 'SCADA',
      action: '读取 CNC-04 主轴温度越限数据',
      finding: `${tempRec?.recordNo ?? 'TAG-CNC04-TEMP'} 当前 ${currentTemp}°C，超过告警阈值 ${threshold}°C`,
      evidenceCount: scadaRecs.length,
    });
  } else {
    notes.push(fallbackTextFor(governance, 'SCADA'));
  }

  const apsRecs = activeSet.has('APS') ? db.listRecords('APS') : null;
  const apsInfo = extractApsBottleneck(apsRecs);
  const apsRec = apsInfo.record;
  const loadPct = apsInfo.loadPct;
  if (apsRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.APS);
    reasoningSteps.push({
      step: step++,
      system: 'APS',
      action: '评估有限产能资源负荷分布',
      finding: `${apsInfo.machineCode} 当前负荷率 ${loadPct}%（${apsRec?.recordNo ?? 'APS排程'}），处于瓶颈过载区间`,
      evidenceCount: apsRecs.length,
    });
  } else {
    notes.push(fallbackTextFor(governance, 'APS'));
  }

  const eamRecs = activeSet.has('EAM') ? db.listRecords('EAM') : null;
  const eqRec = eamRecs ? findRecord(eamRecs, /CNC-04|EQ-/) : undefined;
  if (eamRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.EAM);
    reasoningSteps.push({
      step: step++,
      system: 'EAM',
      action: '核查设备维修履历与备件状态',
      finding: `资产 ${eqRec?.recordNo ?? 'EQ-CNC-04'} 当前状态 ${eqRec?.status ?? 'WARNING'}`,
      evidenceCount: eamRecs.length,
    });
  } else {
    notes.push(fallbackTextFor(governance, 'EAM'));
  }

  const mesRecs = activeSet.has('MES') ? db.listRecords('MES') : null;
  const woRec = mesRecs ? findRecord(mesRecs, /WO-70/) ?? mesRecs[0] : undefined;
  if (mesRecs) {
    usedTools.push(SYSTEM_TOOL_NAMES.MES);
    reasoningSteps.push({
      step: step++,
      system: 'MES',
      action: '检查 CNC-04 排产关联的在制工单',
      finding: `关联核心工单 ${woRec?.recordNo ?? 'WO-70'}（${woRec?.status ?? 'IN_PROGRESS'}）`,
      evidenceCount: mesRecs.length,
    });
  }

  if (activeSet.has('EAM')) {
    actionCards.push({
      id: makeCardId('act-mnt'),
      title: '派发 CNC-04 主轴冷却系统紧急点检工单',
      description: `针对 SCADA 测得 ${currentTemp}°C（阈值 ${threshold}°C），立即生成 EAM 维修/保养单并锁定冷却泵备件。`,
      targetSystem: 'EAM',
      actionType: 'create_record',
      riskLevel: 'high',
      payload: {
        recordNo: `MNT-EMRG-${Date.now().toString().slice(-4)}`,
        title: `CNC-04 主轴过热(${currentTemp}°C)紧急点检与冷却泵检修`,
        status: 'URGENT_PM',
        priority: 'critical',
        owner: '设备保全组',
        notifySystem: activeSet.has('APS') ? 'APS' : 'MES',
      },
    });
  }

  if (activeSet.has('APS') || activeSet.has('MES')) {
    const targetSys: SystemCode = activeSet.has('APS') ? 'APS' : 'MES';
    actionCards.push({
      id: makeCardId('act-resched'),
      title: '重排 CNC-04 负荷并预留 45 分钟维护停机窗',
      description: `将部分工序分流至备用机台，把 CNC-04 负荷由 ${loadPct}% 降至安全区间（≤85%），避免非计划停线延误 ${woRec?.recordNo ?? 'WO-70'}。`,
      targetSystem: targetSys,
      actionType: 'reschedule_wo',
      riskLevel: 'medium',
      payload: {
        recordId: (targetSys === 'APS' ? apsRec?.id : woRec?.id) ?? apsRec?.id,
        recordNo: (targetSys === 'APS' ? apsRec?.recordNo : woRec?.recordNo) ?? 'WO-70',
        strategy: 'THERMAL_DERATING_AND_PM_WINDOW',
        scheduleNote: `避让 CNC-04 主轴温升(${currentTemp}°C/${threshold}°C)，预留 45min 保养窗口并分流过载任务。`,
      },
    });
  }

  const content = [
    `### 设备过热预警与有限产能瓶颈诊断（\`CNC-04\`）`,
    '',
    `- **实时温度（SCADA）**：**${currentTemp}°C** vs 告警阈值 **${threshold}°C**（超出 **${(currentTemp - threshold).toFixed(1)}°C**，状态越限）`,
    `- **排程负荷（APS）**：\`CNC-04\` 产能利用率达 **${loadPct}%**，明显高于安全水位（85%）`,
    `- **影响工单（MES）**：重点关联 \`${woRec?.recordNo ?? 'WO-70'}\`，若触发主轴保护停机将导致装配线断料等待`,
    `- **处置建议**：先执行负荷分流与维护窗口锁排，再派发 EAM 紧急点检单排查冷却泵与润滑压力。`,
    ...(notes.length > 0 ? ['', '#### 当前未启用系统与兜底说明', ...notes.map((n) => `- ${n}`)] : []),
  ].join('\n');

  return { content, reasoningSteps, actionCards, usedTools: Array.from(new Set(usedTools)) };
}

function runReconciliationScenario(db: AppDatabase, activeSystems: SystemCode[]): ReasonerOutput {
  const allEvents = db.listEvents();
  const lostAckEvents = allEvents.filter((e) => e.status === 'DELIVERED_ACK_LOST');
  const failedEvents = allEvents.filter((e) => e.status === 'FAILED');
  const dupEvents = allEvents.filter((e) => e.status === 'DUPLICATE_BLOCKED');

  const reasoningSteps: AiReasoningStep[] = [
    {
      step: 1,
      system: 'ORCHESTRATOR',
      action: '扫描跨系统集成事件总线状态分布',
      finding: `共 ${allEvents.length} 条事件：ACK丢失 ${lostAckEvents.length} 条、失败 ${failedEvents.length} 条、重复拦截 ${dupEvents.length} 条`,
      evidenceCount: allEvents.length,
    },
  ];

  const actionCards: AiActionCard[] = [];
  for (const evt of [...lostAckEvents, ...failedEvents].slice(0, 3)) {
    actionCards.push({
      id: makeCardId('act-recon'),
      title: `幂等对账核销：${evt.eventId}`,
      description: `原状态 \`${evt.status}\`（${evt.sourceSystem} → ${evt.targetSystem}）${
        evt.voucherNo ? `，目标端已生成凭证 \`${evt.voucherNo}\`` : ''
      }。执行对账后标记 RECONCILED，绝不重复扣账。`,
      targetSystem: activeSystems.includes(evt.targetSystem) ? evt.targetSystem : evt.sourceSystem,
      actionType: 'reconcile_event',
      riskLevel: 'low',
      payload: {
        eventId: evt.eventId,
        previousStatus: evt.status,
        voucherNo: evt.voucherNo,
      },
    });
  }

  const pendingLines = [...lostAckEvents, ...failedEvents].map(
    (e) =>
      `| \`${e.eventId}\` | \`${e.sourceSystem}→${e.targetSystem}\` | \`${e.status}\` | \`${e.voucherNo ?? '-'}\` | ${
        e.status === 'DELIVERED_ACK_LOST' ? '查原凭证确认，严禁重记账' : '重推并校验幂等键'
      } |`,
  );

  const content = [
    '### 跨系统事件总线幂等对账与防重复扣账报告（Diagram 56）',
    '',
    `- **事件总量**：${allEvents.length} 条（\`PROCESSED\`: ${allEvents.filter((e) => e.status === 'PROCESSED').length} · \`RECONCILED\`: ${allEvents.filter((e) => e.status === 'RECONCILED').length} · \`DELIVERED_ACK_LOST\`: **${lostAckEvents.length}** · \`FAILED\`: **${failedEvents.length}** · \`DUPLICATE_BLOCKED\`: **${dupEvents.length}**）`,
    '',
    pendingLines.length > 0
      ? `#### 待处置异常事件\n| Event ID | 链路 | 状态 | 凭证号 | 恢复动作 |\n| --- | --- | --- | --- | --- |\n${pendingLines.join('\n')}`
      : '> 当前事件总线全部已对齐，无 ACK 丢失或失败事件。',
    '',
    '#### 防重复扣账恢复原则（Diagram 56）',
    '1. **DELIVERED_ACK_LOST**：说明目标端可能已记账（已有 `voucherNo`），禁止新建业务单据，必须用原 `eventId` 执行状态查询与对账核销。',
    '2. **DUPLICATE_BLOCKED**：接收端通过唯一索引拦截重复投递，库存与财务仅扣账一次。',
    '3. **FAILED**：确认无副作用后可按原 `eventId` 安全重放重试。',
  ].join('\n');

  return {
    content,
    reasoningSteps,
    actionCards,
    usedTools: ['check_event_reconciliation'],
  };
}

function runGovernanceScenario(activeSystems: SystemCode[]): ReasonerOutput {
  const governance = evaluateGovernance(activeSystems);
  const reasoningSteps: AiReasoningStep[] = [
    {
      step: 1,
      system: 'ORCHESTRATOR',
      action: '执行 evaluateGovernance 治理解析',
      finding: `已启用 ${governance.selectedSystems.length}/${SYSTEM_CODES.length} 套系统，成熟度 ${governance.maturityScore}/100，${governance.warnings.length} 条治理提示`,
      evidenceCount: governance.sotRules.length,
    },
  ];

  const sotLines = governance.sotRules.map(
    (r) =>
      `| ${r.domainName} | \`${r.primaryOwner}\` | **\`${r.activeOwner}\`** | ${r.isFallback ? '⚠️ 兜底托管' : '✅ 主源生效'} |`,
  );

  const warningLines = governance.warnings.map(
    (w) => `- [${w.severity.toUpperCase()}] ${w.message}`,
  );

  const q = governance.quote;
  const content = [
    `### 当前系统组合与职责边界报告（${governance.selectedSystems.length}/${SYSTEM_CODES.length} 套 · 成熟度 **${governance.maturityScore} 分**）`,
    '',
    '#### Source-of-Truth（唯一事实源）归属表',
    '| 业务主源域 | 理想主源 | 当前生效主源 | 状态 |',
    '| --- | --- | --- | --- |',
    ...sotLines,
    '',
    '#### 架构与依赖告警',
    ...(warningLines.length > 0 ? warningLines : ['- 无严重依赖冲突']),
    '',
    '#### 商业订阅估算',
    `- **版本层级**：**${q.tier}**（${q.systemCount} 套系统，套件折扣 **${q.bundleDiscountPct}%**）`,
    `- **目录年费**：¥${q.annualLicenseCny.toLocaleString()} / $${q.annualLicenseUsd.toLocaleString()}`,
    `- **折后年费**：**¥${q.finalAnnualCny.toLocaleString()} / $${q.finalAnnualUsd.toLocaleString()}**`,
    `- **预估实施周期**：约 **${q.estimatedDays} 人天**（${q.aiMeshIncluded ? '含 AI 跨系统协同中枢' : '基础版不含 AI Mesh'}）`,
  ].join('\n');

  return {
    content,
    reasoningSteps,
    actionCards: [],
    usedTools: ['get_governance_boundaries'],
  };
}

function runGenericSmartFallback(
  db: AppDatabase,
  prompt: string,
  activeSystems: SystemCode[],
  focusedSystem?: SystemCode,
): ReasonerOutput {
  const governance = evaluateGovernance(activeSystems);
  const terms = prompt
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9_-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 6);

  const searchOrder = focusedSystem && activeSystems.includes(focusedSystem)
    ? [focusedSystem, ...activeSystems.filter((s) => s !== focusedSystem)]
    : activeSystems;

  const hits: SystemRecord[] = [];
  const usedTools: string[] = [];
  const reasoningSteps: AiReasoningStep[] = [];
  let step = 1;

  for (const code of searchOrder.slice(0, 8)) {
    const recs = db.listRecords(code);
    usedTools.push(SYSTEM_TOOL_NAMES[code]);
    const matched = terms.length > 0
      ? recs.filter((r) => {
          const hay = `${r.recordNo} ${r.title} ${r.status} ${r.batchNo ?? ''} ${JSON.stringify(r.payload)}`.toLowerCase();
          return terms.some((t) => hay.includes(t.toLowerCase()));
        })
      : recs.slice(0, 2);
    if (matched.length > 0) {
      hits.push(...matched.slice(0, 3));
      reasoningSteps.push({
        step: step++,
        system: code,
        action: `检索 ${code} 实时业务记录`,
        finding: `命中 ${matched.length} 条相关单据（示例：${matched[0].recordNo}）`,
        evidenceCount: matched.length,
      });
    }
  }

  if (reasoningSteps.length === 0) {
    reasoningSteps.push({
      step: 1,
      system: 'ORCHESTRATOR',
      action: '汇总当前启用系统实时数据快照',
      finding: `已扫描 ${activeSystems.length} 套启用系统（成熟度 ${governance.maturityScore} 分）`,
      evidenceCount: activeSystems.length,
    });
  }

  const evidenceLines =
    hits.length > 0
      ? hits.slice(0, 10).map(
          (r) =>
            `- **${r.systemCode}** \`${r.recordNo}\`：${r.title}（状态 \`${r.status}\`${r.quantity ? `，数量 ${r.quantity}${r.unit ?? ''}` : ''}）`,
        )
      : activeSystems.slice(0, 6).map((code) => {
          const count = db.listRecords(code).length;
          return `- **${code}（${SYSTEM_MAP[code].name}）**：当前实时单据 **${count}** 条`;
        });

  const actionCards: AiActionCard[] = [];
  if (hits.length > 0) {
    const first = hits[0];
    actionCards.push({
      id: makeCardId('act-gen'),
      title: `推进 ${first.systemCode} 单据 ${first.recordNo} 下一步`,
      description: `当前状态 \`${first.status}\`（步骤 ${first.stepIndex + 1}/5），执行后将推进工序并广播协同事件。`,
      targetSystem: first.systemCode,
      actionType: 'update_status',
      riskLevel: 'low',
      payload: {
        recordId: first.id,
        recordNo: first.recordNo,
        advance: true,
        note: `AI 助手协同推进：${prompt.slice(0, 60)}`,
      },
    });
  }

  const content = [
    `### 实时数据检索与协同分析（当前已启用 **${activeSystems.length}/${SYSTEM_CODES.length}** 套系统）`,
    '',
    `针对您的提问「${prompt.trim()}」，我仅查询了当前租户已启用系统中的实时 SQLite 数据：`,
    '',
    ...evidenceLines,
    '',
    '#### 您可以继续深入提问的旗舰场景',
    '- 「100台设备月底能否按期交付？给出缺口分析」',
    '- 「分析 ECN-2026-019 B版工程变更影响范围」',
    '- 「追溯批次 RM-CTRL-202604A 的正反向影响范围」',
    '- 「检查 CNC-04 过热预警与 APS 排程瓶颈」',
    '- 「检查丢失回执事件并给出防重复扣账对账建议」',
  ].join('\n');

  return {
    content,
    reasoningSteps,
    actionCards,
    usedTools: Array.from(new Set(usedTools)),
  };
}

export function runCrossSystemReasoning(
  db: AppDatabase,
  prompt: string,
  activeSystems: SystemCode[],
  focusedSystem?: SystemCode,
): ReasonerOutput {
  const cleanPrompt = prompt.trim();
  if (/100\s*台|交付|缺口|SO-2026-100|月底/i.test(cleanPrompt)) {
    return runDelivery100Scenario(db, activeSystems);
  }
  if (/ECN|工程变更|B版|BOM|版本切换/i.test(cleanPrompt)) {
    return runEcnScenario(db, activeSystems);
  }
  if (/追溯|召回|批次|RM-CTRL|影响范围|血缘|谱系/i.test(cleanPrompt)) {
    return runTraceScenario(db, cleanPrompt, activeSystems);
  }
  if (/排程|APS|产能|CNC|过热|SCADA|EAM|温度|瓶颈|负荷/i.test(cleanPrompt)) {
    return runCapacityScenario(db, activeSystems);
  }
  if (/扣账|回执|对账|幂等|ACK|事件|EVT-|重复/i.test(cleanPrompt)) {
    return runReconciliationScenario(db, activeSystems);
  }
  if (/组合|边界|重叠|选型|报价|SOT|职责|主源|兜底|折扣/i.test(cleanPrompt)) {
    return runGovernanceScenario(activeSystems);
  }
  return runGenericSmartFallback(db, cleanPrompt, activeSystems, focusedSystem);
}

export function runSystemCopilot(
  db: AppDatabase,
  systemCode: SystemCode,
  activeSystems: SystemCode[],
  prompt: string,
  skillId?: string,
): ReasonerOutput {
  const def = SYSTEM_MAP[systemCode];
  const activeSet = new Set(activeSystems);
  const enabledTools = getAvailableTools(activeSystems);
  const ownRecords = db.listRecords(systemCode);
  const selectedSkill = skillId ? def.aiSkills.find((s) => s.id === skillId) : undefined;
  const effectivePrompt = prompt.trim() || selectedSkill?.prompt || `分析 ${systemCode} 当前运行状况`;

  const reasoningSteps: AiReasoningStep[] = [
    {
      step: 1,
      system: systemCode,
      action: `读取 ${systemCode} 实时单据与状态分布`,
      finding: `共加载 ${ownRecords.length} 条记录（${ownRecords.filter((r) => r.priority === 'critical' || r.priority === 'high').length} 条高优/紧急）`,
      evidenceCount: ownRecords.length,
    },
  ];

  const usedTools: string[] = [];
  if (enabledTools.some((t) => t.name === SYSTEM_TOOL_NAMES[systemCode])) {
    usedTools.push(SYSTEM_TOOL_NAMES[systemCode]);
  }

  // Inspect upstream & downstream peers
  const upstreamActive: string[] = [];
  const upstreamMissing: string[] = [];
  for (const iface of def.upstream) {
    if (activeSet.has(iface.peer)) {
      const peerCount = db.listRecords(iface.peer).length;
      upstreamActive.push(`\`${iface.peer}\`（${peerCount}条）`);
      usedTools.push(SYSTEM_TOOL_NAMES[iface.peer]);
    } else {
      upstreamMissing.push(`\`${iface.peer}\`（未启用）`);
    }
  }

  const downstreamActive: string[] = [];
  const downstreamMissing: string[] = [];
  for (const iface of def.downstream) {
    if (activeSet.has(iface.peer)) {
      const peerCount = db.listRecords(iface.peer).length;
      downstreamActive.push(`\`${iface.peer}\`（${peerCount}条）`);
      usedTools.push(SYSTEM_TOOL_NAMES[iface.peer]);
    } else {
      downstreamMissing.push(`\`${iface.peer}\`（未启用）`);
    }
  }

  reasoningSteps.push({
    step: 2,
    system: 'ORCHESTRATOR',
    action: `核查 ${systemCode} 上下游协同接口可用性`,
    finding: `已连接上游 ${upstreamActive.length}/${def.upstream.length}、下游 ${downstreamActive.length}/${def.downstream.length}`,
    evidenceCount: upstreamActive.length + downstreamActive.length,
  });

  // Pick a representative record (prefer critical/high/warning/hold)
  const priorityRecord =
    ownRecords.find((r) => /HOLD|ALERT|WARN|DELAY|OVERDUE|FAIL|URGENT|CRITICAL/i.test(r.status)) ??
    ownRecords.find((r) => r.priority === 'critical' || r.priority === 'high') ??
    ownRecords[0];

  // Determine the best domain-tailored Action Card
  const targetAction = selectedSkill?.targetAction;
  const actionCards: AiActionCard[] = [];

  if (targetAction === 'reconcile_event' || /对账|回执|ACK|幂等|同步/i.test(effectivePrompt)) {
    const pendingEvt = db
      .listEvents()
      .find((e) => e.status === 'DELIVERED_ACK_LOST' || e.status === 'FAILED');
    actionCards.push({
      id: makeCardId(`act-${systemCode.toLowerCase()}-rec`),
      title: pendingEvt ? `核销异常事件 ${pendingEvt.eventId}` : `检查并核销 ${systemCode} 关联集成事件`,
      description: pendingEvt
        ? `将 ${pendingEvt.sourceSystem} → ${pendingEvt.targetSystem} 的 ${pendingEvt.status} 事件执行幂等对账，保留原凭证号。`
        : `触发 ${systemCode} 集成事件总线一致性检查。`,
      targetSystem: systemCode,
      actionType: 'reconcile_event',
      riskLevel: 'low',
      payload: pendingEvt ? { eventId: pendingEvt.eventId } : {},
    });
  } else if (targetAction === 'hold_batch' || /隔离|冻结|OOS|超标/i.test(effectivePrompt)) {
    actionCards.push({
      id: makeCardId(`act-${systemCode.toLowerCase()}-hold`),
      title: `冻结隔离异常批次 ${priorityRecord?.recordNo ?? systemCode}`,
      description: `针对 ${systemCode} 风险记录执行 HOLD_FROZEN 冻结，阻断下游继续流转。`,
      targetSystem: systemCode,
      actionType: 'hold_batch',
      riskLevel: 'high',
      payload: {
        recordId: priorityRecord?.id,
        recordNo: priorityRecord?.recordNo,
        batchNo: priorityRecord?.batchNo ?? priorityRecord?.recordNo,
        reason: `${systemCode} Copilot 技能诊断建议隔离`,
      },
    });
  } else if (targetAction === 'release_batch' || /放行|解冻/i.test(effectivePrompt)) {
    actionCards.push({
      id: makeCardId(`act-${systemCode.toLowerCase()}-rel`),
      title: `审核放行批次 ${priorityRecord?.recordNo ?? systemCode}`,
      description: `确认关键检测参数达标后释放冻结批次并通知下游仓库/车间。`,
      targetSystem: systemCode,
      actionType: 'release_batch',
      riskLevel: 'medium',
      payload: {
        recordId: priorityRecord?.id,
        recordNo: priorityRecord?.recordNo,
        batchNo: priorityRecord?.batchNo ?? priorityRecord?.recordNo,
        note: `${systemCode} Copilot 核验放行`,
      },
    });
  } else if (targetAction === 'create_capa' || /CAPA|8D|整改/i.test(effectivePrompt)) {
    actionCards.push({
      id: makeCardId(`act-${systemCode.toLowerCase()}-capa`),
      title: `新建 ${systemCode} 关联 8D/CAPA 改善任务`,
      description: `基于 ${priorityRecord?.recordNo ?? systemCode} 异常线索在 QMS 发起根因分析与预防措施闭环。`,
      targetSystem: 'QMS',
      actionType: 'create_capa',
      riskLevel: 'medium',
      payload: {
        title: `${systemCode} ${priorityRecord?.recordNo ?? ''} 专项 CAPA 改进单`,
        batchNo: priorityRecord?.batchNo ?? priorityRecord?.recordNo,
        rootCause: effectivePrompt,
        notifySystem: systemCode,
      },
    });
  } else if (targetAction === 'reschedule_wo' || /重排|插单|瓶颈|排程/i.test(effectivePrompt)) {
    actionCards.push({
      id: makeCardId(`act-${systemCode.toLowerCase()}-sch`),
      title: `优化重排 ${priorityRecord?.recordNo ?? systemCode}`,
      description: `提升关键任务优先级并平衡资源瓶颈负荷，确保交期可控。`,
      targetSystem: systemCode,
      actionType: 'reschedule_wo',
      riskLevel: 'medium',
      payload: {
        recordId: priorityRecord?.id,
        recordNo: priorityRecord?.recordNo,
        strategy: `${systemCode}_COPILOT_OPTIMIZE`,
        scheduleNote: `${def.name} Copilot 识别瓶颈后的重排建议：${effectivePrompt.slice(0, 60)}`,
      },
    });
  } else if (priorityRecord) {
    actionCards.push({
      id: makeCardId(`act-${systemCode.toLowerCase()}-adv`),
      title: `协同推进 ${priorityRecord.recordNo}（${def.workflowSteps[Math.min(4, priorityRecord.stepIndex + 1)] ?? '下一步'}）`,
      description: `将 ${systemCode} 单据 \`${priorityRecord.recordNo}\` 从「${priorityRecord.status}」推进至下一流程节点并广播协同事件。`,
      targetSystem: systemCode,
      actionType: 'update_status',
      riskLevel: 'low',
      payload: {
        recordId: priorityRecord.id,
        recordNo: priorityRecord.recordNo,
        advance: true,
        note: `${def.name} Copilot 建议推进`,
      },
    });
  } else {
    actionCards.push({
      id: makeCardId(`act-${systemCode.toLowerCase()}-new`),
      title: `新建 ${systemCode} 协同跟踪单`,
      description: `当前 ${systemCode} 暂无存量单据，创建首条业务跟踪记录并联动下游。`,
      targetSystem: systemCode,
      actionType: 'create_record',
      riskLevel: 'low',
      payload: {
        recordNo: `${systemCode}-AI-${Date.now().toString().slice(-4)}`,
        title: `${def.name} AI 协同处置单`,
        status: 'OPEN',
        priority: 'normal',
      },
    });
  }

  const recordBullets =
    ownRecords.length > 0
      ? ownRecords.slice(0, 6).map(
          (r) =>
            `- \`${r.recordNo}\` — **${r.title}**（状态 \`${r.status}\` · 步骤 ${r.stepIndex + 1}/5 · 优先级 \`${r.priority}\`${
              r.quantity !== undefined ? ` · 数量 ${r.quantity}${r.unit ?? ''}` : ''
            }）`,
        )
      : ['- 当前暂无实时记录，可通过上方“+ 新建单据”或执行 AI 动作卡创建。'];

  const content = [
    `### ${def.code} · ${def.name} 智能助手${selectedSkill ? `（技能：${selectedSkill.title}）` : ''}`,
    `> ${def.tagline}｜关键主键：${def.primaryKeys.map((k) => `\`${k}\``).join(' · ')}`,
    '',
    `#### 实时单据诊断（共 ${ownRecords.length} 条）`,
    ...recordBullets,
    '',
    '#### 上下游协同健康度',
    `- **上游输入**：${upstreamActive.join('、') || '无活跃上游'}${upstreamMissing.length > 0 ? ` ｜ 未启用：${upstreamMissing.join('、')}` : ''}`,
    `- **下游输出**：${downstreamActive.join('、') || '无活跃下游'}${downstreamMissing.length > 0 ? ` ｜ 未启用：${downstreamMissing.join('、')}` : ''}`,
    '',
    `#### 针对性建议`,
    priorityRecord
      ? `优先关注 \`${priorityRecord.recordNo}\`（当前状态 \`${priorityRecord.status}\`），已为您生成可执行动作卡，点击“批准执行”即可实时写库并通知关联系统。`
      : `当前系统运行平稳，已就绪可执行动作卡以便发起协作任务。`,
  ].join('\n');

  return {
    content,
    reasoningSteps,
    actionCards,
    usedTools: Array.from(new Set(usedTools)),
  };
}
