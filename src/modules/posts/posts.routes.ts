import { Router } from 'express';
import { authenticate } from '../../middlewares/auth';
import { validate } from '../../middlewares/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as postsController from './posts.controller';
import { createPostBodySchema, listPostsQuerySchema, postIdParamsSchema } from './posts.schemas';

export function createPostsRouter(): Router {
  const router = Router();

  router.use(authenticate);

  router.post(
    '/',
    validate({ body: createPostBodySchema }),
    asyncHandler(postsController.createPost)
  );

  router.get(
    '/',
    validate({ query: listPostsQuerySchema }),
    asyncHandler(postsController.listAllPosts)
  );

  router.get(
    '/:id',
    validate({ params: postIdParamsSchema }),
    asyncHandler(postsController.getPostById)
  );

  router.delete(
    '/:id',
    validate({ params: postIdParamsSchema }),
    asyncHandler(postsController.deletePost)
  );

  return router;
}
