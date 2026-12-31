import { Router } from 'express';
import {
  SYSTEM_CODES,
  type IntegrationEvent,
  type OutboxJob,
  type SystemCode,
} from '@omnifactory/shared';
import type { AppConfig } from '../config/env.js';
import type { AppDatabase } from '../db/database.js';
import { requirePermission, requireServiceScope } from '../middleware/authMiddleware.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordRequestAudit } from '../services/auditService.js';
import type { EventBus } from '../services/eventBus.js';
import type { ErpAdapter } from '../services/httpErpAdapter.js';
import { reconcileEventWithAdapter } from '../services/reconciliationService.js';
import { traceLineage } from '../services/traceability.js';

function isSystemCode(val: unknown): val is SystemCode {
  return typeof val === 'string' && (SYSTEM_CODES as string[]).includes(val);
}

const VALID_STATUSES: IntegrationEvent['status'][] = [
  'PROCESSED',
  'DELIVERED_ACK_LOST',
  'DUPLICATE_BLOCKED',
  'FAILED',
  'RECONCILED',
];

const VALID_OUTBOX_STATUSES: OutboxJob['status'][] = [
  'PENDING',
  'PROCESSING',
  'DELIVERED',
  'RETRY_SCHEDULED',
  'DEAD_LETTER',
  'PAUSED',
];

