import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type RequestHandler } from 'express';
import type { AppMode } from '@omnifactory/shared';
import { loadConfig, type AppConfig } from './config/env.js';
import { createDatabase, type AppDatabase } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { createAuthMiddleware, requireRole } from './middleware/authMiddleware.js';
import { createErrorHandler, notFoundHandler, sendError } from './middleware/errorHandler.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createSecurityHeadersMiddleware } from './middleware/securityHeaders.js';
import { logger, setLogLevel } from './observability/logger.js';
import { metrics } from './observability/metrics.js';
import { createAdminRouter } from './routes/admin.js';
import { createAiRouter } from './routes/ai.js';
import { createAnalyticsRouter } from './routes/analytics.js';
import { createAuthRouter } from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createImportsRouter } from './routes/imports.js';
import { createIntegrationRouter } from './routes/integration.js';
import { createSystemsRouter } from './routes/systems.js';
import { createTelemetryRouter } from './routes/telemetry.js';
import { createWorkspaceRouter } from './routes/workspace.js';
import { createEventBus, type EventBus } from './services/eventBus.js';
import { createHttpErpAdapter, type ErpAdapter } from './services/httpErpAdapter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface CreateAppOptions {
  appMode?: AppMode;
  config?: Partial<AppConfig>;
  erpAdapter?: ErpAdapter;
  skipSeed?: boolean;
}

export interface AppInstance {
  app: Express;
  db: AppDatabase;
  eventBus: EventBus;
  config: AppConfig;
  erpAdapter: ErpAdapter;
}

export function createApp(dbPath?: string, options: CreateAppOptions = {}): AppInstance {
  const config = loadConfig({
    ...(dbPath !== undefined ? { dbPath } : {}),
    ...(options.appMode ? { appMode: options.appMode } : {}),
    ...(options.config ?? {}),
  });
  setLogLevel(config.logLevel);

  const db = createDatabase(config.dbPath, { appMode: config.appMode });
  if (!options.skipSeed) {
    seedDatabase(db, {
      appMode: config.appMode,
      bootstrapAdminPassword: config.bootstrapAdminPassword,
    });
  }

  const erpAdapter = options.erpAdapter ?? createHttpErpAdapter(config);
  const eventBus = createEventBus(db, { targetUrl: erpAdapter.outboundUrl });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use(requestIdMiddleware);
  app.use(createSecurityHeadersMiddleware(config));
  app.use(express.json({ limit: '2mb' }));

  // Structured access logging + HTTP metrics
  app.use((req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const durationMs = performance.now() - start;
      const route = req.route?.path
        ? `${req.baseUrl}${String(req.route.path)}`
        : req.path.replace(/\/[a-f0-9-]{8,}/gi, '/:id');
      metrics.recordHttpRequest(req.method, route, res.statusCode, durationMs);
      if (!req.path.startsWith('/assets/') && req.path !== '/api/health/live' && req.path !== '/api/v1/health/live') {
        logger.info('http_request', {
          requestId: req.requestId,
          userId: req.auth?.userId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Number(durationMs.toFixed(1)),
        });
      }
    });
    next();
  });

  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 300,
    keyPrefix: 'api',
    message: 'API 请求频率超限，请稍后再试。',
  });
  const aiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 40,
    keyPrefix: 'ai',
    message: 'AI 协同请求过于频繁，请稍后再试。',
  });

  const authMiddleware = createAuthMiddleware(db);

  // Metrics endpoint: protected by METRICS_TOKEN OR admin session
  const metricsGuard: RequestHandler = (req, res, next) => {
    const headerToken = req.header('x-metrics-token')?.trim();
    const bearer = req.header('authorization')?.toLowerCase().startsWith('bearer ')
      ? req.header('authorization')!.slice(7).trim()
      : '';
    if (config.metricsToken && (headerToken === config.metricsToken || bearer === config.metricsToken)) {
      next();
      return;
    }
    authMiddleware(req, res, () => {
      requireRole('admin')(req, res, next);
    });
  };
  app.get('/metrics', metricsGuard, (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(metrics.renderPrometheus());
  });

  // Build shared routers mounted under both /api/v1 and /api
  const healthRouter = createHealthRouter(db, config);
  const authRouter = createAuthRouter(db, config);
  const telemetryRouter = createTelemetryRouter(db);
  const workspaceRouter = createWorkspaceRouter(db);
  const systemsRouter = createSystemsRouter(db, eventBus);
  const importsRouter = createImportsRouter(db);
  const integrationRouter = createIntegrationRouter(db, eventBus, erpAdapter, config);
  const analyticsRouter = createAnalyticsRouter(db);
  const aiRouter = createAiRouter(db, eventBus, config);
  const adminRouter = createAdminRouter(db, config);

  const mountApi = (prefix: string): void => {
    // Public endpoints
    app.use(`${prefix}/health`, healthRouter);
    app.use(`${prefix}/auth`, authRouter);
    app.use(`${prefix}/telemetry`, telemetryRouter);

    // Rate-limited authenticated endpoints
    app.use(`${prefix}/workspace`, apiLimiter, authMiddleware, workspaceRouter);
    app.use(`${prefix}/systems`, apiLimiter, authMiddleware, systemsRouter);
    app.use(`${prefix}/imports`, apiLimiter, authMiddleware, importsRouter);
    app.use(`${prefix}/integration`, apiLimiter, authMiddleware, integrationRouter);
    app.use(`${prefix}/analytics`, apiLimiter, authMiddleware, analyticsRouter);
    app.use(`${prefix}/ai`, aiLimiter, authMiddleware, aiRouter);
    app.use(`${prefix}/admin`, apiLimiter, authMiddleware, adminRouter);
  };

  mountApi('/api/v1');
  mountApi('/api');

  // Block public exposure of source maps even if placed in dist
  app.use((req, res, next) => {
    if (req.path.endsWith('.map')) {
      sendError(res, 404, 'NOT_FOUND', 'Resource not found.', req.requestId ?? 'unknown');
      return;
    }
    next();
  });

  // Production static serving for built web frontend
  const webDistDir = path.resolve(__dirname, '..', '..', 'web', 'dist');
  const indexHtml = path.join(webDistDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(webDistDir, { index: false }));
    app.get(/^(?!\/(?:api|metrics)(?:\/|$)).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  // Unified 404 and error handlers
  app.use('/api', notFoundHandler);
  app.use(notFoundHandler);
  app.use(createErrorHandler(config.appMode === 'production'));

  return { app, db, eventBus, config, erpAdapter };
}
