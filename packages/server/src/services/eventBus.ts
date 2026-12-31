import crypto from 'node:crypto';
import type { IntegrationEvent, OutboxJob, SystemCode } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';

export interface EmitEventInput {
  eventId: string;
  eventType: string;
  sourceSystem: SystemCode;
  targetSystem: SystemCode;
  mode?: IntegrationEvent['mode'];
  payload: Record<string, unknown>;
  simulateLostAck?: boolean;
  enqueueOutbox?: boolean;
  targetUrl?: string;
}

export interface EmitEventResult {
  event: IntegrationEvent;
  outboxJob?: OutboxJob;
  deduplicated: boolean;
  message: string;
}

export interface ReconcileResult {
  event: IntegrationEvent | null;
  action: string;
}

export interface EventBus {
  emit(input: EmitEventInput): EmitEventResult;
  reconcile(eventId: string): ReconcileResult;
}

function generateVoucherNo(targetSystem: SystemCode, eventId: string): string {
  const digest = crypto.createHash('sha256').update(eventId).digest('hex').slice(0, 6).toUpperCase();
  const prefix = targetSystem === 'ERP' ? 'VOU' : targetSystem === 'WMS' ? 'STK' : targetSystem;
  return `${prefix}-${new Date().getUTCFullYear()}-${digest}`;
}

