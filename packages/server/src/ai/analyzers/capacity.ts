import { evaluateGovernance, type AiReasoningStep, type SystemCode } from '@omnifactory/shared';
import {
  extractHighestUtilizationResource,
  fallbackNoteForSystem,
  findAlarmTelemetryRecord,
  isRiskStatus,
  SYSTEM_TOOL_NAME_MAP,
  type AnalyzerContext,
  type AnalyzerResult,
  type ProposedCardDraft,
} from './helpers.js';

export function analyzeCapacity(ctx: AnalyzerContext): AnalyzerResult {
  const activeSet = new Set(ctx.activeSystems);
  const governance = evaluateGovernance(ctx.activeSystems);
  const reasoningSteps: AiReasoningStep[] = [];
  const usedTools: string[] = [];
  const proposedCards: ProposedCardDraft[] = [];
  const notes: string[] = [];
  let step = 1;

  const scadaRecs = activeSet.has('SCADA') ? ctx.listRecords('SCADA') : null;
  const alarm = scadaRecs ? findAlarmTelemetryRecord(scadaRecs) : {};
  if (scadaRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.SCADA);
    reasoningSteps.push({
      step: step++,
      system: 'SCADA',
      action: '扫描实时数采越限告警点位',
      finding: alarm.record
        ? `告警点位 ${alarm.record.recordNo}：当前 ${alarm.currentValue ?? '-'}${alarm.unit ?? ''}（阈值 ${alarm.threshold ?? '-'}${alarm.unit ?? ''}）`
        : `SCADA 共 ${scadaRecs.length} 个点位，当前无活跃越限告警`,
      evidenceCount: scadaRecs.length,
    });
  } else {
    notes.push(fallbackNoteForSystem(governance, 'SCADA'));
  }

  const apsRecs = activeSet.has('APS') ? ctx.listRecords('APS') : null;
  const bottleneck = apsRecs ? extractHighestUtilizationResource(apsRecs) : {};
  if (apsRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.APS);
    reasoningSteps.push({
      step: step++,
      system: 'APS',
      action: '评估有限产能资源负荷分布',
      finding: bottleneck.resourceCode
        ? `最高负荷资源 ${bottleneck.resourceCode}（${bottleneck.utilizationPct ?? '-'}%，排程 ${bottleneck.record?.recordNo ?? '-'}）`
        : `APS 共 ${apsRecs.length} 条排程记录`,
      evidenceCount: apsRecs.length,
    });
  } else {
    notes.push(fallbackNoteForSystem(governance, 'APS'));
  }

  const eamRecs = activeSet.has('EAM') ? ctx.listRecords('EAM') : null;
  const riskAsset = eamRecs ? eamRecs.find((r) => isRiskStatus(r.status)) ?? eamRecs[0] : undefined;
  if (eamRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.EAM);
    reasoningSteps.push({
      step: step++,
      system: 'EAM',
      action: '核查设备健康状态与保养工单',
      finding: riskAsset
        ? `关注资产/工单 ${riskAsset.recordNo}（状态 ${riskAsset.status}）`
        : `EAM 当前无资产或保养记录`,
      evidenceCount: eamRecs.length,
    });
  } else {
    notes.push(fallbackNoteForSystem(governance, 'EAM'));
  }

  const mesRecs = activeSet.has('MES') ? ctx.listRecords('MES') : null;
  const activeWo = mesRecs
    ? mesRecs.find((r) => !/完工|结案|CLOSED|DONE/i.test(r.status)) ?? mesRecs[0]
    : undefined;
  if (mesRecs) {
    usedTools.push(SYSTEM_TOOL_NAME_MAP.MES);
    reasoningSteps.push({
      step: step,
      system: 'MES',
      action: '检查受瓶颈影响的关键在制工单',
      finding: activeWo
        ? `关键工单 ${activeWo.recordNo}（状态 ${activeWo.status}）`
        : `MES 当前无在制工单`,
      evidenceCount: mesRecs.length,
    });
  }

  if (!alarm.record && !bottleneck.record && !riskAsset && !activeWo) {
    return {
      content: [
        '### 有限产能排程与设备健康诊断：未查询到相关数据',
        '',
        '当前已启用系统中暂无 SCADA 告警点位、APS 资源负荷或 EAM 设备台账记录，请先录入或导入设备与排程数据。',
        ...(notes.length > 0 ? ['', '#### 未启用系统说明', ...notes.map((n) => `- ${n}`)] : []),
      ].join('\n'),
      reasoningSteps,
      proposedCards: [],
      usedTools: Array.from(new Set(usedTools)),
    };
  }

  if (activeSet.has('EAM') && (alarm.record || riskAsset)) {
    const label = alarm.equipmentCode ?? bottleneck.resourceCode ?? riskAsset?.recordNo ?? '关键设备';
    proposedCards.push({
      title: `派发 ${label} 紧急点检保养工单`,
      description: alarm.record
        ? `针对点位 \`${alarm.record.recordNo}\`（${alarm.currentValue ?? '-'}${alarm.unit ?? ''} / 阈值 ${alarm.threshold ?? '-'}${alarm.unit ?? ''}）生成 EAM 预防性检修单。`
        : `针对预警资产 \`${riskAsset?.recordNo}\` 派发点检核查工单。`,
      targetSystem: 'EAM',
      actionType: 'create_record',
      riskLevel: 'high',
      payload: {
        recordNo: `MNT-PM-${Date.now().toString().slice(-5)}`,
        title: `${label} 越限/高负荷紧急点检工单`,
        status: '待排期执行',
        priority: 'critical',
        owner: '设备保全组',
        notifySystem: activeSet.has('APS') ? 'APS' : 'MES',
        sourceAlarm: alarm.record?.recordNo,
      },
    });
  }

  const schedTarget: SystemCode | undefined =
    activeSet.has('APS') && bottleneck.record
      ? 'APS'
      : activeSet.has('MES') && activeWo
        ? 'MES'
        : undefined;
  const schedRec = schedTarget === 'APS' ? bottleneck.record : activeWo;
  if (schedTarget && schedRec) {
    proposedCards.push({
      title: `重排负荷与维护窗口（${schedRec.recordNo}）`,
      description: `优化 \`${schedRec.recordNo}\` 排产，缓解 \`${bottleneck.resourceCode ?? '瓶颈设备'}\` 高负荷并预留保养停机窗。`,
      targetSystem: schedTarget,
      actionType: 'reschedule_wo',
      riskLevel: 'medium',
      payload: {
        recordId: schedRec.id,
        recordNo: schedRec.recordNo,
        strategy: 'LOAD_BALANCING_AND_PM_WINDOW',
        scheduleNote: `基于实时负荷/告警数据调整排程并预留保养停机窗口`,
      },
    });
  }

  const bullets: string[] = [];
  if (alarm.record) {
    const delta =
      alarm.currentValue !== undefined && alarm.threshold !== undefined
        ? `（超出 ${(alarm.currentValue - alarm.threshold).toFixed(1)}${alarm.unit ?? ''}）`
        : '';
    bullets.push(
      `- **实时告警（SCADA）**：\`${alarm.record.recordNo}\` 当前 **${alarm.currentValue ?? '-'}${alarm.unit ?? ''}** vs 阈值 **${alarm.threshold ?? '-'}${alarm.unit ?? ''}**${delta}`,
    );
  }
  if (bottleneck.resourceCode && bottleneck.utilizationPct !== undefined) {
    bullets.push(
      `- **排程负荷（APS）**：资源 \`${bottleneck.resourceCode}\` 负荷达 **${bottleneck.utilizationPct}%**（排程记录 \`${bottleneck.record?.recordNo ?? '-'}\`）`,
    );
  }
  if (riskAsset) {
    bullets.push(`- **设备资产（EAM）**：\`${riskAsset.recordNo}\` 当前状态 \`${riskAsset.status}\``);
  }
  if (activeWo) {
    bullets.push(`- **关联工单（MES）**：\`${activeWo.recordNo}\`（状态 \`${activeWo.status}\`）`);
  }

  return {
    content: [
      `### 有限产能排程与设备预警诊断${bottleneck.resourceCode ? `（\`${bottleneck.resourceCode}\`）` : ''}`,
      '',
      ...bullets,
      ...(notes.length > 0 ? ['', '#### 当前未启用系统与兜底说明', ...notes.map((n) => `- ${n}`)] : []),
    ].join('\n'),
    reasoningSteps,
    proposedCards,
    usedTools: Array.from(new Set(usedTools)),
  };
}