export function createIntegrationRouter(
  db: AppDatabase,
  eventBus: EventBus,
  adapter: ErpAdapter,
  config: AppConfig,
): Router {
  const router = Router();

  router.get('/events', requirePermission('integration:read'), (req, res) => {
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const sourceParam =
      typeof req.query.sourceSystem === 'string' ? req.query.sourceSystem.toUpperCase() : undefined;
    const targetParam =
      typeof req.query.targetSystem === 'string' ? req.query.targetSystem.toUpperCase() : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const offset = req.query.offset ? Number(req.query.offset) : 0;

    const result = db.listEventsPaginated({
      ...(statusParam && VALID_STATUSES.includes(statusParam as IntegrationEvent['status'])
        ? { status: statusParam as IntegrationEvent['status'] }
        : {}),
      ...(isSystemCode(sourceParam) ? { sourceSystem: sourceParam } : {}),
      ...(isSystemCode(targetParam) ? { targetSystem: targetParam } : {}),
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
      tenantId: req.auth?.tenantId ?? 'default',
    });

    const all = db.listEvents({ tenantId: req.auth?.tenantId ?? 'default' });
    const summary = {
      total: all.length,
      processed: all.filter((e) => e.status === 'PROCESSED').length,
      reconciled: all.filter((e) => e.status === 'RECONCILED').length,
      ackLost: all.filter((e) => e.status === 'DELIVERED_ACK_LOST').length,
      failed: all.filter((e) => e.status === 'FAILED').length,
    };

    res.json({ events: result.items, pagination: result.pagination, summary });
  });

  router.post('/events/emit', requirePermission('integration:emit'), (req, res, next) => {
    try {
      const body = (req.body ?? {}) as {
        eventId?: string;
        eventType?: string;
        sourceSystem?: string;
        targetSystem?: string;
        mode?: IntegrationEvent['mode'];
        payload?: Record<string, unknown>;
        simulateLostAck?: boolean;
      };

      if (!body.eventId || !body.eventType || !body.sourceSystem || !body.targetSystem) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          '缺少必填字段: eventId, eventType, sourceSystem, targetSystem',
        );
      }

      const source = body.sourceSystem.toUpperCase();
      const target = body.targetSystem.toUpperCase();
      if (!isSystemCode(source) || !isSystemCode(target)) {
        throw new AppError(400, 'INVALID_SYSTEM_CODE', '无效的系统代码 sourceSystem 或 targetSystem');
      }

      const demoFlag = db.getFeatureFlag('FEATURE_DEMO_MODE');
      const allowSimulate = config.appMode === 'demo' || Boolean(demoFlag?.enabled);
      if (body.simulateLostAck && !allowSimulate) {
        throw new AppError(403, 'DEMO_DISABLED', '生产模式禁止模拟回执丢失。');
      }

      const result = eventBus.emit({
        eventId: body.eventId.trim(),
        eventType: body.eventType.trim(),
        sourceSystem: source,
        targetSystem: target,
        mode: body.mode,
        payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
        simulateLostAck: Boolean(body.simulateLostAck),
      });

      recordRequestAudit(db, req, {
        action: 'integration.emit',
        resourceType: 'integration_event',
        resourceId: result.event.eventId,
        sourceSystem: undefined,
        afterSummary: { status: result.event.status, deduplicated: result.deduplicated },
        result: 'success',
      } as Parameters<typeof recordRequestAudit>[2]);

      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/events/:eventId/reconcile',
    requirePermission('integration:reconcile'),
    asyncHandler(async (req, res) => {
      const result = await reconcileEventWithAdapter(
        db,
        eventBus,
        adapter,
        req.params.eventId,
        req.auth?.displayName ?? req.auth?.username ?? 'unknown',
      );
      if (!result.event) {
        throw new AppError(404, 'EVENT_NOT_FOUND', result.action);
      }
      recordRequestAudit(db, req, {
        action: 'integration.reconcile',
        resourceType: 'integration_event',
        resourceId: req.params.eventId,
        afterSummary: { status: result.event.status, checkedRemote: result.checkedRemote },
        result: 'success',
      });
      res.json(result);
    }),
  );

  router.post('/simulate-lost-ack', requirePermission('integration:simulate'), (req, res, next) => {
    try {
      const demoFlag = db.getFeatureFlag('FEATURE_DEMO_MODE');
      const allowSimulate = config.appMode === 'demo' || Boolean(demoFlag?.enabled);
      if (!allowSimulate) {
        throw new AppError(
          403,
          'DEMO_ONLY_ENDPOINT',
          '生产模式下已禁用回执丢失模拟接口（需管理员开启 FEATURE_DEMO_MODE）。',
        );
      }

      const body = (req.body ?? {}) as {
        eventId?: string;
        batchNo?: string;
        woNo?: string;
        qty?: number;
      };
      const suffix = String(Date.now()).slice(-6);
      const eventId = body.eventId?.trim() || `EVT-WMS-DEDUCT-SIM-${suffix}`;
      const result = eventBus.emit({
        eventId,
        eventType: 'INVENTORY_DEDUCT_POST',
        sourceSystem: 'WMS',
        targetSystem: 'ERP',
        mode: 'async_event',
        simulateLostAck: true,
        payload: {
          wo: body.woNo ?? 'DEMO-WO',
          batchNo: body.batchNo ?? 'DEMO-BATCH',
          qty: body.qty ?? 10,
          simulatedScenario: '回执超时丢失演练',
        },
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/outbox', requirePermission('integration:read'), (req, res) => {
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const offset = req.query.offset ? Number(req.query.offset) : 0;

    const result = db.listOutboxJobs({
      ...(statusParam && VALID_OUTBOX_STATUSES.includes(statusParam as OutboxJob['status'])
        ? { status: statusParam as OutboxJob['status'] }
        : {}),
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
      tenantId: req.auth?.tenantId ?? 'default',
    });

    res.json({ jobs: result.items, pagination: result.pagination });
  });

  router.post('/outbox/:id/replay', requirePermission('integration:reconcile'), (req, res, next) => {
    try {
      const job = db.getOutboxJob(req.params.id);
      if (!job) {
        throw new AppError(404, 'OUTBOX_JOB_NOT_FOUND', `未找到 Outbox 任务: ${req.params.id}`);
      }
      const updated = db.updateOutboxJob(job.id, {
        status: 'RETRY_SCHEDULED',
        nextRetryAt: new Date().toISOString(),
        lastError: undefined,
      });
      recordRequestAudit(db, req, {
        action: 'outbox.replay',
        resourceType: 'outbox_job',
        resourceId: job.id,
        beforeSummary: { status: job.status, attemptCount: job.attemptCount },
        afterSummary: { status: updated?.status },
        result: 'success',
      });
      res.json({ job: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/inbound/sync',
    requireServiceScope('integration:inbound'),
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        systemCode?: string;
        records?: Array<{
          recordNo: string;
          title: string;
          status?: string;
          quantity?: number;
          unit?: string;
          batchNo?: string;
          payload?: Record<string, unknown>;
        }>;
      };

      const sourceRecords =
        Array.isArray(body.records) && body.records.length > 0
          ? body.records
          : (await adapter.fetchInboundRecords(body.systemCode)).records;

      const targetCode = (
        body.systemCode && isSystemCode(body.systemCode.toUpperCase())
          ? body.systemCode.toUpperCase()
          : 'ERP'
      ) as SystemCode;

      if (sourceRecords.length === 0) {
        res.json({
          synced: 0,
          skipped: 0,
          adapterConfigured: Boolean(adapter.inboundUrl),
          message: adapter.inboundUrl
            ? '远端入站同步完成，无新增记录。'
            : '未配置 ERP_INBOUND_URL 且请求未携带 records，跳过同步。',
        });
        return;
      }

      let synced = 0;
      let skipped = 0;
      db.withTransaction(() => {
        for (const rawItem of sourceRecords) {
          const raw = rawItem as Record<string, unknown>;
          const recNo = String(raw.recordNo ?? raw.record_no ?? '').trim();
          const title = String(raw.title ?? '').trim();
          if (!recNo || !title) {
            skipped += 1;
            continue;
          }
          const existing = db.getRecordByNo(targetCode, recNo, req.auth?.tenantId ?? 'default');
          if (existing) {
            db.updateRecord(existing.id, {
              title,
              status: typeof raw.status === 'string' ? raw.status : existing.status,
              payload:
                raw.payload && typeof raw.payload === 'object'
                  ? { ...existing.payload, ...(raw.payload as Record<string, unknown>) }
                  : existing.payload,
            });
          } else {
            db.createRecord({
              tenantId: req.auth?.tenantId ?? 'default',
              systemCode: targetCode,
              recordNo: recNo,
              title,
              status: typeof raw.status === 'string' ? raw.status : '入站同步',
              stepIndex: 0,
              priority: 'normal',
              owner: req.auth?.displayName ?? 'inbound-sync',
              batchNo: typeof raw.batchNo === 'string' ? raw.batchNo : undefined,
              quantity: typeof raw.quantity === 'number' ? raw.quantity : undefined,
              unit: typeof raw.unit === 'string' ? raw.unit : undefined,
              isDemo: false,
              payload:
                raw.payload && typeof raw.payload === 'object'
                  ? (raw.payload as Record<string, unknown>)
                  : {},
            });
          }
          synced += 1;
        }
      });

      recordRequestAudit(db, req, {
        action: 'integration.inbound_sync',
        resourceType: 'system_record',
        resourceId: targetCode,
        systemCode: targetCode,
        afterSummary: { synced, skipped },
        result: 'success',
      });

      res.json({ synced, skipped, systemCode: targetCode });
    }),
  );

  router.get('/trace', requirePermission('integration:read'), (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const trace = traceLineage(db, q);
    res.json(trace);
  });

  return router;
}
