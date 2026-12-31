import { evaluateGovernance, type AiReasoningStep, type SystemCode } from '@omnifactory/shared';
import {
  fallbackNoteForSystem,
  SYSTEM_TOOL_NAME_MAP,
  type AnalyzerContext,
  type AnalyzerResult,
  type ProposedCardDraft,
} from './helpers.js';

export function analyzeEcn(ctx: AnalyzerContext): AnalyzerResult {
  const activeSet = new Set(ctx.activeSystems);
  const governance = evaluateGovernance(ctx.activeSystems);
  const reasoningSteps: AiReasoningStep[] = [];
  const usedTools: string[] = [];
  const proposedCards: ProposedCardDraft[] = [];
  const notes: string[] = [];
  let step = 1;

  const plmRecs = activeSet.has('PLM') ? ctx.listRecords('PLM') : null;
  const ecn = plmRecs
    ? plmRecs.find((r) => /ECN/i.test(r.recordNo) || /变更/.test(r.title)) ?? plmRecs[0]
    : undefined;
  const boms = plmRecs ? plmRecs.filter((r) => /BOM/i.test(r.recordNo)) : [];

  if (plmRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.PLM);
    reasoningSteps.push({
      step: step++,
      system: 'PLM',
      action: '读取工程变更单与多版本 BOM',
      finding: ecn
        ? `定位 ${ecn.recordNo}（版本 ${ecn.version ?? '-'}，状态 ${ecn.status}），共 ${boms.length} 份 BOM`
        : `PLM 当前暂无工程变更或 BOM 记录`,
      evidenceCount: plmRecs.length,
    });
  } else {
    notes.push(fallbackNoteForSystem(governance, 'PLM'));
  }

  const wmsRecs = activeSet.has('WMS') ? ctx.listRecords('WMS') : null;
  if (wmsRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.WMS);
    reasoningSteps.push({
      step: step++,
      system: 'WMS',
      action: '盘点受影响库存版本与冻结数量',
      finding: `WMS 共 ${wmsRecs.length} 条库存记录（含 ${wmsRecs.filter((r) => Boolean(r.version)).length} 条带版本标识库存）`,
      evidenceCount: wmsRecs.length,
    });
  } else {
    notes.push(fallbackNoteForSystem(governance, 'WMS'));
  }

  const mesRecs = activeSet.has('MES') ? ctx.listRecords('MES') : null;
  const versionedWos = mesRecs ? mesRecs.filter((r) => Boolean(r.version)) : [];
  const activeWo = mesRecs
    ? mesRecs.find((r) => !/完工|结案|CLOSED|DONE/i.test(r.status)) ?? mesRecs[0]
    : undefined;
  if (mesRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.MES);
    reasoningSteps.push({
      step: step++,
      system: 'MES',
      action: '核查在制工单版本切换断点',
      finding: activeWo
        ? `定位工单 ${activeWo.recordNo}（版本 ${activeWo.version ?? '-'}，状态 ${activeWo.status}）`
        : `MES 当前暂无在制工单`,
      evidenceCount: mesRecs.length,
    });
  } else {
    notes.push(fallbackNoteForSystem(governance, 'MES'));
  }

  const erpRecs = activeSet.has('ERP') ? ctx.listRecords('ERP') : null;
  if (erpRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.ERP);
    reasoningSteps.push({
      step: step++,
      system: 'ERP',
      action: '核对账务与成本版本隔离',
      finding: `ERP 共核查 ${erpRecs.length} 条计划/订单单据`,
      evidenceCount: erpRecs.length,
    });
  }

  const omsRecs = activeSet.has('OMS') ? ctx.listRecords('OMS') : null;
  if (omsRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.OMS);
    reasoningSteps.push({
      step: step,
      system: 'OMS',
      action: '校验销售订单分批交付版本承诺',
      finding: `OMS 共核查 ${omsRecs.length} 条销售订单`,
      evidenceCount: omsRecs.length,
    });
  }

  if (!ecn && boms.length === 0 && versionedWos.length === 0) {
    return {
      content: [
        '### 工程变更（ECN）影响分析：未查询到相关变更记录',
        '',
        '当前已启用系统中未检索到 ECN 工程变更单或带版本标识的 BOM/工单记录，请先在 PLM/MES 中创建或导入数据。',
        ...(notes.length > 0 ? ['', '#### 未启用系统说明', ...notes.map((n) => `- ${n}`)] : []),
      ].join('\n'),
      reasoningSteps,
      proposedCards: [],
      usedTools: Array.from(new Set(usedTools)),
    };
  }

  const tableRows: string[] = [];
  for (const b of boms) {
    tableRows.push(
      `| BOM \`${b.recordNo}\` | ${b.quantity ?? '-'}${b.unit ?? ''} | \`${b.version ?? '-'}\` | 状态 \`${b.status}\` |`,
    );
  }
  for (const r of (wmsRecs ?? []).filter((x) => Boolean(x.version)).slice(0, 4)) {
    tableRows.push(
      `| 库存 \`${r.recordNo}\` | ${r.quantity ?? '-'}${r.unit ?? ''} | \`${r.version ?? '-'}\` | 状态 \`${r.status}\` |`,
    );
  }
  for (const wo of versionedWos.slice(0, 4)) {
    tableRows.push(
      `| 工单 \`${wo.recordNo}\` | ${wo.quantity ?? '-'}${wo.unit ?? ''} | \`${wo.version ?? '-'}\` | 状态 \`${wo.status}\` |`,
    );
  }

  const targetSys: SystemCode | undefined =
    ecn && activeSet.has('PLM')
      ? 'PLM'
      : activeWo && activeSet.has('MES')
        ? 'MES'
        : undefined;
  const targetRec = ecn && activeSet.has('PLM') ? ecn : activeWo;

  if (targetSys && targetRec) {
    proposedCards.push({
      title: `核验并广播工程变更断点（${targetRec.recordNo}）`,
      description: `针对 \`${targetRec.recordNo}\`（版本 ${targetRec.version ?? '-'}）向车间及仓储广播版本断点防混料规则。`,
      targetSystem: targetSys,
      actionType: 'update_status',
      riskLevel: 'medium',
      payload: {
        recordId: targetRec.id,
        recordNo: targetRec.recordNo,
        newStatus: targetRec.status,
        note: `已完成 ECN 版本断点核验，新旧版本禁止混料投产`,
      },
    });
  }

  return {
    content: [
      `### 工程变更影响分析${ecn ? `（\`${ecn.recordNo}\` · \`${ecn.version ?? '-'}\`）` : ''}`,
      '',
      ecn ? `> **变更说明**：${ecn.title}（状态 \`${ecn.status}\`）` : '',
      tableRows.length > 0
        ? [
            '',
            '| 业务对象 | 数量 | 版本 | 当前状态 |',
            '| --- | --- | --- | --- |',
            ...tableRows,
          ].join('\n')
        : '',
      '',
      '#### 版本断点治理规则',
      '- 已报工的旧版本工单与入库成品批次保持原版本标识，禁止被新版本覆盖重算。',
      '- 新版本工单投料须按版本条码校验，避免新旧料混用。',
      ...(notes.length > 0 ? ['', '#### 当前未启用系统与兜底说明', ...notes.map((n) => `- ${n}`)] : []),
    ]
      .filter(Boolean)
      .join('\n'),
    reasoningSteps,
    proposedCards,
    usedTools: Array.from(new Set(usedTools)),
  };
}
