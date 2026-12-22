import { loadConfig } from './config.js';
import { connectDatabase } from './db.js';
import { buildServer } from './server.js';

const config = loadConfig();
const db = await connectDatabase(config);
const { httpServer, realtime } = buildServer(config);

httpServer.listen(config.port, () => {
  console.log(`Kanso running at http://localhost:${config.port} (${config.nodeEnv})`);
  console.log(`Database: ${config.mongoUri ? 'MONGODB_URI' : db.uri}`);
});

async function shutdown(signal) {
  console.log(`${signal} received, shutting down.`);
  realtime.io.close(); // also closes the HTTP server
  await db.stop();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
