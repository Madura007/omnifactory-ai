import { Router } from 'express';
import type { AppConfig } from '../config/env.js';
import type { AppDatabase } from '../db/database.js';
import { metrics } from '../observability/metrics.js';

export function createHealthRouter(db: AppDatabase, config: AppConfig): Router {
  const router = Router();

  // Liveness probe: ZERO database queries (stays fast even if DB is busy)
  router.get('/live', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'omnifactory-server',
      appMode: config.appMode,
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // Readiness probe: checks DB connectivity & schema version parity
  router.get('/ready', (_req, res) => {
    const readiness = db.isReady();
    if (!readiness.ok) {
      res.status(503).json({
        status: 'not_ready',
        service: 'omnifactory-server',
        schemaVersion: readiness.schemaVersion,
        latestVersion: readiness.latestVersion,
        error: readiness.error,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    res.json({
      status: 'ready',
      service: 'omnifactory-server',
      appMode: config.appMode,
      schemaVersion: readiness.schemaVersion,
      latestVersion: readiness.latestVersion,
      eventLoopLagMs: metrics.getEventLoopLagMs(),
      timestamp: new Date().toISOString(),
    });
  });

  // Compatibility health endpoint (includes appMode for login UI hints)
  router.get('/', (_req, res) => {
    const readiness = db.isReady();
    const tenant = readiness.ok ? db.getTenantConfig() : null;
    res.status(readiness.ok ? 200 : 503).json({
      status: readiness.ok ? 'ok' : 'degraded',
      service: 'omnifactory-server',
      appMode: config.appMode,
      activeSystemsCount: tenant?.selectedSystems.length ?? 0,
      schemaVersion: readiness.schemaVersion,
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
