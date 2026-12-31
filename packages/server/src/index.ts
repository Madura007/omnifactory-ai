import { createApp } from './app.js';
import { assertNodeVersion, loadConfig } from './config/env.js';
import { logger, setLogLevel } from './observability/logger.js';

assertNodeVersion(22, 5);
const config = loadConfig();
setLogLevel(config.logLevel);

const { app, db } = createApp(config.dbPath, { appMode: config.appMode, config });

const server = app.listen(config.port, config.host, () => {
  logger.info('OmniFactory API server started', {
    host: config.host,
    port: config.port,
    appMode: config.appMode,
    nodeVersion: process.versions.node,
  });
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Graceful shutdown initiated', { signal });

  const forceTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out after 30s; forcing exit');
    process.exit(1);
  }, 30_000);
  forceTimer.unref?.();

  server.close(() => {
    clearTimeout(forceTimer);
    db.close();
    logger.info('OmniFactory API server stopped cleanly');
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
