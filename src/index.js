import { loadConfig } from './config.js';
import { connectDatabase } from './db.js';
import { buildServer } from './server.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(`[startup] ${err.message}`);
  process.exit(1);
}

console.log(`[startup] Connecting to the database (${config.mongoUri ? 'MONGODB_URI' : 'local'})...`);
let db;
try {
  db = await connectDatabase(config);
} catch (err) {
  console.error(`[startup] Could not connect to MongoDB: ${err.message}`);
  console.error('[startup] Check MONGODB_URI, and that MongoDB Atlas > Network Access allows 0.0.0.0/0.');
  process.exit(1);
}

const { httpServer, realtime } = buildServer(config);

httpServer.listen(config.port, () => {
  console.log(`[startup] Kanso is listening on port ${config.port} (${config.nodeEnv})`);
  console.log(`[startup] Database: ${config.mongoUri ? 'MONGODB_URI' : db.uri}`);
});

async function shutdown(signal) {
  console.log(`${signal} received, shutting down.`);
  realtime.io.close(); // also closes the HTTP server
  await db.stop();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
