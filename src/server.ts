import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/db';
import { getEnv } from './config/env';
import { Note } from './models/Note';
import { Post } from './models/Post';
import { User } from './models/User';

async function bootstrap(): Promise<void> {
  const env = getEnv();
  await connectDatabase(env.MONGODB_URI);

  // Ensure all explicit schema.index() definitions are synchronized on startup.
  await Promise.all([User.init(), Note.init(), Post.init()]);

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
