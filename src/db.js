import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';

mongoose.set('strictQuery', true);

/**
 * Connects to MongoDB. With no MONGODB_URI outside production, starts a local
 * MongoDB with mongodb-memory-server so the app runs with zero setup (no Docker).
 * Local data is kept in .data/db between restarts.
 */
export async function connectDatabase(config) {
  if (config.mongoUri) {
    // Fail within 15s (instead of 30s) so a blocked connection shows up quickly in the logs.
    await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 15_000 });
    return { uri: config.mongoUri, stop: () => mongoose.disconnect() };
  }

  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const dbPath = path.resolve('.data', 'db');
  fs.mkdirSync(dbPath, { recursive: true });
  const server = await MongoMemoryServer.create({
    instance: { dbPath, storageEngine: 'wiredTiger' },
    // Reuse the binary that `npm install` already downloaded.
    binary: { downloadDir: path.join(import.meta.dirname, '..', 'node_modules', '.cache', 'mongodb-memory-server') },
  });
  const uri = server.getUri('kanso');
  await mongoose.connect(uri);
  return {
    uri: 'local mongodb-memory-server (.data/db)',
    stop: async () => {
      await mongoose.disconnect();
      await server.stop({ doCleanup: false });
    },
  };
}
