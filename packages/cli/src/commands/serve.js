import { connectDB, disconnectDB } from '../core/db.js';
import { Preview } from '../models/Preview.js';
import { createWakeProxyApp } from '../server/wakeProxy.js';

export async function serveCommand(options = {}) {
  const port = Number(options.port || process.env.PORT || 3001);
  const bindHost = options.bind || process.env.PRVIEW_BIND_HOST || '0.0.0.0';
  const adminToken = process.env.PRVIEW_ADMIN_TOKEN;
  if (!adminToken) {
    throw new Error('PRVIEW_ADMIN_TOKEN must be set before starting the control API');
  }
  await connectDB();

  const app = createWakeProxyApp({
    Preview,
    healthcheckPath: options.healthcheckPath || '/healthz',
    adminToken,
    allowedOrigins: (process.env.PRVIEW_ALLOWED_ORIGINS || '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  });

  const server = app.listen(port, bindHost, () => {
    console.log(`PRView wake proxy & API listening on http://${bindHost}:${port}`);
  });

  const shutdown = async () => {
    server.close();
    await disconnectDB();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
