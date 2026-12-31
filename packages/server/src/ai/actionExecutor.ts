import { SYSTEM_MAP, type AiActionCard, type IntegrationEvent, type SystemCode, type SystemRecord } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import type { EventBus } from '../services/eventBus.js';

export interface ActionExecutionResult {
  success: boolean;
  result: string;
  event?: IntegrationEvent;
  updatedRecord?: SystemRecord;
  createdRecord?: SystemRecord;
}

function makeEventId(prefix: string, docRef: string): string {
  const cleanRef = docRef.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'DOC';
  const suffix = `${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  return `${prefix}-${cleanRef}-${suffix}`;
}

function findTargetRecord(
  db: AppDatabase,
  systemCode: SystemCode,
  payload: Record<string, unknown>,
  fallbackSystems: SystemCode[] = [],
): SystemRecord | null {
  const recordId = typeof payload.recordId === 'string' ? payload.recordId.trim() : '';
  if (recordId) {
    const byId = db.getRecord(recordId);
    if (byId) return byId;
  }

  const recordNo = typeof payload.recordNo === 'string' ? payload.recordNo.trim() : '';
  const batchNo = typeof payload.batchNo === 'string' ? payload.batchNo.trim() : '';
  const searchKey = recordNo || batchNo;

  const candidates = [systemCode, ...fallbackSystems.filter((s) => s !== systemCode)];
  for (const code of candidates) {
    const list = db.listRecords(code);
    if (recordNo) {
      const exact = list.find((r) => r.recordNo.toLowerCase() === recordNo.toLowerCase());
      if (exact) return exact;
      const partial = list.find(
        (r) =>
          r.recordNo.toLowerCase().includes(recordNo.toLowerCase()) ||
          r.title.toLowerCase().includes(recordNo.toLowerCase()),
      );
      if (partial) return partial;
    }
    if (batchNo) {
      const byBatch = list.find(
        (r) =>
          (r.batchNo && r.batchNo.toLowerCase().includes(batchNo.toLowerCase())) ||
          r.recordNo.toLowerCase().includes(batchNo.toLowerCase()),
      );
      if (byBatch) return byBatch;
    }
    if (!searchKey && list.length > 0) {
      return list[0];
    }
  }

  return null;
}

function getValidSystemCode(raw: unknown, fallback: SystemCode): SystemCode {
  if (typeof raw === 'string' && raw in SYSTEM_MAP) {
    return raw as SystemCode;
  }
  return fallback;
}

export function executeActionCard(
  db: AppDatabase,
  eventBus: EventBus,
  card: AiActionCard,
): ActionExecutionResult {
  const nowIso = new Date().toISOString();
  const payload = card.payload ?? {};

  if (!card || !card.actionType || !card.targetSystem || !(card.targetSystem in SYSTEM_MAP)) {
    return {
      success: false,
      result: '无效的动作卡参数：缺少合法的 targetSystem 或 actionType。',
    };
  }

  db.raw.exec('BEGIN IMMEDIATE');
  try {
    let output: ActionExecutionResult;

    switch (card.actionType) {
      case 'update_status': {
        const target = findTargetRecord(db, card.targetSystem, payload);
        if (!target) {
          output = {
            success: false,
            result: `未在 ${card.targetSystem} 中找到匹配的目标单据（${String(payload.recordNo ?? payload.recordId ?? '未指定')}）。`,
          };
          break;
        }
        const nextStatus =
          typeof payload.newStatus === 'string' && payload.newStatus.trim()
            ? payload.newStatus.trim()
            : typeof payload.status === 'string' && payload.status.trim()
              ? payload.status.trim()
              : target.status;

        const nextStep =
          typeof payload.stepIndex === 'number'
            ? Math.max(0, Math.min(4, Math.floor(payload.stepIndex)))
            : payload.advance === true
              ? Math.min(4, target.stepIndex + 1)
              : target.stepIndex;

        const patchPayload =
          payload.payloadPatch && typeof payload.payloadPatch === 'object'
            ? (payload.payloadPatch as Record<string, unknown>)
            : {};

        const updated = db.updateRecord(target.id, {
          status: nextStatus,
          stepIndex: nextStep,
          ...(typeof payload.priority === 'string'
            ? { priority: payload.priority as SystemRecord['priority'] }
            : {}),
          payload: {
            ...target.payload,
            ...patchPayload,
            lastAiActionId: card.id,
            lastAiActionAt: nowIso,
            ...(typeof payload.note === 'string' ? { aiNote: payload.note } : {}),
          },
        });

        const emitted = eventBus.emit({
          eventId: makeEventId(`EVT-${card.targetSystem}-UPD`, target.recordNo),
          eventType: 'RECORD_STATUS_UPDATED',
          sourceSystem: card.targetSystem,
          targetSystem: getValidSystemCode(payload.notifySystem, 'ERP'),
          mode: 'async_event',
          payload: {
            actionCardId: card.id,
            recordId: target.id,
            recordNo: target.recordNo,
            previousStatus: target.status,
            newStatus: nextStatus,
            stepIndex: nextStep,
          },
        });

        output = {
          success: true,
          result: `已更新 ${target.systemCode} 单据 ${target.recordNo}：状态 ${target.status} → ${nextStatus}（步骤 ${nextStep + 1}/5），并已广播幂等事件 ${emitted.event.eventId}。`,
          updatedRecord: updated ?? undefined,
          event: emitted.event,
        };
        break;
      }

      case 'create_record': {
        const recordNo =
          typeof payload.recordNo === 'string' && payload.recordNo.trim()
            ? payload.recordNo.trim()
            : `AI-${card.targetSystem}-${Date.now().toString().slice(-5)}`;
        const title =
          typeof payload.title === 'string' && payload.title.trim()
            ? payload.title.trim()
            : card.title;
        const status =
          typeof payload.status === 'string' && payload.status.trim()
            ? payload.status.trim()
            : 'OPEN';
        const priority: SystemRecord['priority'] =
          payload.priority === 'low' ||
          payload.priority === 'normal' ||
          payload.priority === 'high' ||
          payload.priority === 'critical'
            ? payload.priority
            : card.riskLevel === 'high'
              ? 'high'
              : 'normal';

        const created = db.createRecord({
          systemCode: card.targetSystem,
          recordNo,
          title,
          status,
          stepIndex: typeof payload.stepIndex === 'number' ? Math.max(0, Math.min(4, payload.stepIndex)) : 0,
          priority,
          owner: typeof payload.owner === 'string' && payload.owner.trim() ? payload.owner.trim() : 'AI协同中枢',
          dueDate: typeof payload.dueDate === 'string' ? payload.dueDate : undefined,
          version: typeof payload.version === 'string' ? payload.version : 'v1.0',
          batchNo: typeof payload.batchNo === 'string' ? payload.batchNo : undefined,
          quantity: typeof payload.quantity === 'number' ? payload.quantity : undefined,
          unit: typeof payload.unit === 'string' ? payload.unit : undefined,
          payload: {
            source: 'ai_action_card',
            actionCardId: card.id,
            actionTitle: card.title,
            description: card.description,
            ...payload,
            createdByAiAt: nowIso,
          },
        });

        const notifyTarget = getValidSystemCode(
          payload.notifySystem,
          card.targetSystem === 'ERP' ? 'MES' : 'ERP',
        );

        const emitted = eventBus.emit({
          eventId: makeEventId(`EVT-${card.targetSystem}-NEW`, created.recordNo),
          eventType: 'RECORD_CREATED',
          sourceSystem: card.targetSystem,
          targetSystem: notifyTarget,
          mode: 'async_event',
          payload: {
            actionCardId: card.id,
            recordId: created.id,
            recordNo: created.recordNo,
            title: created.title,
            quantity: created.quantity,
            unit: created.unit,
          },
        });

        output = {
          success: true,
          result: `已在 ${card.targetSystem} 创建新单据 ${created.recordNo}（${created.title}），并发布事件 ${emitted.event.eventId}。`,
          createdRecord: created,
          event: emitted.event,
        };
        break;
      }

      case 'emit_event': {
        const sourceSystem = getValidSystemCode(payload.sourceSystem, card.targetSystem);
        const targetSystem = getValidSystemCode(
          payload.targetSystem,
          sourceSystem === 'ERP' ? 'WMS' : 'ERP',
        );
        const eventType =
          typeof payload.eventType === 'string' && payload.eventType.trim()
            ? payload.eventType.trim()
            : 'AI_ORCHESTRATION_EVENT';
        const eventId =
          typeof payload.eventId === 'string' && payload.eventId.trim()
            ? payload.eventId.trim()
            : makeEventId(`EVT-${sourceSystem}-AI`, eventType);
        const mode: IntegrationEvent['mode'] =
          payload.mode === 'sync_query' ||
          payload.mode === 'async_event' ||
          payload.mode === 'batch_exchange'
            ? payload.mode
            : 'async_event';

        const emitted = eventBus.emit({
          eventId,
          eventType,
          sourceSystem,
          targetSystem,
          mode,
          payload: {
            actionCardId: card.id,
            ...((payload.eventPayload && typeof payload.eventPayload === 'object'
              ? payload.eventPayload
              : payload) as Record<string, unknown>),
          },
        });

        output = {
          success: true,
          result: emitted.deduplicated
            ? `幂等防重拦截：事件 ${eventId} 已存在（未重复执行）。${emitted.message}`
            : `已发送集成事件 ${emitted.event.eventId}（${sourceSystem} → ${targetSystem}，${eventType}）。`,
          event: emitted.event,
        };
        break;
      }

      case 'reconcile_event': {
        let targetEventId = typeof payload.eventId === 'string' ? payload.eventId.trim() : '';
        if (!targetEventId) {
          const pending = db
            .listEvents()
            .find((e) => e.status === 'DELIVERED_ACK_LOST' || e.status === 'FAILED');
          if (pending) targetEventId = pending.eventId;
        }

        if (!targetEventId) {
          output = {
            success: false,
            result: '当前事件总线中无待对账的 ACK 丢失或失败事件。',
          };
          break;
        }

        const reconciled = eventBus.reconcile(targetEventId);
        if (!reconciled.event) {
          output = {
            success: false,
            result: `未找到事件 ${targetEventId}，对账未执行。`,
          };
          break;
        }

        output = {
          success: true,
          result: `对账核销完成：${reconciled.event.eventId} 当前状态 ${reconciled.event.status}${
            reconciled.event.voucherNo ? `（保留原凭证号 ${reconciled.event.voucherNo}，零重复过账）` : ''
          }。${reconciled.action}`,
          event: reconciled.event,
        };
        break;
      }

      case 'hold_batch': {
        const target = findTargetRecord(db, card.targetSystem, payload, ['QMS', 'WMS', 'LIMS']);
        const batchRef =
          (typeof payload.batchNo === 'string' && payload.batchNo) ||
          target?.batchNo ||
          target?.recordNo ||
          'UNKNOWN-BATCH';
        const holdReason =
          typeof payload.reason === 'string' && payload.reason.trim()
            ? payload.reason.trim()
            : card.description;

        let updatedRecord: SystemRecord | undefined;
        let createdRecord: SystemRecord | undefined;

        if (target) {
          const updated = db.updateRecord(target.id, {
            status: 'HOLD_FROZEN',
            priority: 'critical',
            payload: {
              ...target.payload,
              holdStatus: 'FROZEN',
              holdReason,
              holdAt: nowIso,
              actionCardId: card.id,
            },
          });
          updatedRecord = updated ?? undefined;
        } else {
          createdRecord = db.createRecord({
            systemCode: card.targetSystem,
            recordNo: `HOLD-${Date.now().toString().slice(-5)}`,
            title: `批次隔离冻结单（${batchRef}）`,
            status: 'HOLD_FROZEN',
            stepIndex: 2,
            priority: 'critical',
            owner: '质量部/QMS',
            batchNo: batchRef,
            payload: { holdStatus: 'FROZEN', holdReason, holdAt: nowIso, actionCardId: card.id },
          });
        }

        const emitted = eventBus.emit({
          eventId: makeEventId('EVT-QMS-HOLD', batchRef),
          eventType: 'BATCH_HOLD',
          sourceSystem: card.targetSystem,
          targetSystem: card.targetSystem === 'WMS' ? 'MES' : 'WMS',
          mode: 'sync_query',
          payload: {
            actionCardId: card.id,
            batchNo: batchRef,
            recordNo: updatedRecord?.recordNo ?? createdRecord?.recordNo,
            reason: holdReason,
            lockedAt: nowIso,
          },
        });

        output = {
          success: true,
          result: `已执行批次隔离冻结：${updatedRecord?.recordNo ?? createdRecord?.recordNo}（批次 ${batchRef}）状态置为 HOLD_FROZEN，并向 ${emitted.event.targetSystem} 下发拦截事件 ${emitted.event.eventId}。`,
          updatedRecord,
          createdRecord,
          event: emitted.event,
        };
        break;
      }

      case 'release_batch': {
        const target = findTargetRecord(db, card.targetSystem, payload, ['QMS', 'WMS', 'LIMS']);
        if (!target) {
          output = {
            success: false,
            result: `未找到待放行的检验/库位批次记录（${String(payload.recordNo ?? payload.batchNo ?? '未指定')}）。`,
          };
          break;
        }

        const batchRef =
          (typeof payload.batchNo === 'string' && payload.batchNo) ||
          target.batchNo ||
          target.recordNo;
        const releaseNote =
          typeof payload.note === 'string' && payload.note.trim()
            ? payload.note.trim()
            : card.description;

        const updated = db.updateRecord(target.id, {
          status: 'RELEASED_PASS',
          stepIndex: 4,
          priority: 'high',
          payload: {
            ...target.payload,
            holdStatus: 'RELEASED',
            releaseNote,
            releasedAt: nowIso,
            actionCardId: card.id,
          },
        });

        const emitted = eventBus.emit({
          eventId: makeEventId('EVT-QMS-REL', batchRef),
          eventType: 'BATCH_RELEASE',
          sourceSystem: card.targetSystem,
          targetSystem: card.targetSystem === 'WMS' ? 'TMS' : 'WMS',
          mode: 'sync_query',
          payload: {
            actionCardId: card.id,
            recordNo: target.recordNo,
            batchNo: batchRef,
            quantity: target.quantity,
            unit: target.unit,
            releaseNote,
            releasedAt: nowIso,
          },
        });

        output = {
          success: true,
          result: `已放行批次 ${target.recordNo}（${batchRef}${target.quantity ? `，${target.quantity}${target.unit ?? ''}` : ''}），状态更新为 RELEASED_PASS（步骤 5/5），并下发 ${emitted.event.eventId} 通知 ${emitted.event.targetSystem} 解冻备货。`,
          updatedRecord: updated ?? undefined,
          event: emitted.event,
        };
        break;
      }

      case 'reschedule_wo': {
        const target = findTargetRecord(db, card.targetSystem, payload, ['APS', 'MES']);
        const scheduleNote =
          typeof payload.scheduleNote === 'string' && payload.scheduleNote.trim()
            ? payload.scheduleNote.trim()
            : card.description;
        const strategy =
          typeof payload.strategy === 'string' && payload.strategy.trim()
            ? payload.strategy.trim()
            : 'LOAD_BALANCING';

        if (!target) {
          const created = db.createRecord({
            systemCode: card.targetSystem,
            recordNo: `RESCHED-${Date.now().toString().slice(-5)}`,
            title: card.title,
            status: 'RESCHEDULED',
            stepIndex: 3,
            priority: 'high',
            owner: '计划调度/APS',
            payload: { scheduleNote, strategy, rescheduledAt: nowIso, actionCardId: card.id },
          });

          const emitted = eventBus.emit({
            eventId: makeEventId('EVT-APS-SCH', created.recordNo),
            eventType: 'APS_RESCHEDULED',
            sourceSystem: card.targetSystem,
            targetSystem: card.targetSystem === 'MES' ? 'APS' : 'MES',
            mode: 'async_event',
            payload: {
              actionCardId: card.id,
              recordNo: created.recordNo,
              scheduleNote,
              strategy,
            },
          });

          output = {
            success: true,
            result: `已生成重排任务 ${created.recordNo} 并推送事件 ${emitted.event.eventId}。`,
            createdRecord: created,
            event: emitted.event,
          };
          break;
        }

        const updated = db.updateRecord(target.id, {
          status:
            typeof payload.newStatus === 'string' && payload.newStatus.trim()
              ? payload.newStatus.trim()
              : 'RESCHEDULED',
          priority: 'high',
          payload: {
            ...target.payload,
            scheduleNote,
            rescheduleStrategy: strategy,
            rescheduledAt: nowIso,
            previousStatus: target.status,
            actionCardId: card.id,
          },
        });

        const emitted = eventBus.emit({
          eventId: makeEventId('EVT-APS-SCH', target.recordNo),
          eventType: 'APS_RESCHEDULED',
          sourceSystem: card.targetSystem,
          targetSystem: card.targetSystem === 'MES' ? 'APS' : 'MES',
          mode: 'async_event',
          payload: {
            actionCardId: card.id,
            recordId: target.id,
            recordNo: target.recordNo,
            scheduleNote,
            strategy,
            rescheduledAt: nowIso,
          },
        });

        output = {
          success: true,
          result: `已完成重排：${target.systemCode} ${target.recordNo} 优先级提升为 high，状态更新为 ${updated?.status ?? 'RESCHEDULED'}，并已发送 ${emitted.event.eventId} 同步车间执行。`,
          updatedRecord: updated ?? undefined,
          event: emitted.event,
        };
        break;
      }

      case 'create_capa': {
        const capaNo =
          typeof payload.recordNo === 'string' && payload.recordNo.trim()
            ? payload.recordNo.trim()
            : `CAPA-2026-${Math.floor(Math.random() * 89 + 10)}`;
        const rootCause =
          typeof payload.rootCause === 'string' && payload.rootCause.trim()
            ? payload.rootCause.trim()
            : card.description;
        const correctiveAction =
          typeof payload.correctiveAction === 'string' && payload.correctiveAction.trim()
            ? payload.correctiveAction.trim()
            : '启动 8D 根因排查，锁定受影响批次并验证工艺参数/来料稳定性。';
        const batchNo = typeof payload.batchNo === 'string' ? payload.batchNo : undefined;

        const created = db.createRecord({
          systemCode: 'QMS',
          recordNo: capaNo,
          title: typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : card.title,
          status: 'CAPA_OPEN',
          stepIndex: 1,
          priority: card.riskLevel === 'high' ? 'critical' : 'high',
          owner: typeof payload.owner === 'string' && payload.owner.trim() ? payload.owner.trim() : '质量工程/SQE',
          dueDate:
            typeof payload.dueDate === 'string'
              ? payload.dueDate
              : new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
          batchNo,
          payload: {
            type: 'CAPA_8D',
            rootCause,
            correctiveAction,
            affectedBatch: batchNo,
            sourceSystem: card.targetSystem,
            actionCardId: card.id,
            openedAt: nowIso,
          },
        });

        const emitted = eventBus.emit({
          eventId: makeEventId('EVT-QMS-CAPA', created.recordNo),
          eventType: 'CAPA_CREATED',
          sourceSystem: 'QMS',
          targetSystem: getValidSystemCode(payload.notifySystem, 'SRM'),
          mode: 'async_event',
          payload: {
            actionCardId: card.id,
            recordId: created.id,
            recordNo: created.recordNo,
            batchNo,
            rootCause,
            correctiveAction,
          },
        });

        output = {
          success: true,
          result: `已在 QMS 创建纠正预防单 ${created.recordNo}（${created.title}），并发布事件 ${emitted.event.eventId} 通知 ${emitted.event.targetSystem} 协同闭环。`,
          createdRecord: created,
          event: emitted.event,
        };
        break;
      }

      default: {
        output = {
          success: false,
          result: `不支持的动作类型: ${String((card as { actionType?: unknown }).actionType)}`,
        };
      }
    }

    db.raw.exec('COMMIT');
    return output;
  } catch (err) {
    try {
      db.raw.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction already closed
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      result: `执行动作失败并已事务回滚：${message}`,
    };
  }
}
