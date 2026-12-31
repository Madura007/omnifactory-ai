import type { RequestHandler } from 'express';
import type { AppDatabase } from '../db/database.js';
import { hashPayload } from '../services/cryptoEnvelope.js';
import { sendError } from './errorHandler.js';

export function createIdempotencyMiddleware(
  db: AppDatabase,
  ttlMs = 24 * 60 * 60 * 1000,
): RequestHandler {
  return (req, res, next) => {
    const key = req.header('idempotency-key')?.trim();
    if (!key) {
      next();
      return;
    }

    const tenantId = req.auth?.tenantId ?? 'default';
    const payloadHash = hashPayload({ method: req.method, path: req.originalUrl, body: req.body ?? {} });
    const existing = db.getIdempotencyKey(key, tenantId);

    if (existing && new Date(existing.expiresAt).getTime() > Date.now()) {
      if (existing.payloadHash !== payloadHash) {
        sendError(
          res,
          422,
          'IDEMPOTENCY_PAYLOAD_MISMATCH',
          '相同的 Idempotency-Key 不能用于不同内容的请求。',
          req.requestId ?? 'unknown',
        );
        return;
      }
      res.setHeader('X-Idempotency-Replay', 'true');
      res.status(existing.statusCode).type('application/json').send(existing.responseJson);
      return;
    }

    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode < 500) {
        try {
          db.saveIdempotencyKey({
            tenantId,
            idempotencyKey: key,
            method: req.method,
            route: req.originalUrl,
            payloadHash,
            statusCode: res.statusCode,
            responseJson: JSON.stringify(body),
            expiresAt: new Date(Date.now() + ttlMs).toISOString(),
          });
        } catch {
          // Never fail the primary response if idempotency persistence races
        }
      }
      return originalJson(body);
    };

    next();
  };
}
