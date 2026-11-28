import { Request, Response } from 'express';
import { CreateNoteInput, UpdateNoteInput } from './notes.schemas';
import * as notesService from './notes.service';

export async function createNote(req: Request, res: Response): Promise<void> {
  const note = await notesService.createNote(req.user!.id, req.body as CreateNoteInput);
  res.status(201).json({ data: note });
}

export async function listMyNotes(req: Request, res: Response): Promise<void> {
  const { page, limit } = req.query as unknown as { page: number; limit: number };
  const result = await notesService.listMyNotes(req.user!.id, page, limit);
  res.status(200).json(result);
}

export async function listAllNotes(req: Request, res: Response): Promise<void> {
  const { page, limit } = req.query as unknown as { page: number; limit: number };
  const result = await notesService.listAllNotes(page, limit);
  res.status(200).json(result);
}

export async function getNoteById(req: Request, res: Response): Promise<void> {
  const note = await notesService.getNoteById(req.params.id, req.user!);
  res.status(200).json({ data: note });
}

export async function updateNote(req: Request, res: Response): Promise<void> {
  const note = await notesService.updateNote(
    req.params.id,
    req.user!.id,
    req.body as UpdateNoteInput
  );
  res.status(200).json({ data: note });
}

export async function deleteNote(req: Request, res: Response): Promise<void> {
  await notesService.deleteNote(req.params.id, req.user!.id);
  res.status(204).send();
}
