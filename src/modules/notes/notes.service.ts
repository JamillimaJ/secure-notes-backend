import { Types } from 'mongoose';
import { Note } from '../../models/Note';
import { AuthUser } from '../../types/express';
import { AppError } from '../../utils/AppError';
import { buildPaginationMeta, getPagination } from '../../utils/pagination';
import { CreateNoteInput, UpdateNoteInput } from './notes.schemas';

export async function createNote(ownerId: string, input: CreateNoteInput) {
  const note = await Note.create({
    title: input.title,
    content: input.content,
    owner: new Types.ObjectId(ownerId),
  });
  return note.toJSON();
}

export async function listMyNotes(ownerId: string, page: number, limit: number) {
  const { skip } = getPagination(page, limit);
  const ownerObjectId = new Types.ObjectId(ownerId);

  // Both queries are served by the ESR compound index { owner: 1, _id: -1 }.
  const [items, total] = await Promise.all([
    Note.find({ owner: ownerObjectId }).sort({ _id: -1 }).skip(skip).limit(limit).lean(),
    Note.countDocuments({ owner: ownerObjectId }),
  ]);

  return {
    data: items,
    meta: buildPaginationMeta(page, limit, total),
  };
}

export async function listAllNotes(page: number, limit: number) {
  const { skip } = getPagination(page, limit);

  // Sort uses built-in _id index; estimatedDocumentCount() avoids an unfiltered COLLSCAN.
  const [items, total] = await Promise.all([
    Note.find({})
      .sort({ _id: -1 })
      .skip(skip)
      .limit(limit)
      .populate('owner', 'name email role')
      .lean(),
    Note.estimatedDocumentCount(),
  ]);

  return {
    data: items,
    meta: buildPaginationMeta(page, limit, total),
  };
}

export async function getNoteById(noteId: string, caller: AuthUser) {
  if (caller.role === 'admin') {
    const note = await Note.findById(noteId).populate('owner', 'name email role').lean();
    if (!note) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
    }
    return note;
  }

  // Return 404 (not 403) when a user requests another user's note to prevent ID enumeration.
  const note = await Note.findOne({
    _id: new Types.ObjectId(noteId),
    owner: new Types.ObjectId(caller.id),
  }).lean();

  if (!note) {
    throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
  }

  return note;
}

export async function updateNote(noteId: string, callerId: string, input: UpdateNoteInput) {
  const updateFields: Partial<UpdateNoteInput> = {};
  if (input.title !== undefined) {
    updateFields.title = input.title;
  }
  if (input.content !== undefined) {
    updateFields.content = input.content;
  }

  // Strictly owner-only (Admins are view-only on other users' notes).
  const note = await Note.findOneAndUpdate(
    { _id: new Types.ObjectId(noteId), owner: new Types.ObjectId(callerId) },
    { $set: updateFields },
    { new: true, runValidators: true }
  ).lean();

  if (!note) {
    throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
  }

  return note;
}

export async function deleteNote(noteId: string, callerId: string) {
  // Strictly owner-only (Admins are view-only on other users' notes).
  const deleted = await Note.findOneAndDelete({
    _id: new Types.ObjectId(noteId),
    owner: new Types.ObjectId(callerId),
  }).lean();

  if (!deleted) {
    throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
  }
}
