import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate } from '../../middlewares/auth';
import { validate } from '../../middlewares/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as authController from './auth.controller';
import { loginBodySchema, registerBodySchema, updateProfileBodySchema } from './auth.schemas';

export function createAuthRouter(): Router {
  const router = Router();

  const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === 'test' ? 1000 : 50,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many authentication attempts, please try again later',
      },
    },
  });

  router.post(
    '/register',
    authRateLimiter,
    validate({ body: registerBodySchema }),
    asyncHandler(authController.register)
  );

  router.post(
    '/login',
    authRateLimiter,
    validate({ body: loginBodySchema }),
    asyncHandler(authController.login)
  );

  router.get('/me', authenticate, asyncHandler(authController.getMe));

  router.patch(
    '/me',
    authenticate,
    validate({ body: updateProfileBodySchema }),
    asyncHandler(authController.updateMe)
  );

  return router;
}
