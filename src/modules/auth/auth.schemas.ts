import { z } from 'zod';

export const interestsArraySchema = z
  .array(z.string().trim().toLowerCase().min(1, 'Interest cannot be empty').max(50))
  .max(30, 'Maximum 30 interests allowed')
  .transform((items) => [...new Set(items)]);

export const emailSchema = z.string().trim().toLowerCase().email('Invalid email address').max(255);

export const registerBodySchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(100),
    email: emailSchema,
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    interests: interestsArraySchema.optional().default([]),
  })
  .strip();

export const loginBodySchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strip();

export const updateProfileBodySchema = z
  .object({
    name: z.string().trim().min(1, 'Name cannot be empty').max(100).optional(),
    interests: interestsArraySchema.optional(),
  })
  .strip()
  .refine((data) => data.name !== undefined || data.interests !== undefined, {
    message: 'At least one of name or interests must be provided',
  });

export type RegisterInput = z.infer<typeof registerBodySchema>;
export type LoginInput = z.infer<typeof loginBodySchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileBodySchema>;
