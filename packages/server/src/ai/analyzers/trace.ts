import type { AiReasoningStep, SystemCode } from '@omnifactory/shared';
import {
  extractReferenceToken,
  isRiskStatus,
  type AnalyzerContext,
  type AnalyzerResult,
  type ProposedCardDraft,
} from './helpers.js';

export function analyzeTrace(ctx: AnalyzerContext, prompt: string): AnalyzerResult {
  const activeSet = new Set(ctx.activeSystems);
  let token = extractReferenceToken(prompt);

  // If user didn't supply a batch/record code, inspect live lineage graph or QMS/WMS records
  if (!token) {
    const sampleTrace = ctx.traceLineage('');
    const candidateNode =
      sampleTrace.nodes.find((n) => n.type === 'raw_batch') ?? sampleTrace.nodes[0];
    token = candidateNode?.id ?? '';
  }

  if (!token) {
    return {
      content: [
        '### 批次正反向质量追溯：当前无可用谱系数据',
        '',
        '请提供具体批次号、工单号、序列号或检验批号，并确保系统内已录入或由业务流转生成 `lineage_edges` 谱系边。',
      ].join('\n'),
      reasoningSteps: [
        {
          step: 1,
          system: 'ORCHESTRATOR',
          action: '调用 trace_batch_lineage 检查谱系边表',
          finding: '未指定追溯起点且当前谱系图谱为空',
          evidenceCount: 0,
        },
      ],
      proposedCards: [],
      usedTools: ['trace_batch_lineage'],
    };
  }

  const trace = ctx.traceLineage(token);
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
      action: '汇总受影响系统与单据范围',
      finding: `波及系统：${trace.impactSummary.affectedSystems.join('/') || '无'}；关联工单 ${trace.impactSummary.affectedWorkOrders.length} 张；订单 ${trace.impactSummary.affectedOrders.length} 张`,
      evidenceCount: trace.nodes.length,
    },
  ];

  const proposedCards: ProposedCardDraft[] = [];
  if (trace.matchedNodes.length > 0) {
    // Only propose hold_batch against a real existing QMS/WMS record (no empty/forged target!)
    const candidateSystems: SystemCode[] = (['QMS', 'WMS', 'LIMS'] as SystemCode[]).filter((s) =>
      activeSet.has(s),
    );
    let realTargetRecord: { system: SystemCode; id: string; recordNo: string; batchNo?: string } | undefined;
    for (const sys of candidateSystems) {
      const recs = ctx.listRecords(sys);
      const exact = recs.find(
        (r) =>
          (r.batchNo && r.batchNo.toLowerCase().includes(token!.toLowerCase())) ||
          r.recordNo.toLowerCase().includes(token!.toLowerCase()) ||
          trace.impactSummary.affectedInspections.includes(r.recordNo),
      );
      if (exact) {
        realTargetRecord = { system: sys, id: exact.id, recordNo: exact.recordNo, batchNo: exact.batchNo };
        break;
      }
      const riskRec = recs.find((r) => isRiskStatus(r.status));
      if (riskRec && !realTargetRecord) {
        realTargetRecord = { system: sys, id: riskRec.id, recordNo: riskRec.recordNo, batchNo: riskRec.batchNo };
      }
    }

    if (realTargetRecord) {
      proposedCards.push({
        title: `冻结隔离批次 ${realTargetRecord.batchNo ?? realTargetRecord.recordNo}`,
        description: `高风险质量围堵操作：锁定 ${realTargetRecord.recordNo}（关联追溯起点 ${token}），阻断下游流转（需双人复核审批）。`,
        targetSystem: realTargetRecord.system,
        actionType: 'hold_batch',
        riskLevel: 'high',
        payload: {
          recordId: realTargetRecord.id,
          recordNo: realTargetRecord.recordNo,
          batchNo: realTargetRecord.batchNo ?? token,
          reason: `基于谱系追溯 ${token} 的预防性质量隔离`,
        },
      });
    }

    if (activeSet.has('QMS')) {
      proposedCards.push({
        title: `创建 ${token} 8D/CAPA 质量调查单`,
        description: `汇总关联工单 ${trace.impactSummary.affectedWorkOrders.join('、') || '相关单据'} 启动根因排查与纠正预防措施。`,
        targetSystem: 'QMS',
        actionType: 'create_capa',
        riskLevel: 'medium',
        payload: {
          title: `批次 ${token} 追溯异常 8D/CAPA 改善单`,
          batchNo: token,
          rootCause: `谱系追溯 ${token} 关联 ${trace.impactSummary.affectedWorkOrders.join(', ') || '下游批次'}`,
          correctiveAction: '完成受影响批次复检隔离并跟踪责任环节整改。',
          notifySystem: activeSet.has('SRM') ? 'SRM' : 'MES',
        },
      });
    }
  }

  return {
    content: [
      `### 批次正反向质量追溯报告（起点：\`${token}\`）`,
      '',
      trace.matchedNodes.length === 0
        ? `> 未在当前谱系边表中检索到包含 \`${token}\` 的节点，请核对批次号或先执行业务流转生成追溯链。`
        : [
            `- **起点命中**：${trace.matchedNodes.map((n) => `\`${n.id}\`（${n.label} · ${n.system}）`).join('、')}`,
            `- **受影响系统**：${trace.impactSummary.affectedSystems.map((s) => `\`${s}\``).join('、') || '无'}`,
            `- **关联工单**：${trace.impactSummary.affectedWorkOrders.map((s) => `\`${s}\``).join('、') || '无'}`,
            `- **关联批次**：${trace.impactSummary.affectedBatches.map((s) => `\`${s}\``).join('、') || '无'}`,
            `- **受影响序列号**：${trace.impactSummary.affectedSerials.map((s) => `\`${s}\``).join('、') || '无'}`,
            `- **关联检验批**：${trace.impactSummary.affectedInspections.map((s) => `\`${s}\``).join('、') || '无'}`,
            `- **关联发运单**：${trace.impactSummary.affectedShipments.map((s) => `\`${s}\``).join('、') || '无'}`,
            `- **波及客户订单**：${trace.impactSummary.affectedOrders.map((s) => `\`${s}\``).join('、') || '无'}`,
          ].join('\n'),
      '',
      trace.backwardEdges.length > 0
        ? `#### 反向溯源路径（${trace.backwardEdges.length} 条边）\n${trace.backwardEdges
            .map((e) => `- \`${e.fromNode}\`（${e.fromSystem}）—${e.relation}→ \`${e.toNode}\`（${e.toSystem}）`)
            .join('\n')}`
        : '#### 反向溯源路径\n- 无更上游关联边。',
      '',
      trace.forwardEdges.length > 0
        ? `#### 正向追踪影响（${trace.forwardEdges.length} 条边）\n${trace.forwardEdges
            .map(
              (e) =>
                `- \`${e.fromNode}\`（${e.fromSystem}）—${e.relation}→ \`${e.toNode}\`（${e.toSystem}）${
                  e.quantity !== undefined ? ` **${e.quantity}${e.unit ?? ''}**` : ''
                }`,
            )
            .join('\n')}`
        : '#### 正向追踪影响\n- 无进一步下游扩散边。',
    ].join('\n'),
    reasoningSteps,
    proposedCards,
    usedTools: ['trace_batch_lineage'],
  };
}
