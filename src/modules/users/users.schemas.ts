import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination';
import { emailSchema, interestsArraySchema } from '../auth/auth.schemas';

export const userIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const userPostsParamsSchema = z.object({
  userId: objectIdSchema,
});

export const listUsersQuerySchema = paginationQuerySchema;

export const usersByInterestsQuerySchema = paginationQuerySchema.extend({
  interest: z.string().trim().toLowerCase().min(1).max(50).optional(),
});

export const searchUsersQuerySchema = z.object({
  q: z.string().trim().min(1, 'Search query is required').max(100),
  limit: z.coerce.number().int().min(1).max(20).default(8),
});

export const adminCreateUserBodySchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(100),
    email: emailSchema,
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    role: z.enum(['user', 'admin']).default('user'),
    interests: interestsArraySchema.optional().default([]),
  })
  .strip();

export const adminUpdateUserBodySchema = z
  .object({
    name: z.string().trim().min(1, 'Name cannot be empty').max(100).optional(),
    email: emailSchema.optional(),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128).optional(),
    role: z.enum(['user', 'admin']).optional(),
    interests: interestsArraySchema.optional(),
  })
  .strip()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.email !== undefined ||
      data.password !== undefined ||
      data.role !== undefined ||
      data.interests !== undefined,
    { message: 'At least one field must be provided for update' }
  );

export type AdminCreateUserInput = z.infer<typeof adminCreateUserBodySchema>;
export type AdminUpdateUserInput = z.infer<typeof adminUpdateUserBodySchema>;
