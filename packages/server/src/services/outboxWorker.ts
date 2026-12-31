import type { AppDatabase } from '../db/database.js';
import { logger } from '../observability/logger.js';
import type { ErpAdapter } from './httpErpAdapter.js';

export interface OutboxTickResult {
  paused: boolean;
  claimed: number;
  delivered: number;
  retried: number;
  deadLettered: number;
}

function backoffDelayMs(attempt: number): number {
  return Math.min(300_000, 2_000 * Math.pow(2, Math.max(0, attempt - 1)));
}

export async function processOutboxBatch(
  db: AppDatabase,
  adapter: ErpAdapter,
  options: { limit?: number; defaultPostingEnabled?: boolean } = {},
): Promise<OutboxTickResult> {
  const flag = db.getFeatureFlag('FEATURE_OUTBOUND_POSTING');
  const enabled = flag ? flag.enabled : Boolean(options.defaultPostingEnabled);

  if (!enabled) {
    return { paused: true, claimed: 0, delivered: 0, retried: 0, deadLettered: 0 };
  }

  if (!adapter.configured || !adapter.outboundUrl) {
    return { paused: true, claimed: 0, delivered: 0, retried: 0, deadLettered: 0 };
  }

  const jobs = db.claimDueOutboxJobs(options.limit ?? 10);
  let delivered = 0;
  let retried = 0;
  let deadLettered = 0;

  for (const job of jobs) {
    const event = db.getEventByEventId(job.eventId);
    if (!event) {
      db.updateOutboxJob(job.id, {
        status: 'DEAD_LETTER',
        attemptCount: job.attemptCount + 1,
        lastError: `IntegrationEvent not found for eventId=${job.eventId}`,
      });
      deadLettered += 1;
      continue;
    }

    const res = await adapter.postEvent(event);
    const nextAttempt = job.attemptCount + 1;

    if (res.ok) {
      db.updateOutboxJob(job.id, {
        status: 'DELIVERED',
        attemptCount: nextAttempt,
        remoteVoucherNo: res.remoteVoucherNo ?? event.voucherNo,
        lastError: undefined,
      });
      delivered += 1;
      logger.info('Outbox job delivered', {
        jobId: job.id,
        eventId: job.eventId,
        remoteVoucherNo: res.remoteVoucherNo,
      });
      continue;
    }

    if (nextAttempt >= job.maxAttempts) {
      db.updateOutboxJob(job.id, {
        status: 'DEAD_LETTER',
        attemptCount: nextAttempt,
        lastError: res.error ?? 'Unknown delivery failure',
      });
      deadLettered += 1;
      logger.warn('Outbox job moved to DEAD_LETTER', {
        jobId: job.id,
        eventId: job.eventId,
        attempt: nextAttempt,
        error: res.error,
      });
    } else {
      const nextRetryAt = new Date(Date.now() + backoffDelayMs(nextAttempt)).toISOString();
      db.updateOutboxJob(job.id, {
        status: 'RETRY_SCHEDULED',
        attemptCount: nextAttempt,
        nextRetryAt,
        lastError: res.error ?? 'Delivery failed, scheduled retry',
      });
      retried += 1;
    }
  }

  return {
    paused: false,
    claimed: jobs.length,
    delivered,
    retried,
    deadLettered,
  };
}
