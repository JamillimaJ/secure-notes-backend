import cors from 'cors';
import express, { Express } from 'express';
import helmet from 'helmet';
import { getEnv } from './config/env';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler';
import { createAuthRouter } from './modules/auth/auth.routes';
import { createNotesRouter } from './modules/notes/notes.routes';
import { createPostsRouter } from './modules/posts/posts.routes';
import { createUsersRouter } from './modules/users/users.routes';

export function createApp(): Express {
  const app = express();
  const env = getEnv();

  app.set('trust proxy', 1);
  app.use(helmet());

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests without Origin header (curl, server-to-server, supertest).
        if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: false,
    })
  );

  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ data: { status: 'ok' } });
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/notes', createNotesRouter());
  app.use('/api/users', createUsersRouter());
  app.use('/api/posts', createPostsRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
