import { evaluateGovernance, type AiReasoningStep, type SystemCode, type SystemRecord } from '@omnifactory/shared';
import {
  extractFirstNumber,
  extractHighestUtilizationResource,
  extractReferenceToken,
  fallbackNoteForSystem,
  findAlarmTelemetryRecord,
  isRiskStatus,
  matchRecordsByPromptTokens,
  pickNumber,
  pickString,
  SYSTEM_TOOL_NAME_MAP,
  type AnalyzerContext,
  type AnalyzerResult,
  type ProposedCardDraft,
} from './helpers.js';

export function analyzeDelivery(ctx: AnalyzerContext, prompt: string): AnalyzerResult {
  const activeSet = new Set(ctx.activeSystems);
  const governance = evaluateGovernance(ctx.activeSystems);
  const reasoningSteps: AiReasoningStep[] = [];
  const usedTools: string[] = [];
  const proposedCards: ProposedCardDraft[] = [];
  const sections: string[] = [];
  const disabledNotes: string[] = [];
  let step = 1;

  const read = (code: SystemCode): SystemRecord[] | null => {
    if (!activeSet.has(code)) {
      disabledNotes.push(fallbackNoteForSystem(governance, code));
      return null;
    }
    usedTools.push(SYSTEM_TOOL_NAME_MAP[code]);
    return ctx.listRecords(code);
  };

  const refToken = extractReferenceToken(prompt);
  const requestedQty = extractFirstNumber(prompt);

  // 1. OMS sales order demand
  const omsRecs = read('OMS');
  const openOrders = omsRecs
    ? omsRecs.filter((r) => !/完结|签收|CLOSED|DONE/i.test(r.status))
    : [];
  const primaryOrder = omsRecs
    ? (refToken
        ? omsRecs.find((r) => r.recordNo.toLowerCase().includes(refToken.toLowerCase()))
        : undefined) ??
      (requestedQty !== undefined
        ? omsRecs.find((r) => r.quantity === requestedQty)
        : undefined) ??
      openOrders.sort((a, b) => (b.priority === 'critical' ? 1 : 0) - (a.priority === 'critical' ? 1 : 0))[0] ??
      omsRecs[0]
    : undefined;

  const demandQty =
    primaryOrder?.quantity ??
    pickNumber(primaryOrder?.payload, ['orderedQty', 'totalQty', 'quantity']) ??
    0;
  const orderUnit = primaryOrder?.unit ?? '台';

  if (omsRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'OMS',
      action: '查询销售订单履约需求与缺口行',
      finding: primaryOrder
        ? `锁定订单 ${primaryOrder.recordNo}（${primaryOrder.title}），数量 ${demandQty}${orderUnit}，状态 ${primaryOrder.status}`
        : `当前 OMS 暂无在执行销售订单（共 ${omsRecs.length} 条）`,
      evidenceCount: omsRecs.length,
    });
    if (primaryOrder) {
      sections.push(
        `1. **订单需求（OMS）**：\`${primaryOrder.recordNo}\`（${primaryOrder.title}），需求总量 **${demandQty}${orderUnit}**，状态 \`${primaryOrder.status}\`${primaryOrder.dueDate ? `，交期 \`${primaryOrder.dueDate}\`` : ''}。`,
      );
    }
  }

  // 2. WMS inventory snapshot
  const wmsRecs = read('WMS');
  let availQty = 0;
  let holdQty = 0;
  let primaryStockRec: SystemRecord | undefined;
  if (wmsRecs && wmsRecs.length > 0) {
    primaryStockRec =
      wmsRecs.find((r) => pickNumber(r.payload, ['availableQty', 'holdQty']) !== undefined) ??
      wmsRecs[0];
    for (const r of wmsRecs) {
      const av = pickNumber(r.payload, ['availableQty', 'unrestrictedQty']);
      const hd = pickNumber(r.payload, ['holdQty', 'quarantineQty', 'frozenQty']);
      if (av !== undefined) availQty += av;
      if (hd !== undefined) holdQty += hd;
    }
    if (availQty === 0 && holdQty === 0) {
      availQty = primaryStockRec.quantity ?? 0;
    }
    reasoningSteps.push({
      step: step++,
      system: 'WMS',
      action: '汇总可用库存与冻结待检库存',
      finding: `共核查 ${wmsRecs.length} 条库位记录；聚合可用 ${availQty}、冻结待检 ${holdQty}（代表记录 ${primaryStockRec.recordNo}）`,
      evidenceCount: wmsRecs.length,
    });
    sections.push(
      `2. **库存水位（WMS）**：共检索 ${wmsRecs.length} 条库位记录，可用库存 **${availQty}**，待检冻结 **${holdQty}**（重点库位记录：\`${primaryStockRec.recordNo}\`${pickString(primaryStockRec.payload, ['binCode']) ? ` / 库位 \`${pickString(primaryStockRec.payload, ['binCode'])}\`` : ''}）。`,
    );
  }

  // 3. QMS / LIMS quality hold & lab progress
  const qmsRecs = read('QMS');
  const holdRecord = qmsRecs
    ? qmsRecs.find((r) => isRiskStatus(r.status) && /HOLD|冻结|待检/i.test(`${r.status} ${r.payload?.decision ?? ''}`))
    : undefined;
  const limsRecs = read('LIMS');
  const activeLabRec = limsRecs
    ? limsRecs.find((r) => !/签发|完成|APPROVED|DONE/i.test(r.status)) ?? limsRecs[0]
    : undefined;

  if (qmsRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'QMS',
      action: '核查待检冻结批次与质量放行门禁',
      finding: holdRecord
        ? `发现冻结检验批 ${holdRecord.recordNo}（${holdRecord.quantity ?? 0}${holdRecord.unit ?? ''}），状态 ${holdRecord.status}`
        : `QMS 共 ${qmsRecs.length} 条记录，当前无待检冻结批次`,
      evidenceCount: qmsRecs.length,
    });
    if (holdRecord) {
      const prelim = pickString(activeLabRec?.payload, ['preliminaryValue', 'preliminaryResult']);
      sections.push(
        `3. **质量门禁（QMS${limsRecs ? ' + LIMS' : ''}）**：\`${holdRecord.recordNo}\` 处于 \`${holdRecord.status}\`（**${holdRecord.quantity ?? 0}${holdRecord.unit ?? ''}**）${
          activeLabRec
            ? `；关联实验室样品 \`${activeLabRec.recordNo}\`（\`${activeLabRec.status}\`${prelim ? `：${prelim}` : ''}）`
            : ''
        }。`,
      );
    }
  } else if (limsRecs && activeLabRec) {
    reasoningSteps.push({
      step: step++,
      system: 'LIMS',
      action: '核查实验室样品检测进度',
      finding: `样品 ${activeLabRec.recordNo} 状态 ${activeLabRec.status}`,
      evidenceCount: limsRecs.length,
    });
    sections.push(
      `3. **实验室检测（LIMS）**：样品 \`${activeLabRec.recordNo}\` 状态 \`${activeLabRec.status}\`（QMS 未启用，放行判定需兜底托管）。`,
    );
  }

  // 4. PLM engineering version / ECN
  const plmRecs = read('PLM');
  const ecnRec = plmRecs
    ? plmRecs.find((r) => /ECN/i.test(r.recordNo) || /变更/.test(r.title)) ?? plmRecs[0]
    : undefined;
  if (plmRecs && ecnRec) {
    reasoningSteps.push({
      step: step++,
      system: 'PLM',
      action: '核验生效 BOM 与工程变更断点',
      finding: `定位工程记录 ${ecnRec.recordNo}（版本 ${ecnRec.version ?? '-'}，状态 ${ecnRec.status}）`,
      evidenceCount: plmRecs.length,
    });
    sections.push(
      `4. **工程版本（PLM）**：\`${ecnRec.recordNo}\`（\`${ecnRec.version ?? '-'}\`，状态 \`${ecnRec.status}\`）— ${ecnRec.title}。`,
    );
  }

  // 5. MES active work order
  const mesRecs = read('MES');
  const activeWo = mesRecs
    ? mesRecs
        .filter((r) => !/完工|结案|CLOSED|DONE/i.test(r.status))
        .sort((a, b) => (b.priority === 'critical' ? 1 : 0) - (a.priority === 'critical' ? 1 : 0))[0] ??
      mesRecs[0]
    : undefined;
  if (mesRecs && activeWo) {
    reasoningSteps.push({
      step: step++,
      system: 'MES',
      action: '查询在制生产工单执行进度',
      finding: `工单 ${activeWo.recordNo}（${activeWo.quantity ?? 0}${activeWo.unit ?? ''}），状态 ${activeWo.status}，步骤 ${activeWo.stepIndex + 1}/5`,
      evidenceCount: mesRecs.length,
    });
    sections.push(
      `5. **车间执行（MES）**：重点工单 \`${activeWo.recordNo}\`（**${activeWo.quantity ?? 0}${activeWo.unit ?? ''}**），状态 \`${activeWo.status}\`，当前步骤 **${activeWo.stepIndex + 1}/5**${pickString(activeWo.payload, ['blockedNote']) ? `（${pickString(activeWo.payload, ['blockedNote'])}）` : ''}。`,
    );
  }

  // 6. SRM & ERP material supply & delays
  const srmRecs = read('SRM');
  const erpRecs = read('ERP');
  const delayRec = srmRecs ? srmRecs.find((r) => isRiskStatus(r.status)) : undefined;
  const onTimeRec = srmRecs
    ? srmRecs.find((r) => !isRiskStatus(r.status) && r.quantity !== undefined && r.quantity > 0)
    : undefined;
  const erpPoRec = erpRecs
    ? erpRecs.find(
        (r) =>
          pickNumber(r.payload, ['delayedQty', 'shortageQty', 'onTimeConfirmedQty']) !== undefined,
      )
    : undefined;

  const onTimeQty =
    onTimeRec?.quantity ?? pickNumber(erpPoRec?.payload, ['onTimeConfirmedQty', 'onTimeQty']) ?? 0;
  const delayedQty =
    delayRec?.quantity ?? pickNumber(erpPoRec?.payload, ['delayedQty', 'shortageQty']) ?? 0;
  const delayDays =
    pickNumber(delayRec?.payload, ['delayDays']) ?? pickNumber(erpPoRec?.payload, ['delayDays']);

  if (srmRecs && (onTimeRec || delayRec)) {
    reasoningSteps.push({
      step: step++,
      system: 'SRM',
      action: '核查采购承诺与延期风险行',
      finding: `按期确认 ${onTimeQty}（${onTimeRec?.recordNo ?? '无'}），延期预警 ${delayedQty}（${delayRec?.recordNo ?? '无'}${delayDays ? `，延期${delayDays}天` : ''}）`,
      evidenceCount: srmRecs.length,
    });
    sections.push(
      `6. **来料供应（SRM）**：${onTimeRec ? `\`${onTimeRec.recordNo}\` **${onTimeQty}${onTimeRec.unit ?? '件'}** 按期` : '无按期确认单'}${delayRec ? `；\`${delayRec.recordNo}\` **${delayedQty}${delayRec.unit ?? '件'}** 延期${delayDays ? `${delayDays}天` : ''}` : ''}。`,
    );
  }
  if (erpRecs) {
    reasoningSteps.push({
      step: step++,
      system: 'ERP',
      action: '核对主干计划与采购订单',
      finding: erpPoRec
        ? `ERP 共 ${erpRecs.length} 条记录；关联 ${erpPoRec.recordNo}（按期 ${onTimeQty} / 延期 ${delayedQty}）`
        : `ERP 共核对 ${erpRecs.length} 条主干单据`,
      evidenceCount: erpRecs.length,
    });
  }

  // 7. APS / SCADA / EAM bottleneck & alarm
  const apsRecs = read('APS');
  const scadaRecs = read('SCADA');
  const eamRecs = read('EAM');
  const tmsRecs = read('TMS');
  const scmRecs = read('SCM');

  const apsBottleneck = apsRecs ? extractHighestUtilizationResource(apsRecs) : {};
  const scadaAlarm = scadaRecs ? findAlarmTelemetryRecord(scadaRecs) : {};
  if (apsRecs && apsBottleneck.record) {
    reasoningSteps.push({
      step: step++,
      system: 'APS',
      action: '评估有限产能资源负荷分布',
      finding: apsBottleneck.resourceCode
        ? `最高负荷资源 ${apsBottleneck.resourceCode}（${apsBottleneck.utilizationPct ?? '-'}%，记录 ${apsBottleneck.record.recordNo}）`
        : `APS 共 ${apsRecs.length} 条排程方案`,
      evidenceCount: apsRecs.length,
    });
  }
  if (scadaRecs && scadaAlarm.record) {
    reasoningSteps.push({
      step: step++,
      system: 'SCADA',
      action: '检测实时设备告警点位',
      finding: `${scadaAlarm.record.recordNo} 当前 ${scadaAlarm.currentValue ?? '-'}${scadaAlarm.unit ?? ''}（阈值 ${scadaAlarm.threshold ?? '-'}${scadaAlarm.unit ?? ''}）`,
      evidenceCount: scadaRecs.length,
    });
  }
  if (apsBottleneck.record || scadaAlarm.record) {
    const parts: string[] = [];
    if (apsBottleneck.resourceCode && apsBottleneck.utilizationPct !== undefined) {
      parts.push(
        `APS 最高负荷资源 \`${apsBottleneck.resourceCode}\` 达 **${apsBottleneck.utilizationPct}%**`,
      );
    }
    if (scadaAlarm.record) {
      parts.push(
        `SCADA 点位 \`${scadaAlarm.record.recordNo}\` 当前 **${scadaAlarm.currentValue ?? '-'}${scadaAlarm.unit ?? ''}**${
          scadaAlarm.threshold !== undefined ? `（阈值 **${scadaAlarm.threshold}${scadaAlarm.unit ?? ''}**）` : ''
        }`,
      );
    }
    if (eamRecs) {
      const warnAsset = eamRecs.find((r) => isRiskStatus(r.status)) ?? eamRecs[0];
      if (warnAsset) {
        parts.push(`EAM 关联 \`${warnAsset.recordNo}\`（\`${warnAsset.status}\`）`);
      }
    }
    if (parts.length > 0) {
      sections.push(`7. **产能与设备风险**：${parts.join('；')}。`);
    }
  }

  // 8. TMS shipment
  const shipRec = tmsRecs
    ? tmsRecs.find((r) => /在途|发运|SHIP|TRANSIT/i.test(r.status)) ?? tmsRecs[0]
    : undefined;
  if (tmsRecs && shipRec) {
    reasoningSteps.push({
      step: step++,
      system: 'TMS',
      action: '核查在途发运单据状态',
      finding: `运单 ${shipRec.recordNo}（状态 ${shipRec.status}${shipRec.quantity ? `，${shipRec.quantity}${shipRec.unit ?? ''}` : ''}）`,
      evidenceCount: tmsRecs.length,
    });
    sections.push(
      `8. **物流发运（TMS）**：\`${shipRec.recordNo}\` 状态 \`${shipRec.status}\`${shipRec.quantity ? `（${shipRec.quantity}${shipRec.unit ?? ''}）` : ''}。`,
    );
  }

  // 9. SCM transfer option
  const trnRec = scmRecs
    ? scmRecs.find((r) => /调拨|待审批|TRN|TRANSFER/i.test(`${r.recordNo} ${r.title} ${r.status}`))
    : undefined;
  if (scmRecs && trnRec) {
    reasoningSteps.push({
      step: step,
      system: 'SCM',
      action: '检索跨厂调拨协同方案',
      finding: `发现候选调拨单 ${trnRec.recordNo}（${trnRec.quantity ?? 0}${trnRec.unit ?? ''}，状态 ${trnRec.status}）`,
      evidenceCount: scmRecs.length,
    });
  }

  // Honest empty-DB response (ZERO fabricated IDs or numbers!)
  const hasAnyEvidence = sections.length > 0;
  if (!hasAnyEvidence) {
    return {
      content: [
        '### 交付缺口分析：当前未查询到相关业务单据',
        '',
        '在当前已启用的系统中未检索到销售订单、库存、在制工单或采购承诺记录，因此无法计算交付缺口。',
        '- 请先通过对应系统工作台录入或通过「数据导入」功能暂存提交订单、库存与工单数据。',
        ...(disabledNotes.length > 0
          ? ['', '#### 未启用系统说明', ...disabledNotes.map((n) => `- ${n}`)]
          : []),
      ].join('\n'),
      reasoningSteps:
        reasoningSteps.length > 0
          ? reasoningSteps
          : [
              {
                step: 1,
                system: 'ORCHESTRATOR',
                action: '扫描已启用系统实时记录',
                finding: '未检索到可参与交付计算的业务记录',
                evidenceCount: 0,
              },
            ],
      proposedCards: [],
      usedTools: Array.from(new Set(usedTools)),
    };
  }

  // Build server-authoritative proposals ONLY for real existing records
  if (holdRecord && activeSet.has('QMS')) {
    proposedCards.push({
      title: `审核放行待检批次 ${holdRecord.recordNo}（${holdRecord.quantity ?? 0}${holdRecord.unit ?? ''}）`,
      description: `依据实验室检测结论核验并放行 ${holdRecord.recordNo}，释放可用库存以缓解交付缺口。`,
      targetSystem: 'QMS',
      actionType: 'release_batch',
      riskLevel: 'medium',
      payload: {
        recordId: holdRecord.id,
        recordNo: holdRecord.recordNo,
        batchNo: holdRecord.batchNo ?? holdRecord.recordNo,
        note: `基于实时订单分析建议放行 ${holdRecord.recordNo}`,
      },
    });
  }

  if (trnRec && activeSet.has('SCM')) {
    proposedCards.push({
      title: `批准释放跨厂调拨单 ${trnRec.recordNo}（${trnRec.quantity ?? 0}${trnRec.unit ?? ''}）`,
      description: `释放 ${trnRec.recordNo} 填补当前来料延期缺口，支撑在制工单按期齐套。`,
      targetSystem: 'SCM',
      actionType: 'update_status',
      riskLevel: 'medium',
      payload: {
        recordId: trnRec.id,
        recordNo: trnRec.recordNo,
        newStatus: '已批准释放调拨',
        stepIndex: Math.min(4, trnRec.stepIndex + 1),
        priority: 'critical',
        note: `跨系统交付分析建议释放 ${trnRec.recordNo}`,
      },
    });
  } else if (delayRec && activeSet.has('SRM')) {
    proposedCards.push({
      title: `发起采购延期催交协同（${delayRec.recordNo}）`,
      description: `将延期预警行 ${delayRec.recordNo} 标记为加急催交并通知计划与质量部门。`,
      targetSystem: 'SRM',
      actionType: 'update_status',
      riskLevel: 'low',
      payload: {
        recordId: delayRec.id,
        recordNo: delayRec.recordNo,
        newStatus: '加急催交中',
        priority: 'critical',
        note: `交付风险分析触发加急催交`,
      },
    });
  }

  if (activeSet.has('APS') && apsBottleneck.record) {
    proposedCards.push({
      title: `重排瓶颈资源方案 ${apsBottleneck.record.recordNo}`,
      description: `针对 ${apsBottleneck.resourceCode ?? '瓶颈资源'} 高负荷（${apsBottleneck.utilizationPct ?? '-'}%），优化排产并预留维护窗口。`,
      targetSystem: 'APS',
      actionType: 'reschedule_wo',
      riskLevel: 'low',
      payload: {
        recordId: apsBottleneck.record.id,
        recordNo: apsBottleneck.record.recordNo,
        strategy: 'LOAD_BALANCING',
        scheduleNote: `分流高负荷资源 ${apsBottleneck.resourceCode ?? ''} 并优先保障关键订单齐套`,
      },
    });
  } else if (activeSet.has('MES') && activeWo) {
    proposedCards.push({
      title: `重排在制工单 ${activeWo.recordNo}`,
      description: `提升 ${activeWo.recordNo} 调度优先级并优先分配齐套物料。`,
      targetSystem: 'MES',
      actionType: 'reschedule_wo',
      riskLevel: 'low',
      payload: {
        recordId: activeWo.id,
        recordNo: activeWo.recordNo,
        strategy: 'PRIORITY_EXPEDITE',
        scheduleNote: `依据订单交付风险评估调整工单优先级`,
      },
    });
  }

  const gapNoAction =
    demandQty > 0 ? Math.max(0, demandQty - availQty - onTimeQty) : delayedQty;
  const headline = primaryOrder
    ? `### 交付风险分析：\`${primaryOrder.recordNo}\`（需求 **${demandQty}${orderUnit}**）`
    : '### 实时跨系统交付缺口分析';

  const summaryQuote =
    demandQty > 0
      ? `> **实时核对**：可用库存 **${availQty}** + 待检冻结 **${holdQty}** + 按期在途采购 **${onTimeQty}**；待处理延期量 **${delayedQty}**，若无干预估算风险缺口 **${gapNoAction}**。`
      : `> **实时核对**：当前可用库存 **${availQty}**，待检冻结 **${holdQty}**，按期采购 **${onTimeQty}**，延期风险 **${delayedQty}**。`;

  const lines = [headline, '', summaryQuote, '', '#### 实时跨系统证据汇总', ...sections];

  if (disabledNotes.length > 0) {
    lines.push('', '#### 未启用系统与兜底说明', ...disabledNotes.map((n) => `- ${n}`));
  }

  if (proposedCards.length > 0) {
    lines.push(
      '',
      '#### 建议动作提案（经服务端落库签发，请按权限「批准 → 执行」）',
      ...proposedCards.map((c) => `- **${c.title}**（目标系统 \`${c.targetSystem}\`）`),
    );
  }

  return {
    content: lines.join('\n'),
    reasoningSteps,
    proposedCards,
    usedTools: Array.from(new Set(usedTools)),
  };
}