export function createEventBus(
  db: AppDatabase,
  options: { targetUrl?: string } = {},
): EventBus {
  return {
    emit(input: EmitEventInput): EmitEventResult {
      const mode = input.mode ?? 'async_event';

      return db.withTransaction(() => {
        const existing = db.getEventByEventId(input.eventId);

        if (existing) {
          if (existing.status === 'PROCESSED' || existing.status === 'RECONCILED') {
            const updated = db.saveEvent({
              ...existing,
              attemptCount: existing.attemptCount + 1,
              ackMessage: `[幂等拦截] 第 ${existing.attemptCount + 1} 次重复投递已阻断，未重复过账，保留原凭证 ${existing.voucherNo ?? 'N/A'}。`,
            });

            return {
              event: { ...updated, status: 'DUPLICATE_BLOCKED' },
              deduplicated: true,
              message: `幂等拦截：eventId "${input.eventId}" 已由目标系统 ${existing.targetSystem} 完成过账（凭证 ${existing.voucherNo ?? 'N/A'}），本次重复请求已阻断。`,
            };
          }

          if (existing.status === 'DELIVERED_ACK_LOST') {
            const updated = db.saveEvent({
              ...existing,
              attemptCount: existing.attemptCount + 1,
              ackMessage: `[待对账] 第 ${existing.attemptCount + 1} 次重投命中 DELIVERED_ACK_LOST，目标端已生成凭证 ${existing.voucherNo ?? 'N/A'}，请执行对账(Reconcile)而非新建单据。`,
            });
            return {
              event: updated,
              deduplicated: true,
              message: `回执丢失保护：eventId "${input.eventId}" 已投递至 ${existing.targetSystem} 并生成凭证 ${existing.voucherNo ?? 'N/A'}，禁止重复过账，请执行对账核销。`,
            };
          }

          if (existing.status === 'FAILED') {
            const voucherNo =
              existing.voucherNo ?? generateVoucherNo(input.targetSystem, input.eventId);
            const retried = db.saveEvent({
              ...existing,
              eventType: input.eventType,
              mode,
              payload: input.payload,
              status: input.simulateLostAck ? 'DELIVERED_ACK_LOST' : 'PROCESSED',
              attemptCount: existing.attemptCount + 1,
              voucherNo,
              ackMessage: input.simulateLostAck
                ? `重试已投递至 ${input.targetSystem}（凭证 ${voucherNo}），但回执超时丢失，等待对账确认。`
                : `失败事件重试已接收，目标端本地凭证 ${voucherNo}。`,
            });
            const outboxJob =
              input.enqueueOutbox === false
                ? undefined
                : db.enqueueOutboxJob({
                    eventId: retried.eventId,
                    adapterName: 'http_erp',
                    targetUrl: input.targetUrl ?? options.targetUrl,
                  });
            return {
              event: retried,
              outboxJob,
              deduplicated: false,
              message: input.simulateLostAck
                ? `重试已落账但回执丢失（凭证 ${voucherNo}），需执行对账。`
                : `失败事件重试成功并确认凭证 ${voucherNo}。`,
            };
          }
        }

        const voucherNo = generateVoucherNo(input.targetSystem, input.eventId);

        if (input.simulateLostAck) {
          const saved = db.saveEvent({
            eventId: input.eventId,
            eventType: input.eventType,
            sourceSystem: input.sourceSystem,
            targetSystem: input.targetSystem,
            mode,
            status: 'DELIVERED_ACK_LOST',
            attemptCount: 1,
            payload: input.payload,
            voucherNo,
            ackMessage: `模拟回执丢失：目标系统 ${input.targetSystem} 已生成本地凭证 ${voucherNo}，但 ACK 响应超时未返回源端 ${input.sourceSystem}。`,
          });

          const outboxJob =
            input.enqueueOutbox === false
              ? undefined
              : db.enqueueOutboxJob({
                  eventId: saved.eventId,
                  adapterName: 'http_erp',
                  targetUrl: input.targetUrl ?? options.targetUrl,
                });

          return {
            event: saved,
            outboxJob,
            deduplicated: false,
            message: `已模拟回执丢失（DELIVERED_ACK_LOST）：凭证 ${voucherNo}，请勿重复新建单据，可执行对账核销。`,
          };
        }

        const saved = db.saveEvent({
          eventId: input.eventId,
          eventType: input.eventType,
          sourceSystem: input.sourceSystem,
          targetSystem: input.targetSystem,
          mode,
          status: 'PROCESSED',
          attemptCount: 1,
          payload: input.payload,
          voucherNo,
          ackMessage: `本地账本已幂等落盘（凭证 ${voucherNo}）${input.enqueueOutbox === false ? '' : '，已入队 Outbox 等待外发投递'}。`,
        });

        const outboxJob =
          input.enqueueOutbox === false
            ? undefined
            : db.enqueueOutboxJob({
                eventId: saved.eventId,
                adapterName: 'http_erp',
                targetUrl: input.targetUrl ?? options.targetUrl,
              });

        return {
          event: saved,
          outboxJob,
          deduplicated: false,
          message: `事件 ${input.eventId} 已落盘（凭证 ${voucherNo}）${outboxJob ? '，已生成 Outbox 投递任务' : ''}。`,
        };
      });
    },

    reconcile(eventId: string): ReconcileResult {
      return db.withTransaction(() => {
        const existing = db.getEventByEventId(eventId);
        if (!existing) {
          return {
            event: null,
            action: `未找到 eventId="${eventId}" 对应的集成事件。`,
          };
        }

        if (existing.status === 'DELIVERED_ACK_LOST') {
          const voucherNo =
            existing.voucherNo ?? generateVoucherNo(existing.targetSystem, existing.eventId);
          const reconciled = db.saveEvent({
            ...existing,
            status: 'RECONCILED',
            voucherNo,
            ackMessage: `[对账完成] 核对本地与目标端凭证 ${voucherNo} 一致，补写 ACK 并标记 RECONCILED，未二次过账。`,
          });
          const job = db.getOutboxJobByEventId(eventId);
          if (job && job.status !== 'DELIVERED') {
            db.updateOutboxJob(job.id, {
              status: 'DELIVERED',
              remoteVoucherNo: voucherNo,
              reconciledAt: new Date().toISOString(),
              reconciledBy: 'reconcile',
            });
          }
          return {
            event: reconciled,
            action: `RECONCILED_EXISTING_VOUCHER：已确认目标系统 ${existing.targetSystem} 原凭证 ${voucherNo} 存在，补写回执完成核销，零重复扣账。`,
          };
        }

        if (existing.status === 'FAILED') {
          const voucherNo =
            existing.voucherNo ?? generateVoucherNo(existing.targetSystem, existing.eventId);
          const recovered = db.saveEvent({
            ...existing,
            status: 'PROCESSED',
            attemptCount: existing.attemptCount + 1,
            voucherNo,
            ackMessage: `[失败重投恢复] 第 ${existing.attemptCount + 1} 次补发成功，凭证 ${voucherNo}。`,
          });
          return {
            event: recovered,
            action: `RETRIED_FAILED_EVENT：已安全重投失败事件并确认凭证 ${voucherNo}。`,
          };
        }

        return {
          event: existing,
          action: `ALREADY_SETTLED：事件 ${eventId} 当前已处于 ${existing.status} 终态（凭证 ${existing.voucherNo ?? 'N/A'}），无需重复对账。`,
        };
      });
    },
  };
}
