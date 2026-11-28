import mongoose, { Document, Schema } from 'mongoose';

export type UserRole = 'user' | 'admin';

export interface IUser {
  name: string;
  nameTokens: string[];
  email: string;
  passwordHash: string;
  role: UserRole;
  interests: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface UserDocument extends IUser, Document {}

export function tokenizeName(name: string): string[] {
  return [
    ...new Set(
      name
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
    ),
  ];
}

const userSchema = new Schema<UserDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    nameTokens: {
      type: [String],
      default: [],
      select: false,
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
        delete ret.nameTokens;
        delete ret.__v;
        return ret;
      },
    },
  }
);

userSchema.pre('validate', function syncNameTokens() {
  if (typeof this.name === 'string' && this.name.trim()) {
    this.nameTokens = tokenizeName(this.name);
  }
});

// Explicit indexes declared via schema.index() only (zero inline field indexes).
// 1. Unique email lookup for login and duplicate prevention on register/admin create.
userSchema.index({ email: 1 }, { unique: true });

// 2. Multikey index supporting Scenario 1 interest-filtered aggregation ($match on interests).
userSchema.index({ interests: 1 });

// 3. Multikey index supporting any-word prefix autocomplete on GET /api/users/search.
userSchema.index({ nameTokens: 1 });

// Note: _id (built-in) supports single-user reads, auth middleware lookups,
// admin paginated user listing (sort({ _id: -1 })), and Scenario 2 $match.

export const User = mongoose.model<UserDocument>('User', userSchema);
