import http from 'node:http';
import { createApp } from './app.js';
import { createRealtime } from './realtime.js';

/** Builds the Express app, the HTTP server and the Socket.IO server. */
export function buildServer(config) {
  const app = createApp(config);
  const httpServer = http.createServer(app);
  const realtime = createRealtime(httpServer, config);
  app.locals.realtime = realtime;
  return { app, httpServer, realtime };
}
