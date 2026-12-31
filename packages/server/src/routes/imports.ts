import { Router } from 'express';
import { SYSTEM_CODES, type SystemCode } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { requirePermission } from '../middleware/authMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordRequestAudit } from '../services/auditService.js';
import { commitImport, rollbackImport, stageImport } from '../services/importService.js';

export function createImportsRouter(db: AppDatabase): Router {
  const router = Router();

  router.get('/', requirePermission('imports:read'), (req, res) => {
    const batches = db.listImportBatches(req.auth?.tenantId ?? 'default');
    res.json({ batches });
  });

  router.post('/stage', requirePermission('imports:write'), (req, res, next) => {
    try {
      const body = (req.body ?? {}) as {
        entityType?: string;
        systemCode?: string;
        fileName?: string;
        format?: 'json' | 'csv';
        rows?: Array<Record<string, unknown>>;
        content?: string;
      };
      const code = String(body.systemCode ?? '').toUpperCase();
      if (!(SYSTEM_CODES as string[]).includes(code)) {
        throw new AppError(400, 'INVALID_SYSTEM_CODE', `请提供有效的 systemCode（当前: ${code || '空'}）。`);
      }

      const batch = stageImport(db, {
        tenantId: req.auth?.tenantId ?? 'default',
        entityType: body.entityType,
        systemCode: code as SystemCode,
        fileName: body.fileName,
        format: body.format,
        rows: body.rows,
        content: body.content,
        createdBy: req.auth?.displayName ?? req.auth?.username ?? 'unknown',
      });

      recordRequestAudit(db, req, {
        action: 'import.stage',
        resourceType: 'import_batch',
        resourceId: batch.id,
        systemCode: code as SystemCode,
        afterSummary: { totalRows: batch.totalRows, validRows: batch.validRows, errorRows: batch.errorRows },
        result: 'success',
      });

      res.status(201).json({ batch });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:batchId/commit', requirePermission('imports:commit'), (req, res, next) => {
    try {
      const result = commitImport(
        db,
        req.params.batchId,
        req.auth?.displayName ?? req.auth?.username ?? 'unknown',
        req.auth?.tenantId ?? 'default',
      );
      recordRequestAudit(db, req, {
        action: 'import.commit',
        resourceType: 'import_batch',
        resourceId: req.params.batchId,
        systemCode: result.batch.systemCode,
        afterSummary: { committedCount: result.committedCount },
        result: 'success',
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:batchId/rollback', requirePermission('imports:rollback'), (req, res, next) => {
    try {
      const result = rollbackImport(
        db,
        req.params.batchId,
        req.auth?.displayName ?? req.auth?.username ?? 'unknown',
        req.auth?.tenantId ?? 'default',
      );
      recordRequestAudit(db, req, {
        action: 'import.rollback',
        resourceType: 'import_batch',
        resourceId: req.params.batchId,
        systemCode: result.batch.systemCode,
        afterSummary: { removedCount: result.removedCount },
        result: 'success',
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
