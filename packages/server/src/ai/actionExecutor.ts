import {
  SYSTEM_MAP,
  type ActionProposal,
  type IntegrationEvent,
  type SystemCode,
  type SystemRecord,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { recordAudit } from '../services/auditService.js';
import type { EventBus } from '../services/eventBus.js';

export interface ExecutionActor {
  actorId: string;
  actorName: string;
  actorRole: string;
  actorType: 'user' | 'service_account' | 'system';
  tenantId: string;
  requestId: string;
  ipAddress?: string;
}

export interface ActionExecutionOutcome {
  success: boolean;
  httpStatus: number;
  code?: string;
  result: string;
  proposal?: ActionProposal;
  event?: IntegrationEvent;
  updatedRecord?: SystemRecord;
  createdRecord?: SystemRecord;
  idempotentReplay?: boolean;
}

function makeEventId(prefix: string, docRef: string): string {
  const cleanRef = docRef.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'DOC';
  const suffix = `${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  return `${prefix}-${cleanRef}-${suffix}`;
}

function getValidSystemCode(raw: unknown, fallback: SystemCode): SystemCode {
  if (typeof raw === 'string' && raw in SYSTEM_MAP) {
    return raw as SystemCode;
  }
  return fallback;
}

/**
 * Resolves a target record strictly by explicit recordId, recordNo, or batchNo.
 * NEVER falls back to list[0]!
 */
function resolveExplicitTargetRecord(
  db: AppDatabase,
  systemCode: SystemCode,
  payload: Record<string, unknown>,
  tenantId: string,
): { record: SystemRecord | null; missingIdentifier: boolean } {
  const recordId = typeof payload.recordId === 'string' ? payload.recordId.trim() : '';
  const recordNo = typeof payload.recordNo === 'string' ? payload.recordNo.trim() : '';
  const batchNo = typeof payload.batchNo === 'string' ? payload.batchNo.trim() : '';

  if (!recordId && !recordNo && !batchNo) {
    return { record: null, missingIdentifier: true };
  }

  if (recordId) {
    const rec = db.getRecord(recordId);
    if (rec && !rec.deletedAt && (!rec.tenantId || rec.tenantId === tenantId)) {
      return { record: rec, missingIdentifier: false };
    }
  }

  if (recordNo) {
    const byNo = db.getRecordByNo(systemCode, recordNo, tenantId);
    if (byNo && !byNo.deletedAt) {
      return { record: byNo, missingIdentifier: false };
    }
  }

  if (batchNo) {
    const list = db.listRecords(systemCode, { tenantId }).filter((r) => !r.deletedAt);
    const matched = list.find(
      (r) =>
        (r.batchNo && r.batchNo.toLowerCase() === batchNo.toLowerCase()) ||
        r.recordNo.toLowerCase() === batchNo.toLowerCase(),
    );
    if (matched) {
      return { record: matched, missingIdentifier: false };
    }
  }

  return { record: null, missingIdentifier: false };
}

function fail(
  httpStatus: number,
  code: string,
  result: string,
  proposal?: ActionProposal,
): ActionExecutionOutcome {
  return {
    success: false,
    httpStatus,
    code,
    result,
    ...(proposal ? { proposal } : {}),
  };
}

/**
 * Executes a server-persisted, approved ActionProposal inside one atomic SQLite transaction.
 * Rejects forged/missing proposals, unapproved proposals, expired proposals,
 * disabled target systems, missing dual approval on high-risk actions, and empty targets.
 */
export function executeApprovedProposal(
  db: AppDatabase,
  eventBus: EventBus,
  cardId: string,
  actor: ExecutionActor,
): ActionExecutionOutcome {
  const cleanId = cardId.trim();
  if (!cleanId) {
    return fail(400, 'PROPOSAL_ID_REQUIRED', '缺少必需的 cardId 参数。');
  }

  return db.withTransaction(() => {
    const proposal = db.getActionProposal(cleanId, actor.tenantId);
    if (!proposal) {
      return fail(404, 'PROPOSAL_NOT_FOUND', `未找到服务端动作提案: ${cleanId}`);
    }

    // 2. Strict idempotency: already executed -> return original stored result with ZERO side effects
    if (proposal.status === 'EXECUTED') {
      const priorEvent = proposal.eventId ? db.getEventByEventId(proposal.eventId) ?? undefined : undefined;
      return {
        success: true,
        httpStatus: 200,
        result: proposal.executionResult ?? '该提案已完成执行（幂等返回首次结果）。',
        proposal,
        event: priorEvent,
        idempotentReplay: true,
      };
    }

    // 3. Expiry check
    const now = new Date();
    const nowIso = now.toISOString();
    if (proposal.expiresAt && new Date(proposal.expiresAt).getTime() < now.getTime()) {
      const expired = db.updateActionProposal(proposal.id, { status: 'EXPIRED' }) ?? proposal;
      db.addApprovalLog({
        tenantId: actor.tenantId,
        proposalId: proposal.id,
        actorId: actor.actorId,
        actorName: actor.actorName,
        actorRole: actor.actorRole,
        decision: 'EXPIRED',
        reason: '提案已超过有效期',
      });
      return fail(409, 'PROPOSAL_EXPIRED', `提案 ${proposal.id} 已过期，无法执行。`, expired);
    }

    // 4. Approval gate
    if (proposal.status !== 'APPROVED') {
      return fail(
        409,
        'PROPOSAL_NOT_APPROVED',
        `提案 ${proposal.id} 当前状态为 ${proposal.status}，必须先经批准(APPROVED)后方可执行。`,
        proposal,
      );
    }

    // 5. Target system must be active
    const tenantConfig = db.getTenantConfig(actor.tenantId);
    if (!tenantConfig.selectedSystems.includes(proposal.targetSystem)) {
      return fail(
        403,
        'SYSTEM_DISABLED',
        `目标系统 ${proposal.targetSystem} 当前未启用，拒绝执行提案。`,
        proposal,
      );
    }

    // 6. Dual-control check for high-risk proposals
    if (
      proposal.riskLevel === 'high' &&
      (!proposal.approvedBy || proposal.approvedBy === proposal.proposerId)
    ) {
      return fail(
        403,
        'DUAL_APPROVAL_REQUIRED',
        '高风险动作提案必须由不同于发起人的审批人复核批准后方可执行。',
        proposal,
      );
    }

    const payload = proposal.payload ?? {};
    let resultMessage: string;
    let updatedRecord: SystemRecord | undefined;
    let createdRecord: SystemRecord | undefined;
    let emittedEvent: IntegrationEvent | undefined;
    let beforeSummary: Record<string, unknown> | undefined;
    let afterSummary: Record<string, unknown> | undefined;
    let resourceId: string;

    switch (proposal.actionType) {
      case 'update_status': {
        const { record: target, missingIdentifier } = resolveExplicitTargetRecord(
          db,
          proposal.targetSystem,
          payload,
          actor.tenantId,
        );
        if (missingIdentifier) {
          return fail(400, 'TARGET_REQUIRED', 'update_status 必须提供明确的 recordId/recordNo/batchNo。', proposal);
        }
        if (!target) {
          return fail(404, 'TARGET_NOT_FOUND', `在 ${proposal.targetSystem} 中未找到目标单据。`, proposal);
        }

        const nextStatus =
          typeof payload.newStatus === 'string' && payload.newStatus.trim()
            ? payload.newStatus.trim().slice(0, 64)
            : typeof payload.status === 'string' && payload.status.trim()
              ? payload.status.trim().slice(0, 64)
              : target.status;

        const nextStep =
          typeof payload.stepIndex === 'number'
            ? Math.max(0, Math.min(4, Math.floor(payload.stepIndex)))
            : payload.advance === true
              ? Math.min(4, target.stepIndex + 1)
              : target.stepIndex;

        const allowedPriorities = new Set(['low', 'normal', 'high', 'critical']);
        const nextPriority =
          typeof payload.priority === 'string' && allowedPriorities.has(payload.priority)
            ? (payload.priority as SystemRecord['priority'])
            : target.priority;

        beforeSummary = { status: target.status, stepIndex: target.stepIndex, priority: target.priority };
        updatedRecord =
          db.updateRecord(target.id, {
            status: nextStatus,
            stepIndex: nextStep,
            priority: nextPriority,
            payload: {
              ...target.payload,
              lastProposalId: proposal.id,
              lastActionAt: nowIso,
              ...(typeof payload.note === 'string' ? { aiNote: payload.note.slice(0, 300) } : {}),
            },
          }) ?? undefined;

        afterSummary = { status: nextStatus, stepIndex: nextStep, priority: nextPriority };
        resourceId = target.id;

        const emitted = eventBus.emit({
          eventId: makeEventId(`EVT-${proposal.targetSystem}-UPD`, target.recordNo),
          eventType: 'RECORD_STATUS_UPDATED',
          sourceSystem: proposal.targetSystem,
          targetSystem: getValidSystemCode(payload.notifySystem, 'ERP'),
          mode: 'async_event',
          payload: {
            proposalId: proposal.id,
            recordId: target.id,
            recordNo: target.recordNo,
            previousStatus: target.status,
            newStatus: nextStatus,
            stepIndex: nextStep,
          },
        });
        emittedEvent = emitted.event;

        db.addLineageEdge({
          tenantId: actor.tenantId,
          fromNode: target.recordNo,
          fromLabel: target.title,
          fromType: proposal.targetSystem === 'MES' ? 'work_order' : 'prod_batch',
          fromSystem: proposal.targetSystem,
          toNode: emitted.event.eventId,
          toLabel: `${target.recordNo} 状态推进至 ${nextStatus}`,
          toType: proposal.targetSystem === 'TMS' ? 'shipment' : 'inspection',
          toSystem: emitted.event.targetSystem,
          relation: 'status_advanced',
          quantity: target.quantity,
          unit: target.unit,
          timestamp: nowIso,
        });

        resultMessage = `已更新 ${target.systemCode} 单据 ${target.recordNo}：${target.status} → ${nextStatus}（步骤 ${nextStep + 1}/5），事件 ${emitted.event.eventId}。`;
        break;
      }

      case 'create_record': {
        const recordNo =
          typeof payload.recordNo === 'string' && payload.recordNo.trim()
            ? payload.recordNo.trim().slice(0, 64)
            : `AI-${proposal.targetSystem}-${Date.now().toString().slice(-6)}`;
        const title =
          typeof payload.title === 'string' && payload.title.trim()
            ? payload.title.trim().slice(0, 200)
            : proposal.title;
        const status =
          typeof payload.status === 'string' && payload.status.trim()
            ? payload.status.trim().slice(0, 64)
            : 'OPEN';
        const priority: SystemRecord['priority'] =
          payload.priority === 'low' ||
          payload.priority === 'normal' ||
          payload.priority === 'high' ||
          payload.priority === 'critical'
            ? payload.priority
            : proposal.riskLevel === 'high'
              ? 'high'
              : 'normal';

        createdRecord = db.createRecord({
          tenantId: actor.tenantId,
          systemCode: proposal.targetSystem,
          recordNo,
          title,
          status,
          stepIndex: typeof payload.stepIndex === 'number' ? Math.max(0, Math.min(4, Math.floor(payload.stepIndex))) : 0,
          priority,
          owner: typeof payload.owner === 'string' && payload.owner.trim() ? payload.owner.trim() : actor.actorName,
          dueDate: typeof payload.dueDate === 'string' ? payload.dueDate : undefined,
          version: typeof payload.version === 'string' ? payload.version : undefined,
          batchNo: typeof payload.batchNo === 'string' ? payload.batchNo : undefined,
          quantity: typeof payload.quantity === 'number' ? payload.quantity : undefined,
          unit: typeof payload.unit === 'string' ? payload.unit : undefined,
          isDemo: db.appMode === 'demo',
          payload: {
            source: 'ai_proposal',
            proposalId: proposal.id,
            ...payload,
            createdAt: nowIso,
          },
        });
        resourceId = createdRecord.id;
        afterSummary = { recordNo: createdRecord.recordNo, status: createdRecord.status };

        const emitted = eventBus.emit({
          eventId: makeEventId(`EVT-${proposal.targetSystem}-NEW`, createdRecord.recordNo),
          eventType: 'RECORD_CREATED',
          sourceSystem: proposal.targetSystem,
          targetSystem: getValidSystemCode(payload.notifySystem, proposal.targetSystem === 'ERP' ? 'MES' : 'ERP'),
          mode: 'async_event',
          payload: {
            proposalId: proposal.id,
            recordId: createdRecord.id,
            recordNo: createdRecord.recordNo,
            title: createdRecord.title,
          },
        });
        emittedEvent = emitted.event;
        resultMessage = `已在 ${proposal.targetSystem} 创建单据 ${createdRecord.recordNo}，并发布事件 ${emitted.event.eventId}。`;
        break;
      }

      case 'emit_event': {
        const sourceSystem = getValidSystemCode(payload.sourceSystem, proposal.targetSystem);
        const targetSystem = getValidSystemCode(
          payload.targetSystem,
          sourceSystem === 'ERP' ? 'WMS' : 'ERP',
        );
        const eventType =
          typeof payload.eventType === 'string' && payload.eventType.trim()
            ? payload.eventType.trim()
            : 'AI_PROPOSED_EVENT';
        const eventId =
          typeof payload.eventId === 'string' && payload.eventId.trim()
            ? payload.eventId.trim()
            : makeEventId(`EVT-${sourceSystem}-AI`, eventType);

        const emitted = eventBus.emit({
          eventId,
          eventType,
          sourceSystem,
          targetSystem,
          mode: 'async_event',
          payload: { proposalId: proposal.id, ...payload },
        });
        emittedEvent = emitted.event;
        resourceId = emitted.event.eventId;
        afterSummary = { eventId: emitted.event.eventId, status: emitted.event.status };
        resultMessage = emitted.deduplicated
          ? `幂等拦截：事件 ${eventId} 已存在。`
          : `已发送事件 ${emitted.event.eventId}（${sourceSystem} → ${targetSystem}）。`;
        break;
      }

      case 'reconcile_event': {
        const targetEventId = typeof payload.eventId === 'string' ? payload.eventId.trim() : '';
        if (!targetEventId) {
          return fail(400, 'TARGET_REQUIRED', 'reconcile_event 必须指定明确的 eventId。', proposal);
        }
        const reconciled = eventBus.reconcile(targetEventId);
        if (!reconciled.event) {
          return fail(404, 'EVENT_NOT_FOUND', `未找到事件 ${targetEventId}。`, proposal);
        }
        emittedEvent = reconciled.event;
        resourceId = reconciled.event.eventId;
        afterSummary = { eventId: reconciled.event.eventId, status: reconciled.event.status };
        resultMessage = `已完成事件 ${reconciled.event.eventId} 对账核销，当前状态 ${reconciled.event.status}。${reconciled.action}`;
        break;
      }

      case 'hold_batch': {
        const { record: target, missingIdentifier } = resolveExplicitTargetRecord(
          db,
          proposal.targetSystem,
          payload,
          actor.tenantId,
        );
        if (missingIdentifier) {
          return fail(400, 'TARGET_REQUIRED', 'hold_batch 必须提供明确的 recordId/recordNo/batchNo。', proposal);
        }
        if (!target) {
          return fail(404, 'TARGET_NOT_FOUND', `未找到待冻结目标批次记录。`, proposal);
        }

        const batchRef = target.batchNo ?? target.recordNo;
        const holdReason =
          typeof payload.reason === 'string' && payload.reason.trim()
            ? payload.reason.trim().slice(0, 300)
            : proposal.description;

        beforeSummary = { status: target.status, holdStatus: target.payload?.holdStatus };
        updatedRecord =
          db.updateRecord(target.id, {
            status: 'HOLD_FROZEN',
            priority: 'critical',
            payload: {
              ...target.payload,
              holdStatus: 'FROZEN',
              holdReason,
              holdAt: nowIso,
              proposalId: proposal.id,
            },
          }) ?? undefined;
        afterSummary = { status: 'HOLD_FROZEN', holdStatus: 'FROZEN' };
        resourceId = target.id;

        const emitted = eventBus.emit({
          eventId: makeEventId('EVT-QMS-HOLD', batchRef),
          eventType: 'BATCH_HOLD',
          sourceSystem: proposal.targetSystem,
          targetSystem: proposal.targetSystem === 'WMS' ? 'MES' : 'WMS',
          mode: 'sync_query',
          payload: {
            proposalId: proposal.id,
            recordId: target.id,
            recordNo: target.recordNo,
            batchNo: batchRef,
            reason: holdReason,
          },
        });
        emittedEvent = emitted.event;

        db.addLineageEdge({
          tenantId: actor.tenantId,
          fromNode: batchRef,
          fromLabel: target.title,
          fromType: 'prod_batch',
          fromSystem: proposal.targetSystem,
          toNode: `HOLD-${target.recordNo}`,
          toLabel: `冻结隔离 ${target.recordNo}`,
          toType: 'inspection',
          toSystem: proposal.targetSystem,
          relation: 'held_for_quality',
          quantity: target.quantity,
          unit: target.unit,
          timestamp: nowIso,
        });

        resultMessage = `已冻结批次 ${target.recordNo}（状态 HOLD_FROZEN），并下发拦截事件 ${emitted.event.eventId}。`;
        break;
      }

      case 'release_batch': {
        const { record: target, missingIdentifier } = resolveExplicitTargetRecord(
          db,
          proposal.targetSystem,
          payload,
          actor.tenantId,
        );
        if (missingIdentifier) {
          return fail(400, 'TARGET_REQUIRED', 'release_batch 必须提供明确的 recordId/recordNo/batchNo。', proposal);
        }
        if (!target) {
          return fail(404, 'TARGET_NOT_FOUND', `未找到待放行批次记录。`, proposal);
        }

        const batchRef = target.batchNo ?? target.recordNo;
        const releaseNote =
          typeof payload.note === 'string' && payload.note.trim()
            ? payload.note.trim().slice(0, 300)
            : proposal.description;

        beforeSummary = { status: target.status, stepIndex: target.stepIndex };
        updatedRecord =
          db.updateRecord(target.id, {
            status: 'RELEASED_PASS',
            stepIndex: 4,
            priority: 'high',
            payload: {
              ...target.payload,
              holdStatus: 'RELEASED',
              releaseNote,
              releasedAt: nowIso,
              proposalId: proposal.id,
            },
          }) ?? undefined;
        afterSummary = { status: 'RELEASED_PASS', stepIndex: 4 };
        resourceId = target.id;

        const emitted = eventBus.emit({
          eventId: makeEventId('EVT-QMS-REL', batchRef),
          eventType: 'BATCH_RELEASE',
          sourceSystem: proposal.targetSystem,
          targetSystem: proposal.targetSystem === 'WMS' ? 'TMS' : 'WMS',
          mode: 'sync_query',
          payload: {
            proposalId: proposal.id,
            recordId: target.id,
            recordNo: target.recordNo,
            batchNo: batchRef,
            quantity: target.quantity,
            unit: target.unit,
          },
        });
        emittedEvent = emitted.event;

        db.addLineageEdge({
          tenantId: actor.tenantId,
          fromNode: batchRef,
          fromLabel: target.title,
          fromType: 'inspection',
          fromSystem: proposal.targetSystem,
          toNode: `REL-${target.recordNo}`,
          toLabel: `合格放行 ${target.recordNo}`,
          toType: 'prod_batch',
          toSystem: emitted.event.targetSystem,
          relation: 'released_to_warehouse',
          quantity: target.quantity,
          unit: target.unit,
          timestamp: nowIso,
        });

        resultMessage = `已放行批次 ${target.recordNo}（状态 RELEASED_PASS），并广播事件 ${emitted.event.eventId}。`;
        break;
      }

      case 'reschedule_wo': {
        const { record: target, missingIdentifier } = resolveExplicitTargetRecord(
          db,
          proposal.targetSystem,
          payload,
          actor.tenantId,
        );
        if (missingIdentifier) {
          return fail(400, 'TARGET_REQUIRED', 'reschedule_wo 必须提供明确的 recordId/recordNo/batchNo。', proposal);
        }
        if (!target) {
          return fail(404, 'TARGET_NOT_FOUND', `在 ${proposal.targetSystem} 中未找到待重排工单/排程记录。`, proposal);
        }

        const scheduleNote =
          typeof payload.scheduleNote === 'string' && payload.scheduleNote.trim()
            ? payload.scheduleNote.trim().slice(0, 300)
            : proposal.description;

        beforeSummary = { status: target.status, priority: target.priority };
        updatedRecord =
          db.updateRecord(target.id, {
            status: 'RESCHEDULED',
            priority: 'high',
            payload: {
              ...target.payload,
              scheduleNote,
              rescheduleStrategy: typeof payload.strategy === 'string' ? payload.strategy : 'LOAD_BALANCING',
              rescheduledAt: nowIso,
              proposalId: proposal.id,
            },
          }) ?? undefined;
        afterSummary = { status: 'RESCHEDULED', priority: 'high' };
        resourceId = target.id;

        const emitted = eventBus.emit({
          eventId: makeEventId('EVT-APS-SCH', target.recordNo),
          eventType: 'APS_RESCHEDULED',
          sourceSystem: proposal.targetSystem,
          targetSystem: proposal.targetSystem === 'MES' ? 'APS' : 'MES',
          mode: 'async_event',
          payload: {
            proposalId: proposal.id,
            recordId: target.id,
            recordNo: target.recordNo,
            scheduleNote,
          },
        });
        emittedEvent = emitted.event;
        resultMessage = `已重排 ${target.systemCode} 单据 ${target.recordNo}，状态 RESCHEDULED，事件 ${emitted.event.eventId}。`;
        break;
      }

      case 'create_capa': {
        const capaNo =
          typeof payload.recordNo === 'string' && payload.recordNo.trim()
            ? payload.recordNo.trim()
            : `CAPA-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-5)}`;
        const rootCause =
          typeof payload.rootCause === 'string' && payload.rootCause.trim()
            ? payload.rootCause.trim().slice(0, 300)
            : proposal.description;
        const correctiveAction =
          typeof payload.correctiveAction === 'string' && payload.correctiveAction.trim()
            ? payload.correctiveAction.trim().slice(0, 300)
            : '启动 8D 根因排查并验证整改有效性。';

        createdRecord = db.createRecord({
          tenantId: actor.tenantId,
          systemCode: 'QMS',
          recordNo: capaNo,
          title: typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : proposal.title,
          status: 'CAPA_OPEN',
          stepIndex: 1,
          priority: proposal.riskLevel === 'high' ? 'critical' : 'high',
          owner: actor.actorName,
          batchNo: typeof payload.batchNo === 'string' ? payload.batchNo : undefined,
          dueDate: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
          isDemo: db.appMode === 'demo',
          payload: {
            type: 'CAPA_8D',
            rootCause,
            correctiveAction,
            proposalId: proposal.id,
            openedAt: nowIso,
          },
        });
        resourceId = createdRecord.id;
        afterSummary = { recordNo: createdRecord.recordNo, status: createdRecord.status };

        const emitted = eventBus.emit({
          eventId: makeEventId('EVT-QMS-CAPA', createdRecord.recordNo),
          eventType: 'CAPA_CREATED',
          sourceSystem: 'QMS',
          targetSystem: getValidSystemCode(payload.notifySystem, 'SRM'),
          mode: 'async_event',
          payload: {
            proposalId: proposal.id,
            recordId: createdRecord.id,
            recordNo: createdRecord.recordNo,
            rootCause,
          },
        });
        emittedEvent = emitted.event;
        resultMessage = `已在 QMS 创建 CAPA 单据 ${createdRecord.recordNo}，事件 ${emitted.event.eventId}。`;
        break;
      }

      default:
        return fail(400, 'UNSUPPORTED_ACTION', `不支持的动作类型: ${proposal.actionType}`, proposal);
    }

    const updatedProposal =
      db.updateActionProposal(proposal.id, {
        status: 'EXECUTED',
        executedBy: actor.actorId,
        executedAt: nowIso,
        executionResult: resultMessage,
        eventId: emittedEvent?.eventId,
      }) ?? proposal;

    db.addApprovalLog({
      tenantId: actor.tenantId,
      proposalId: proposal.id,
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      decision: 'EXECUTED',
      reason: resultMessage,
    });

    recordAudit(db, {
      tenantId: actor.tenantId,
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      actorType: actor.actorType,
      action: `ai.proposal.execute:${proposal.actionType}`,
      resourceType: 'ai_action_proposal',
      resourceId,
      systemCode: proposal.targetSystem,
      beforeSummary,
      afterSummary,
      requestId: actor.requestId,
      ipAddress: actor.ipAddress,
      result: 'success',
    });

    return {
      success: true,
      httpStatus: 200,
      result: resultMessage,
      proposal: updatedProposal,
      event: emittedEvent,
      updatedRecord,
      createdRecord,
    };
  });
}
