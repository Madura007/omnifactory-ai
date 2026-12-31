import { Router } from 'express';
import type { AppDatabase } from '../db/database.js';
import { redactString } from '../observability/logger.js';

export function createTelemetryRouter(db: AppDatabase): Router {
  const router = Router();

  router.post('/client-error', (req, res) => {
    const body = (req.body ?? {}) as {
      message?: string;
      stack?: string;
      route?: string;
      appVersion?: string;
      vitals?: Record<string, unknown>;
      requestId?: string;
    };

    const message = redactString(String(body.message ?? 'Unknown client error').slice(0, 500));
    const stackTruncated = body.stack ? redactString(String(body.stack).slice(0, 2000)) : undefined;
    const route = body.route ? String(body.route).slice(0, 200) : undefined;
    const appVersion = body.appVersion ? String(body.appVersion).slice(0, 40) : undefined;
    const requestId = body.requestId ? String(body.requestId).slice(0, 64) : req.requestId;

    const saved = db.insertTelemetryError({
      tenantId: req.auth?.tenantId ?? 'default',
      userId: req.auth?.userId,
      route,
      message,
      stackTruncated,
      appVersion,
      vitals: body.vitals && typeof body.vitals === 'object' ? body.vitals : undefined,
      requestId,
    });

    res.status(202).json({ accepted: true, id: saved.id });
  });

  return router;
}
