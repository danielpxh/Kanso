import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { loadConfig } from '../src/config.js';
import { buildServer } from '../src/server.js';

/** Starts an in-memory MongoDB and a fresh app for one test file. */
export async function startTestServer(overrides = {}) {
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('kanso-test'));
  await mongoose.connection.syncIndexes();
  const config = loadConfig({ nodeEnv: 'test', rateLimit: false, bcryptRounds: 4, jwtSecret: 'test-secret-that-is-long-enough-1234', ...overrides });
  const { app, httpServer, realtime } = buildServer(config);

  return {
    app,
    httpServer,
    realtime,
    config,
    async reset() {
      const collections = await mongoose.connection.db.collections();
      await Promise.all(collections.map((c) => c.deleteMany({})));
    },
    async stop() {
      await new Promise((resolve) => realtime.io.close(() => resolve()));
      await mongoose.disconnect();
      await mongo.stop();
    },
  };
}

let counter = 0;

/** Registers a user and returns a cookie-keeping agent plus the raw cookie. */
export async function signUp(app, name = 'Test User') {
  counter += 1;
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}.${counter}@example.com`;
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({ name, email, password: 'correct-horse-9' }).expect(201);
  const cookie = res.headers['set-cookie'][0].split(';')[0];
  return { agent, cookie, user: res.body.user, email };
}

/** Creates a board and returns it with its default lists. */
export async function createBoard(agent, title = 'Launch plan') {
  const created = await agent.post('/api/boards').send({ title }).expect(201);
  const full = await agent.get(`/api/boards/${created.body.board.id}`).expect(200);
  return full.body;
}
