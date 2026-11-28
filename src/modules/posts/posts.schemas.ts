import { z } from 'zod';
import { objectIdSchema } from '../../utils/pagination';

export const createPostBodySchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(200),
    body: z.string().trim().min(1, 'Body is required').max(10000),
  })
  .strip();

export const postIdParamsSchema = z.object({
  id: objectIdSchema,
});

export type CreatePostInput = z.infer<typeof createPostBodySchema>;
