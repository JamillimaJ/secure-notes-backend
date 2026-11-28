import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { getEnv } from '../../config/env';
import { tokenizeName, User } from '../../models/User';
import { AppError } from '../../utils/AppError';
import { LoginInput, RegisterInput, UpdateProfileInput } from './auth.schemas';

export function signAccessToken(userId: string): string {
  const env = getEnv();
  return jwt.sign({ sub: userId }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export async function registerUser(input: RegisterInput) {
  const existing = await User.exists({ email: input.email });
  if (existing) {
    throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
  }

  const env = getEnv();
  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);

  const user = await User.create({
    name: input.name,
    email: input.email,
    passwordHash,
    role: 'user',
    interests: input.interests,
  });

  const token = signAccessToken(user._id.toString());
  return { token, user: user.toJSON() };
}

export async function loginUser(input: LoginInput) {
  const user = await User.findOne({ email: input.email }).select('+passwordHash');
  if (!user) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const isValid = await bcrypt.compare(input.password, user.passwordHash);
  if (!isValid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const token = signAccessToken(user._id.toString());
  return { token, user: user.toJSON() };
}

export async function getMyProfile(userId: string) {
  const user = await User.findById(userId).lean();
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  }
  return user;
}

export async function updateMyProfile(userId: string, input: UpdateProfileInput) {
  const updateFields: Partial<UpdateProfileInput> & { nameTokens?: string[] } = {};
  if (input.name !== undefined) {
    updateFields.name = input.name;
    updateFields.nameTokens = tokenizeName(input.name);
  }
  if (input.interests !== undefined) {
    updateFields.interests = input.interests;
  }

  const user = await User.findByIdAndUpdate(
    userId,
    { $set: updateFields },
    { new: true, runValidators: true }
  ).lean();

  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  }

  return user;
}
