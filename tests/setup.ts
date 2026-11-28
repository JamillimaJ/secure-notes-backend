import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { Note } from '../src/models/Note';
import { Post } from '../src/models/Post';
import { User } from '../src/models/User';

let mongoServer: MongoMemoryServer | null = null;

export async function startTestDatabase(): Promise<void> {
  mongoServer = await MongoMemoryServer.create({
    binary: {
      version: '7.0.14',
    },
  });

  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = mongoServer.getUri();
  process.env.JWT_SECRET = 'test-secret-key-must-be-at-least-32-characters-long';
  process.env.JWT_EXPIRES_IN = '1h';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.BCRYPT_ROUNDS = '4';
  resetEnvCache();

  await connectDatabase(process.env.MONGODB_URI);

  // Ensure all explicit schema.index() definitions exist before any test or explain assertion runs.
  await Promise.all([User.init(), Note.init(), Post.init()]);
}

export async function clearTestDatabase(): Promise<void> {
  await Promise.all([Note.deleteMany({}), Post.deleteMany({}), User.deleteMany({})]);
}

export async function stopTestDatabase(): Promise<void> {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
    mongoServer = null;
  }
}
