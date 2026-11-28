import mongoose, { Document, Schema } from 'mongoose';

export type UserRole = 'user' | 'admin';

export interface IUser {
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  interests: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface UserDocument extends IUser, Document {}

const userSchema = new Schema<UserDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 255,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user',
      required: true,
    },
    interests: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.passwordHash;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Explicit indexes declared via schema.index() only (zero inline field indexes).
// 1. Unique email lookup for login and duplicate prevention on register/admin create.
userSchema.index({ email: 1 }, { unique: true });

// 2. Multikey index supporting Scenario 1 interest-filtered aggregation ($match on interests).
userSchema.index({ interests: 1 });

// Note: _id (built-in) supports single-user reads, auth middleware lookups,
// admin paginated user listing (sort({ _id: -1 })), and Scenario 2 $match.

export const User = mongoose.model<UserDocument>('User', userSchema);
