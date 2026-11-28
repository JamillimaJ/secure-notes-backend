import { Router } from 'express';
import { authenticate, requireRole } from '../../middlewares/auth';
import { validate } from '../../middlewares/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { paginationQuerySchema } from '../../utils/pagination';
import * as usersController from './users.controller';
import {
  adminCreateUserBodySchema,
  adminUpdateUserBodySchema,
  listUsersQuerySchema,
  searchUsersQuerySchema,
  userIdParamsSchema,
  userPostsParamsSchema,
  usersByInterestsQuerySchema,
} from './users.schemas';

export function createUsersRouter(): Router {
  const router = Router();

  router.use(authenticate);

  // Static & specific sub-resource routes registered strictly BEFORE /:id.
  router.get(
    '/search',
    validate({ query: searchUsersQuerySchema }),
    asyncHandler(usersController.searchUsers)
  );

  router.get(
    '/by-interests',
    validate({ query: usersByInterestsQuerySchema }),
    asyncHandler(usersController.getUsersByInterests)
  );

  router.get(
    '/:userId/posts',
    validate({ params: userPostsParamsSchema, query: paginationQuerySchema }),
    asyncHandler(usersController.getUserPosts)
  );

  // Admin user management endpoints.
  router.get(
    '/',
    requireRole('admin'),
    validate({ query: listUsersQuerySchema }),
    asyncHandler(usersController.listUsers)
  );

  router.post(
    '/',
    requireRole('admin'),
    validate({ body: adminCreateUserBodySchema }),
    asyncHandler(usersController.createUser)
  );

  router.get(
    '/:id',
    validate({ params: userIdParamsSchema }),
    asyncHandler(usersController.getUserById)
  );

  router.patch(
    '/:id',
    requireRole('admin'),
    validate({ params: userIdParamsSchema, body: adminUpdateUserBodySchema }),
    asyncHandler(usersController.updateUser)
  );

  router.delete(
    '/:id',
    requireRole('admin'),
    validate({ params: userIdParamsSchema }),
    asyncHandler(usersController.deleteUser)
  );

  return router;
}
