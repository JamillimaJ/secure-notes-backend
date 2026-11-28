import mongoose, { Document, Schema, Types } from 'mongoose';

export interface INote {
  title: string;
  content: string;
  owner: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface NoteDocument extends INote, Document {}

const noteSchema = new Schema<NoteDocument>(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 10000,
    },
    owner: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Explicit index declared via schema.index() only.
// ESR compound index: Equality on owner, Sort on _id: -1 (newest first).
// Also serves countDocuments({ owner }) and cascade deleteMany({ owner }) via the owner prefix.
noteSchema.index({ owner: 1, _id: -1 });

// Note: _id (built-in) supports single-note reads and admin global note listing (sort({ _id: -1 })).

export const Note = mongoose.model<NoteDocument>('Note', noteSchema);
