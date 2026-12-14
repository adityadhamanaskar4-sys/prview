import { connectDB, disconnectDB } from '../core/db.js';
import { Preview } from '../models/Preview.js';
import { createWakeProxyApp } from '../server/wakeProxy.js';

export async function serveCommand(options = {}) {
  const port = Number(options.port || process.env.PORT || 3001);
  await connectDB();

  const app = createWakeProxyApp({
    Preview,
    healthcheckPath: options.healthcheckPath || '/healthz',
  });

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`PRView wake proxy & API listening on http://0.0.0.0:${port}`);
  });

  const shutdown = async () => {
    server.close();
    await disconnectDB();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
