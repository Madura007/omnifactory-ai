import {
  evaluateGovernance,
  SYSTEM_CODES,
  SYSTEM_MAP,
  type AiReasoningStep,
  type SystemCode,
} from '@omnifactory/shared';
import {
  isRiskStatus,
  SYSTEM_TOOL_NAME_MAP,
  type AnalyzerContext,
  type AnalyzerResult,
  type ProposedCardDraft,
} from './helpers.js';

export function analyzeReconciliation(ctx: AnalyzerContext): AnalyzerResult {
  const allEvents = ctx.listEvents();
  const lostAck = allEvents.filter((e) => e.status === 'DELIVERED_ACK_LOST');
  const failed = allEvents.filter((e) => e.status === 'FAILED');
  const dupBlocked = allEvents.filter((e) => e.status === 'DUPLICATE_BLOCKED');
  const processed = allEvents.filter((e) => e.status === 'PROCESSED').length;
  const reconciled = allEvents.filter((e) => e.status === 'RECONCILED').length;

  const reasoningSteps: AiReasoningStep[] = [
    {
      step: 1,
      system: 'ORCHESTRATOR',
      action: '扫描集成事件总线状态分布',
      finding: `共 ${allEvents.length} 条事件：ACK丢失 ${lostAck.length} 条、失败 ${failed.length} 条、重复拦截 ${dupBlocked.length} 条`,
      evidenceCount: allEvents.length,
    },
  ];

  const proposedCards: ProposedCardDraft[] = [];
  for (const evt of [...lostAck, ...failed].slice(0, 3)) {
    const targetSys: SystemCode = ctx.activeSystems.includes(evt.targetSystem)
      ? evt.targetSystem
      : ctx.activeSystems.includes(evt.sourceSystem)
        ? evt.sourceSystem
        : ctx.activeSystems[0] ?? evt.targetSystem;
    proposedCards.push({
      title: `幂等对账核销：${evt.eventId}`,
      description: `原状态 \`${evt.status}\`（${evt.sourceSystem} → ${evt.targetSystem}）${
        evt.voucherNo ? `，已有凭证 \`${evt.voucherNo}\`` : ''
      }。对账确认后绝不重复过账。`,
      targetSystem: targetSys,
      actionType: 'reconcile_event',
      riskLevel: 'low',
      payload: {
        eventId: evt.eventId,
        previousStatus: evt.status,
        voucherNo: evt.voucherNo,
      },
    });
  }

  const rows = [...lostAck, ...failed].map(
    (e) =>
      `| \`${e.eventId}\` | \`${e.sourceSystem}→${e.targetSystem}\` | \`${e.status}\` | \`${e.voucherNo ?? '-'}\` | ${
        e.status === 'DELIVERED_ACK_LOST' ? '核查原凭证，严禁重记账' : '确认无副作用后安全重放'
      } |`,
  );

  return {
    content: [
      '### 跨系统事件总线幂等对账与防重复扣账报告',
      '',
      `- **事件总量**：${allEvents.length} 条（\`PROCESSED\`: ${processed} · \`RECONCILED\`: ${reconciled} · \`DELIVERED_ACK_LOST\`: **${lostAck.length}** · \`FAILED\`: **${failed.length}** · \`DUPLICATE_BLOCKED\`: **${dupBlocked.length}**）`,
      '',
      rows.length > 0
        ? [
            '#### 待处置异常事件',
            '| Event ID | 链路 | 状态 | 凭证号 | 恢复动作 |',
            '| --- | --- | --- | --- | --- |',
            ...rows,
          ].join('\n')
        : '> 当前事件总线全部已对齐，无 ACK 丢失或失败事件。',
      '',
      '#### 幂等恢复原则',
      '1. **DELIVERED_ACK_LOST**：禁止新建业务单据，必须通过原 `eventId` 执行对账查询并确认既有凭证。',
      '2. **DUPLICATE_BLOCKED**：接收端通过唯一索引拦截重复投递，杜绝重复扣账。',
      '3. **FAILED**：确认下游无副作用后方可按原 `eventId` 重试。',
    ].join('\n'),
    reasoningSteps,
    proposedCards,
    usedTools: ['check_event_reconciliation'],
  };
}

export function analyzeGovernance(ctx: AnalyzerContext): AnalyzerResult {
  const governance = evaluateGovernance(ctx.activeSystems);
  const q = governance.quote;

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
      `| ${r.domainName} | \`${r.primaryOwner}\` | **\`${r.activeOwner}\`** | ${r.isFallback ? '兜底托管' : '主源生效'} |`,
  );
  const warnings = governance.warnings.map(
    (w) => `- [${w.severity.toUpperCase()}] ${w.message}`,
  );

  return {
    content: [
      `### 当前系统组合与职责边界报告（${governance.selectedSystems.length}/${SYSTEM_CODES.length} 套 · 成熟度 **${governance.maturityScore} 分**）`,
      '',
      '#### Source-of-Truth（唯一事实源）归属表',
      '| 业务主源域 | 理想主源 | 当前生效主源 | 状态 |',
      '| --- | --- | --- | --- |',
      ...sotLines,
      '',
      '#### 架构与依赖告警',
      ...(warnings.length > 0 ? warnings : ['- 无严重依赖冲突']),
      '',
      '#### 售前商业订阅测算（参考）',
      `- **版本层级**：**${q.tier}**（${q.systemCount} 套系统，套件折扣 **${q.bundleDiscountPct}%**）`,
      `- **目录年费**：¥${q.annualLicenseCny.toLocaleString()} / $${q.annualLicenseUsd.toLocaleString()}`,
      `- **折后年费**：**¥${q.finalAnnualCny.toLocaleString()} / $${q.finalAnnualUsd.toLocaleString()}**`,
      `- **预估实施周期**：约 **${q.estimatedDays} 人天**（${q.aiMeshIncluded ? '含 AI 跨系统协同中枢' : '基础版不含 AI Mesh'}）`,
    ].join('\n'),
    reasoningSteps,
    proposedCards: [],
    usedTools: ['get_governance_boundaries'],
  };
}

