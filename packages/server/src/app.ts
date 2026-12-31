import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import { createDatabase, type AppDatabase } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { createEventBus, type EventBus } from './services/eventBus.js';
import { createWorkspaceRouter } from './routes/workspace.js';
import { createSystemsRouter } from './routes/systems.js';
import { createIntegrationRouter } from './routes/integration.js';
import { createAnalyticsRouter } from './routes/analytics.js';
import { createAiRouter } from './routes/ai.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AppInstance {
  app: Express;
  db: AppDatabase;
  eventBus: EventBus;
}

export function createApp(dbPath?: string): AppInstance {
  const db = createDatabase(dbPath);
  seedDatabase(db);
  const eventBus = createEventBus(db);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const config = db.getTenantConfig();
    res.json({
      status: 'ok',
      service: 'omnifactory-server',
      activeSystemsCount: config.selectedSystems.length,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/workspace', createWorkspaceRouter(db));
  app.use('/api/systems', createSystemsRouter(db, eventBus));
  app.use('/api/integration', createIntegrationRouter(db, eventBus));
  app.use('/api/analytics', createAnalyticsRouter(db));
  app.use('/api/ai', createAiRouter(db, eventBus));

  // Production static serving for built web frontend
  const webDistDir = path.resolve(__dirname, '..', '..', 'web', 'dist');
  const indexHtml = path.join(webDistDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(webDistDir));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(indexHtml);
    });
  }

  return { app, db, eventBus };
}
