import { Router } from 'express';
import {
  SYSTEMS,
  SYSTEM_CODES,
  SYSTEM_MAP,
  type SystemCode,
  type SystemRecord,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { requireActiveSystem, requirePermission } from '../middleware/authMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { createIdempotencyMiddleware } from '../middleware/idempotency.js';
import { recordRequestAudit } from '../services/auditService.js';
import type { EventBus } from '../services/eventBus.js';
import { recordWorkflowLineageEdge } from '../services/traceability.js';

function parseSystemCode(raw: string): SystemCode | null {
  const upper = raw.toUpperCase();
  if ((SYSTEM_CODES as string[]).includes(upper)) return upper as SystemCode;
  return null;
}

const STEP_STATUS_FALLBACK: Record<number, string> = {
  0: '草稿待发起',
  1: '已审核准备',
  2: '执行处理中',
  3: '核验确认中',
  4: '已闭环完成',
};

const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'critical']);

export function createSystemsRouter(db: AppDatabase, eventBus: EventBus): Router {
  const router = Router();
  const idempotency = createIdempotencyMiddleware(db);
  const activeSystemGuard = requireActiveSystem(db, (req) => parseSystemCode(req.params.code));
  const excludeDemo = db.appMode === 'production';

  router.get('/', requirePermission('systems:read'), (req, res) => {
    const tenantId = req.auth?.tenantId ?? 'default';
    const config = db.getTenantConfig(tenantId);
    const enabledSet = new Set<SystemCode>(config.selectedSystems);
    // Single GROUP BY query (no N+1!)
    const counts = db.getSystemRecordCounts(excludeDemo, tenantId);
    const items = SYSTEMS.map((def) => ({
      ...def,
      recordCount: counts[def.code] ?? 0,
      enabled: enabledSet.has(def.code),
    }));
    res.json({ systems: items, activeSystems: config.selectedSystems });
  });

  router.get('/:code/records', requirePermission('systems:read'), (req, res, next) => {
    try {
      const code = parseSystemCode(req.params.code);
      if (!code) {
        throw new AppError(404, 'UNKNOWN_SYSTEM', `未知系统代码: ${req.params.code}`);
      }

      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const offset = req.query.offset ? Number(req.query.offset) : 0;

      const result = db.listRecordsPaginated(code, {
        status,
        search,
        cursor,
        limit: Number.isFinite(limit) ? limit : 50,
        offset: Number.isFinite(offset) ? offset : 0,
        excludeDemo,
        tenantId: req.auth?.tenantId ?? 'default',
      });

      res.json({
        systemCode: code,
        definition: SYSTEM_MAP[code],
        records: result.items,
        pagination: result.pagination,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:code/records',
    requirePermission('systems:write'),
    activeSystemGuard,
    idempotency,
    (req, res, next) => {
    try {
      const code = parseSystemCode(req.params.code);
      if (!code) {
        throw new AppError(404, 'UNKNOWN_SYSTEM', `未知系统代码: ${req.params.code}`);
      }

      const body = (req.body ?? {}) as Partial<SystemRecord>;
      if (!body.title || typeof body.title !== 'string' || !body.title.trim()) {
        throw new AppError(400, 'VALIDATION_ERROR', '缺少必填字段 title。');
      }

      const priority =
        body.priority && VALID_PRIORITIES.has(body.priority) ? body.priority : 'normal';
      const recordNo =
        typeof body.recordNo === 'string' && body.recordNo.trim()
          ? body.recordNo.trim()
          : `${code}-${new Date().getUTCFullYear()}-${String(Date.now()).slice(-6)}`;

      const created = db.withTransaction(() => {
        const rec = db.createRecord({
          tenantId: req.auth?.tenantId ?? 'default',
          systemCode: code,
          recordNo,
          title: body.title!.trim().slice(0, 200),
          status: body.status?.trim() || SYSTEM_MAP[code].workflowSteps[0] || '已创建',
          stepIndex:
            typeof body.stepIndex === 'number' ? Math.max(0, Math.min(4, body.stepIndex)) : 0,
          priority,
          owner: body.owner?.trim() || req.auth?.displayName || '当前用户',
          dueDate: body.dueDate,
          version: body.version,
          batchNo: body.batchNo,
          quantity: typeof body.quantity === 'number' ? body.quantity : undefined,
          unit: body.unit,
          isDemo: false,
          payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
        });

        recordRequestAudit(db, req, {
          action: 'record.create',
          resourceType: 'system_record',
          resourceId: rec.id,
          systemCode: code,
          afterSummary: { recordNo: rec.recordNo, title: rec.title, status: rec.status },
          result: 'success',
        });
        return rec;
      });

      res.status(201).json({ record: created });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/:code/records/:id',
    requirePermission('systems:write'),
    activeSystemGuard,
    (req, res, next) => {
    try {
      const code = parseSystemCode(req.params.code);
      if (!code) {
        throw new AppError(404, 'UNKNOWN_SYSTEM', `未知系统代码: ${req.params.code}`);
      }

      const existing = db.getRecord(req.params.id);
      if (!existing || existing.systemCode !== code) {
        throw new AppError(404, 'RECORD_NOT_FOUND', `在 ${code} 中未找到单据: ${req.params.id}`);
      }

      const body = (req.body ?? {}) as Partial<SystemRecord> & { rowVersion?: number };
      const expectedRowVersion =
        body.rowVersion !== undefined ? Number(body.rowVersion) : undefined;

      const updated = db.withTransaction(() => {
        const rec = db.updateRecord(existing.id, {
          ...(body.recordNo !== undefined ? { recordNo: body.recordNo } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.stepIndex !== undefined
            ? { stepIndex: Math.max(0, Math.min(4, body.stepIndex)) }
            : {}),
          ...(body.priority && VALID_PRIORITIES.has(body.priority)
            ? { priority: body.priority }
            : {}),
          ...(body.owner !== undefined ? { owner: body.owner } : {}),
          ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
          ...(body.version !== undefined ? { version: body.version } : {}),
          ...(body.batchNo !== undefined ? { batchNo: body.batchNo } : {}),
          ...(body.quantity !== undefined ? { quantity: body.quantity } : {}),
          ...(body.unit !== undefined ? { unit: body.unit } : {}),
          ...(body.payload !== undefined ? { payload: body.payload } : {}),
          expectedRowVersion,
        });

        recordRequestAudit(db, req, {
          action: 'record.update',
          resourceType: 'system_record',
          resourceId: existing.id,
          systemCode: code,
          beforeSummary: { status: existing.status, stepIndex: existing.stepIndex, rowVersion: existing.rowVersion },
          afterSummary: { status: rec?.status, stepIndex: rec?.stepIndex, rowVersion: rec?.rowVersion },
          result: 'success',
        });
        return rec;
      });

      res.json({ record: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:code/records/:id/advance',
    requirePermission('systems:advance'),
    activeSystemGuard,
    idempotency,
    (req, res, next) => {
      try {
        const code = parseSystemCode(req.params.code);
        if (!code) {
          throw new AppError(404, 'UNKNOWN_SYSTEM', `未知系统代码: ${req.params.code}`);
        }

        const existing = db.getRecord(req.params.id);
        if (!existing || existing.systemCode !== code) {
          throw new AppError(404, 'RECORD_NOT_FOUND', `在 ${code} 中未找到单据: ${req.params.id}`);
        }

        const body = (req.body ?? {}) as { rowVersion?: number };
        const expectedRowVersion =
          body.rowVersion !== undefined ? Number(body.rowVersion) : undefined;

        const def = SYSTEM_MAP[code];
        const maxStep = Math.max(0, Math.min(4, def.workflowSteps.length - 1));
        const nextStep = Math.min(maxStep, existing.stepIndex + 1);
        const stepLabel = def.workflowSteps[nextStep] ?? STEP_STATUS_FALLBACK[nextStep] ?? '已推进';
        const nextStatus = nextStep === maxStep ? `已完成(${stepLabel})` : stepLabel;

        const result = db.withTransaction(() => {
          const nextPayload = { ...existing.payload };
          if (typeof nextPayload.progressPct === 'number') {
            nextPayload.progressPct = nextStep === maxStep ? 100 : Math.min(95, (nextStep + 1) * 20);
          }
          nextPayload.lastAdvancedAt = new Date().toISOString();
          nextPayload.lastAdvancedStep = stepLabel;

          const updated = db.updateRecord(existing.id, {
            stepIndex: nextStep,
            status: nextStatus,
            payload: nextPayload,
            expectedRowVersion,
          });

          const peer = def.downstream[0]?.peer ?? 'ERP';
          const eventResult = eventBus.emit({
            eventId: `EVT-${code}-ADV-${existing.recordNo}-S${nextStep}`,
            eventType: 'WORKFLOW_STEP_ADVANCED',
            sourceSystem: code,
            targetSystem: peer,
            mode: 'async_event',
            payload: {
              recordNo: existing.recordNo,
              fromStep: existing.stepIndex,
              toStep: nextStep,
              stepName: stepLabel,
            },
          });

          if (existing.batchNo && existing.recordNo !== existing.batchNo) {
            recordWorkflowLineageEdge(db, {
              tenantId: req.auth?.tenantId ?? 'default',
              fromNode: existing.batchNo,
              fromLabel: `批次 ${existing.batchNo}`,
              fromType: 'raw_batch',
              fromSystem: code,
              toNode: existing.recordNo,
              toLabel: existing.title,
              toType: code === 'MES' ? 'work_order' : code === 'TMS' ? 'shipment' : 'prod_batch',
              toSystem: code,
              relation: `工序推进:${stepLabel}`,
              quantity: existing.quantity,
              unit: existing.unit,
            });
          }

          recordRequestAudit(db, req, {
            action: 'record.advance',
            resourceType: 'system_record',
            resourceId: existing.id,
            systemCode: code,
            beforeSummary: { stepIndex: existing.stepIndex, status: existing.status },
            afterSummary: { stepIndex: nextStep, status: nextStatus, eventId: eventResult.event.eventId },
            result: 'success',
          });

          return { updated, eventResult };
        });

        res.json({
          record: result.updated,
          stepLabel,
          alreadyFinal: existing.stepIndex === maxStep,
          event: result.eventResult.event,
          outboxJob: result.eventResult.outboxJob,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:code/records/:id',
    requirePermission('systems:delete'),
    activeSystemGuard,
    (req, res, next) => {
    try {
      const code = parseSystemCode(req.params.code);
      if (!code) {
        throw new AppError(404, 'UNKNOWN_SYSTEM', `未知系统代码: ${req.params.code}`);
      }

      const existing = db.getRecord(req.params.id);
      if (!existing || existing.systemCode !== code) {
        throw new AppError(404, 'RECORD_NOT_FOUND', `在 ${code} 中未找到单据: ${req.params.id}`);
      }

      const deleted = db.withTransaction(() => {
        const ok = db.softDeleteRecord(existing.id, req.auth?.tenantId ?? 'default');
        recordRequestAudit(db, req, {
          action: 'record.soft_delete',
          resourceType: 'system_record',
          resourceId: existing.id,
          systemCode: code,
          beforeSummary: { recordNo: existing.recordNo, title: existing.title },
          result: ok ? 'success' : 'failed',
        });
        return ok;
      });

      res.json({ deleted, id: existing.id, softDeleted: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
