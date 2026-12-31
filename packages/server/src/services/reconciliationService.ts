import type { IntegrationEvent } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import type { EventBus } from './eventBus.js';
import type { ErpAdapter } from './httpErpAdapter.js';

export interface ReconcileWithAdapterResult {
  event: IntegrationEvent | null;
  action: string;
  checkedRemote: boolean;
  remoteVoucherNo?: string;
}

export async function reconcileEventWithAdapter(
  db: AppDatabase,
  eventBus: EventBus,
  adapter: ErpAdapter,
  eventId: string,
  actorName = 'system',
): Promise<ReconcileWithAdapterResult> {
  const existing = db.getEventByEventId(eventId);
  if (!existing) {
    return {
      event: null,
      action: `未找到 eventId="${eventId}" 对应的集成事件。`,
      checkedRemote: false,
    };
  }

  if (adapter.configured && adapter.outboundUrl) {
    const lookup = await adapter.lookupVoucher(eventId);
    if (lookup.checkedRemote && lookup.found) {
      const voucher = lookup.remoteVoucherNo ?? existing.voucherNo;
      const updated = db.saveEvent({
        ...existing,
        status: 'RECONCILED',
        voucherNo: voucher,
        ackMessage: `[远端对账完成] 已向外部适配器核实凭证 ${voucher ?? 'N/A'} 存在（操作人: ${actorName}），零重复过账。`,
      });
      const job = db.getOutboxJobByEventId(eventId);
      if (job) {
        db.updateOutboxJob(job.id, {
          status: 'DELIVERED',
          remoteVoucherNo: voucher,
          reconciledAt: new Date().toISOString(),
          reconciledBy: actorName,
        });
      }
      return {
        event: updated,
        action: `RECONCILED_REMOTE_CONFIRMED：远端 ERP 已确认凭证 ${voucher ?? 'N/A'} 存在，零重复过账。`,
        checkedRemote: true,
        remoteVoucherNo: voucher,
      };
    }

    if (lookup.checkedRemote && !lookup.found && !lookup.error) {
      const job = db.getOutboxJobByEventId(eventId);
      if (job) {
        db.updateOutboxJob(job.id, {
          status: 'RETRY_SCHEDULED',
          nextRetryAt: new Date().toISOString(),
          reconciledAt: new Date().toISOString(),
          reconciledBy: actorName,
          lastError: 'Remote voucher not found during reconciliation; scheduled safe retry.',
        });
      }
      return {
        event: existing,
        action: 'REMOTE_NOT_FOUND_RESCHEDULED：远端尚未查到对应凭证，已重新入队 Outbox 安全重试。',
        checkedRemote: true,
      };
    }
  }

  const localRes = eventBus.reconcile(eventId);
  const job = db.getOutboxJobByEventId(eventId);
  if (job && localRes.event?.status === 'RECONCILED') {
    db.updateOutboxJob(job.id, {
      reconciledAt: new Date().toISOString(),
      reconciledBy: actorName,
    });
  }
  return {
    ...localRes,
    checkedRemote: false,
    action: adapter.configured
      ? `${localRes.action}（远端暂不可达，已执行本地账本核对）`
      : `${localRes.action}（当前未配置 ERP_OUTBOUND_URL，仅完成本地账本核对）`,
  };
}
