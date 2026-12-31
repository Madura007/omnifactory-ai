import { createApp } from './app.js';

const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '0.0.0.0';

const { app, db } = createApp();

const server = app.listen(port, host, () => {
  console.log(`[OmniFactory Server] listening on http://${host}:${port}`);
});

function shutdown(signal: string): void {
  console.log(`[OmniFactory Server] received ${signal}, closing gracefully...`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