export function analyzeGenericQuery(
  ctx: AnalyzerContext,
  prompt: string,
  focusedSystem?: SystemCode,
): AnalyzerResult {
  const governance = evaluateGovernance(ctx.activeSystems);
  const searchOrder =
    focusedSystem && ctx.activeSystems.includes(focusedSystem)
      ? [focusedSystem, ...ctx.activeSystems.filter((s) => s !== focusedSystem)]
      : ctx.activeSystems;

  const hits: SystemRecord[] = [];
  const usedTools: string[] = [];
  const reasoningSteps: AiReasoningStep[] = [];
  let step = 1;

  for (const code of searchOrder.slice(0, 8)) {
    const recs = ctx.listRecords(code);
    usedTools.push(SYSTEM_TOOL_NAME_MAP[code]);
    if (recs.length === 0) continue;
    const matched = matchRecordsByPromptTokens(recs, prompt);
    const chosen = matched.slice(0, 3);
    hits.push(...chosen);
    reasoningSteps.push({
      step: step++,
      system: code,
      action: `检索 ${code} 实时业务记录`,
      finding: `共 ${recs.length} 条记录，匹配展示 ${chosen.length} 条（首条：${chosen[0].recordNo}）`,
      evidenceCount: recs.length,
    });
  }

  if (reasoningSteps.length === 0) {
    reasoningSteps.push({
      step: 1,
      system: 'ORCHESTRATOR',
      action: '汇总已启用系统实时数据快照',
      finding: `当前已启用 ${ctx.activeSystems.length} 套系统（治理成熟度 ${governance.maturityScore}/100），暂无匹配业务记录`,
      evidenceCount: 0,
    });
  }

  const proposedCards: ProposedCardDraft[] = [];
  if (hits.length > 0) {
    const first = hits[0];
    proposedCards.push({
      title: `推进 ${first.systemCode} 单据 ${first.recordNo} 下一步`,
      description: `当前状态 \`${first.status}\`（步骤 ${first.stepIndex + 1}/5），批准执行后推进工序并写入事件总线。`,
      targetSystem: first.systemCode,
      actionType: 'update_status',
      riskLevel: 'low',
      payload: {
        recordId: first.id,
        recordNo: first.recordNo,
        advance: true,
        note: `AI 助手协同推进`,
      },
    });
  }

  const evidenceLines =
    hits.length > 0
      ? hits.slice(0, 10).map(
          (r) =>
            `- **${r.systemCode}** \`${r.recordNo}\`：${r.title}（状态 \`${r.status}\`${r.quantity !== undefined ? `，数量 ${r.quantity}${r.unit ?? ''}` : ''}）`,
        )
      : ['- 当前已启用系统中暂未查询到相关单据，请先录入或导入业务数据。'];

  return {
    content: [
      `### 实时数据检索结果（已启用 **${ctx.activeSystems.length}** 套系统）`,
      '',
      ...evidenceLines,
      '',
      '#### 支持的跨系统分析维度',
      '- 订单交付缺口与齐套风险分析',
      '- 工程变更（ECN）与 BOM 版本切换影响评估',
      '- 批次正反向谱系追溯与隔离建议',
      '- 设备告警与有限产能资源负荷诊断',
      '- 跨系统事件总线回执丢失与幂等对账',
      '- 系统组合职责边界（Source-of-Truth）与报价测算',
    ].join('\n'),
    reasoningSteps,
    proposedCards,
    usedTools: Array.from(new Set(usedTools)),
  };
}