export function analyzeSystemCopilot(
  ctx: AnalyzerContext,
  systemCode: SystemCode,
  prompt: string,
  skillId?: string,
): AnalyzerResult {
  const def = SYSTEM_MAP[systemCode];
  const activeSet = new Set(ctx.activeSystems);
  const ownRecords = ctx.listRecords(systemCode);
  const selectedSkill = skillId ? def.aiSkills.find((s) => s.id === skillId) : undefined;
  const effectivePrompt = prompt.trim() || selectedSkill?.prompt || `分析 ${systemCode} 当前运行状况`;

  const reasoningSteps: AiReasoningStep[] = [
    {
      step: 1,
      system: systemCode,
      action: `读取 ${systemCode} 实时单据与状态分布`,
      finding: `共加载 ${ownRecords.length} 条记录（高优/紧急 ${ownRecords.filter((r) => r.priority === 'critical' || r.priority === 'high').length} 条）`,
      evidenceCount: ownRecords.length,
    },
  ];

  const usedTools: string[] = [];
  if (activeSet.has(systemCode)) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP[systemCode]);
  }

  const upstreamActive: string[] = [];
  const upstreamMissing: string[] = [];
  for (const iface of def.upstream) {
    if (activeSet.has(iface.peer)) {
      const peerCount = ctx.listRecords(iface.peer).length;
      upstreamActive.push(`\`${iface.peer}\`（${peerCount}条）`);
      usedTools.push(SYSTEM_TOOL_NAME_MAP[iface.peer]);
    } else {
      upstreamMissing.push(`\`${iface.peer}\`（未启用）`);
    }
  }

  const downstreamActive: string[] = [];
  const downstreamMissing: string[] = [];
  for (const iface of def.downstream) {
    if (activeSet.has(iface.peer)) {
      const peerCount = ctx.listRecords(iface.peer).length;
      downstreamActive.push(`\`${iface.peer}\`（${peerCount}条）`);
      usedTools.push(SYSTEM_TOOL_NAME_MAP[iface.peer]);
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

  const priorityRecord =
    ownRecords.find((r) => isRiskStatus(r.status)) ??
    ownRecords.find((r) => r.priority === 'critical' || r.priority === 'high') ??
    ownRecords[0];

  const targetAction = selectedSkill?.targetAction;
  const proposedCards: ProposedCardDraft[] = [];

  if (targetAction === 'reconcile_event' || /对账|回执|ACK|幂等|同步/i.test(effectivePrompt)) {
    const pendingEvt = ctx
      .listEvents()
      .find((e) => e.status === 'DELIVERED_ACK_LOST' || e.status === 'FAILED');
    if (pendingEvt) {
      proposedCards.push({
        title: `核销异常事件 ${pendingEvt.eventId}`,
        description: `将 ${pendingEvt.sourceSystem} → ${pendingEvt.targetSystem} 的 ${pendingEvt.status} 事件执行幂等对账，保留原凭证号。`,
        targetSystem: systemCode,
        actionType: 'reconcile_event',
        riskLevel: 'low',
        payload: { eventId: pendingEvt.eventId },
      });
    }
  } else if (
    priorityRecord &&
    (targetAction === 'hold_batch' || /隔离|冻结|OOS|超标/i.test(effectivePrompt))
  ) {
    proposedCards.push({
      title: `冻结隔离异常批次 ${priorityRecord.recordNo}`,
      description: `高风险操作：对 ${systemCode} 记录 \`${priorityRecord.recordNo}\` 执行冻结拦截（需双人复核）。`,
      targetSystem: systemCode,
      actionType: 'hold_batch',
      riskLevel: 'high',
      payload: {
        recordId: priorityRecord.id,
        recordNo: priorityRecord.recordNo,
        batchNo: priorityRecord.batchNo ?? priorityRecord.recordNo,
        reason: `${systemCode} Copilot 诊断建议隔离`,
      },
    });
  } else if (
    priorityRecord &&
    (targetAction === 'release_batch' || /放行|解冻/i.test(effectivePrompt))
  ) {
    proposedCards.push({
      title: `审核放行批次 ${priorityRecord.recordNo}`,
      description: `核验检测参数达标后释放 \`${priorityRecord.recordNo}\` 并通知下游。`,
      targetSystem: systemCode,
      actionType: 'release_batch',
      riskLevel: 'medium',
      payload: {
        recordId: priorityRecord.id,
        recordNo: priorityRecord.recordNo,
        batchNo: priorityRecord.batchNo ?? priorityRecord.recordNo,
        note: `${systemCode} Copilot 核验放行`,
      },
    });
  } else if (targetAction === 'create_capa' || /CAPA|8D|整改/i.test(effectivePrompt)) {
    if (activeSet.has('QMS')) {
      proposedCards.push({
        title: `新建 ${systemCode} 关联 8D/CAPA 改善任务`,
        description: `基于 ${priorityRecord?.recordNo ?? systemCode} 异常线索在 QMS 发起根因分析与预防措施闭环。`,
        targetSystem: 'QMS',
        actionType: 'create_capa',
        riskLevel: 'medium',
        payload: {
          title: `${systemCode}${priorityRecord ? ` ${priorityRecord.recordNo}` : ''} 专项 CAPA 改进单`,
          batchNo: priorityRecord?.batchNo ?? priorityRecord?.recordNo,
          rootCause: effectivePrompt.slice(0, 120),
          notifySystem: systemCode,
        },
      });
    }
  } else if (
    priorityRecord &&
    (targetAction === 'reschedule_wo' || /重排|插单|瓶颈|排程/i.test(effectivePrompt))
  ) {
    proposedCards.push({
      title: `优化重排 ${priorityRecord.recordNo}`,
      description: `提升任务优先级并平衡资源瓶颈负荷。`,
      targetSystem: systemCode,
      actionType: 'reschedule_wo',
      riskLevel: 'medium',
      payload: {
        recordId: priorityRecord.id,
        recordNo: priorityRecord.recordNo,
        strategy: `${systemCode}_COPILOT_OPTIMIZE`,
        scheduleNote: `${def.name} Copilot 识别瓶颈后重排建议`,
      },
    });
  } else if (priorityRecord && activeSet.has(systemCode)) {
    proposedCards.push({
      title: `推进 ${priorityRecord.recordNo}（${def.workflowSteps[Math.min(4, priorityRecord.stepIndex + 1)] ?? '下一步'}）`,
      description: `将 ${systemCode} 单据 \`${priorityRecord.recordNo}\` 从「${priorityRecord.status}」推进至下一节点并广播协同事件。`,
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
  }

  const recordBullets =
    ownRecords.length > 0
      ? ownRecords.slice(0, 6).map(
          (r) =>
            `- \`${r.recordNo}\` — **${r.title}**（状态 \`${r.status}\` · 步骤 ${r.stepIndex + 1}/5 · 优先级 \`${r.priority}\`${
              r.quantity !== undefined ? ` · 数量 ${r.quantity}${r.unit ?? ''}` : ''
            }）`,
        )
      : ['- 当前暂无实时记录，可通过工作台新建单据或数据导入补充。'];

  return {
    content: [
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
      '#### 针对性建议',
      priorityRecord
        ? `优先关注 \`${priorityRecord.recordNo}\`（当前状态 \`${priorityRecord.status}\`），已生成可执行服务端提案卡。`
        : '当前暂无待处置单据，待录入业务记录后可生成针对性动作提案。',
    ].join('\n'),
    reasoningSteps,
    proposedCards,
    usedTools: Array.from(new Set(usedTools)),
  };
}
