import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IPost {
  title: string;
  body: string;
  author: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface PostDocument extends IPost, Document {}

const postSchema = new Schema<PostDocument>(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 10000,
    },
    author: {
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

// Explicit indexes declared via schema.index() only.
// 1. ESR compound index: Equality on author, Sort on _id: -1 (newest first).
// Supports Scenario 2 $lookup paginated posts + $count sub-pipelines and cascade deleteMany({ author }).
postSchema.index({ author: 1, _id: -1 });

// 2. Supports GET /api/posts global feed sorted by Last Updated (updatedAt: -1) with zero blocking SORT.
postSchema.index({ updatedAt: -1 });

// Note: _id (built-in) supports single-post reads and deletes.

export const Post = mongoose.model<PostDocument>('Post', postSchema);
