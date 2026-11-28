import { Router } from 'express';
import { authenticate, requireRole } from '../../middlewares/auth';
import { validate } from '../../middlewares/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as notesController from './notes.controller';
import {
  createNoteBodySchema,
  listNotesQuerySchema,
  noteIdParamsSchema,
  updateNoteBodySchema,
} from './notes.schemas';

export function createNotesRouter(): Router {
  const router = Router();

  router.use(authenticate);

  router.post(
    '/',
    validate({ body: createNoteBodySchema }),
    asyncHandler(notesController.createNote)
  );

  router.get(
    '/',
    validate({ query: listNotesQuerySchema }),
    asyncHandler(notesController.listMyNotes)
  );

  // Static route registered strictly BEFORE /:id so Express never parses "all" as an ObjectId.
  router.get(
    '/all',
    requireRole('admin'),
    validate({ query: listNotesQuerySchema }),
    asyncHandler(notesController.listAllNotes)
  );

  router.get(
    '/:id',
    validate({ params: noteIdParamsSchema }),
    asyncHandler(notesController.getNoteById)
  );

  router.patch(
    '/:id',
    validate({ params: noteIdParamsSchema, body: updateNoteBodySchema }),
    asyncHandler(notesController.updateNote)
  );

  router.delete(
    '/:id',
    validate({ params: noteIdParamsSchema }),
    asyncHandler(notesController.deleteNote)
  );

  return router;
}
