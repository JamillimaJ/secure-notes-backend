import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination';

export const createNoteBodySchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(200),
    content: z.string().trim().min(1, 'Content is required').max(10000),
  })
  .strip();

export const updateNoteBodySchema = z
  .object({
    title: z.string().trim().min(1, 'Title cannot be empty').max(200).optional(),
    content: z.string().trim().min(1, 'Content cannot be empty').max(10000).optional(),
  })
  .strip()
  .refine((data) => data.title !== undefined || data.content !== undefined, {
    message: 'At least one of title or content must be provided',
  });

export const noteIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listNotesQuerySchema = paginationQuerySchema;

export type CreateNoteInput = z.infer<typeof createNoteBodySchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteBodySchema>;
