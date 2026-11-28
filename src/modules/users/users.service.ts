import bcrypt from 'bcrypt';
import { PipelineStage, Types } from 'mongoose';
import { getEnv } from '../../config/env';
import { Note } from '../../models/Note';
import { Post } from '../../models/Post';
import { tokenizeName, User } from '../../models/User';
import { AuthUser } from '../../types/express';
import { AppError } from '../../utils/AppError';
import { buildPaginationMeta, getPagination } from '../../utils/pagination';
import { AdminCreateUserInput, AdminUpdateUserInput } from './users.schemas';

export const MAX_USERS_PER_INTEREST_GROUP = 50;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildUserSearchFilter(query: string): Record<string, unknown> {
  const tokens = tokenizeName(query);
  if (tokens.length === 0) {
    return { _id: null };
  }
  if (tokens.length === 1) {
    return { nameTokens: { $regex: `^${escapeRegex(tokens[0])}` } };
  }
  return {
    $and: tokens.map((token) => ({
      nameTokens: { $regex: `^${escapeRegex(token)}` },
    })),
  };
}

// Autocomplete search by any-word prefix backed by multikey { nameTokens: 1 } index.
// Projects only _id and name to avoid leaking emails or roles.
export async function searchUsersByName(query: string, limit: number) {
  const filter = buildUserSearchFilter(query);
  const items = await User.find(filter, { _id: 1, name: 1 }).limit(limit).lean();
  items.sort((a, b) => a.name.localeCompare(b.name));
  return { data: items };
}

export function buildUsersByInterestsPipeline(
  skip: number,
  limit: number,
  interest?: string
): PipelineStage[] {
  const normalizedInterest = interest?.trim().toLowerCase();

  const pipeline: PipelineStage[] = [
    // Filtered variant uses the { interests: 1 } multikey index selectively.
    // Unfiltered variant skips users with empty interest arrays.
    {
      $match: normalizedInterest
        ? { interests: normalizedInterest }
        : { interests: { $type: 'string' } },
    },
    { $unwind: '$interests' },
  ];

  if (normalizedInterest) {
    pipeline.push({ $match: { interests: normalizedInterest } });
  }

  pipeline.push(
    {
      $group: {
        _id: '$interests',
        userCount: { $sum: 1 },
        // Cap members inside $group via $firstN (MongoDB 5.2+) to guard against the 16MB BSON limit.
        // Only project _id and name to avoid leaking emails or roles to regular users.
        users: {
          $firstN: {
            input: { _id: '$_id', name: '$name' },
            n: MAX_USERS_PER_INTEREST_GROUP,
          },
        },
      },
    },
    {
      $project: {
        _id: 0,
        interest: '$_id',
        userCount: 1,
        users: 1,
      },
    },
    { $sort: { userCount: -1, interest: 1 } },
    {
      $facet: {
        items: [{ $skip: skip }, { $limit: limit }],
        metadata: [{ $count: 'total' }],
      },
    }
  );

  return pipeline;
}

export function buildUserPostsPipeline(
  userId: string,
  skip: number,
  limit: number
): PipelineStage[] {
  return [
    // Uses built-in _id index on users.
    { $match: { _id: new Types.ObjectId(userId) } },
    { $project: { name: 1, interests: 1 } },
    // Lookup 1: Paginated posts using MongoDB 5.0+ localField/foreignField + sub-pipeline.
    // $sort + $skip + $limit push down onto { author: 1, _id: -1 } for early stop.
    {
      $lookup: {
        from: Post.collection.name,
        localField: '_id',
        foreignField: 'author',
        pipeline: [
          { $sort: { _id: -1 } },
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              title: 1,
              body: 1,
              author: 1,
              createdAt: 1,
              updatedAt: 1,
            },
          },
        ],
        as: 'posts',
      },
    },
    // Lookup 2: Total count for pagination meta served by { author: 1, _id: -1 }.
    {
      $lookup: {
        from: Post.collection.name,
        localField: '_id',
        foreignField: 'author',
        pipeline: [{ $count: 'total' }],
        as: 'postsMeta',
      },
    },
    {
      $project: {
        _id: 0,
        user: { _id: '$_id', name: '$name', interests: '$interests' },
        posts: '$posts',
        total: { $ifNull: [{ $arrayElemAt: ['$postsMeta.total', 0] }, 0] },
      },
    },
  ];
}

interface InterestsFacetResult {
  items: Array<{
    interest: string;
    userCount: number;
    users: Array<{ _id: Types.ObjectId; name: string }>;
  }>;
  metadata: Array<{ total: number }>;
}

interface UserPostsAggregationResult {
  user: {
    _id: Types.ObjectId;
    name: string;
    interests: string[];
  };
  posts: Array<{
    _id: Types.ObjectId;
    title: string;
    body: string;
    author: Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
  }>;
  total: number;
}

// Scenario 1: Strictly ONE collection.aggregate() call, zero auxiliary queries.
export async function getUsersGroupedByInterests(
  page: number,
  limit: number,
  interest?: string
) {
  const { skip } = getPagination(page, limit);
  const pipeline = buildUsersByInterestsPipeline(skip, limit, interest);

  const [facetResult] = await User.collection
    .aggregate<InterestsFacetResult>(pipeline)
    .toArray();

  const items = facetResult?.items ?? [];
  const total = facetResult?.metadata?.[0]?.total ?? 0;

  return {
    data: items,
    meta: buildPaginationMeta(page, limit, total),
  };
}

// Scenario 2: Single aggregation pipeline with $lookup stages.
export async function getUserPosts(userId: string, page: number, limit: number) {
  const { skip } = getPagination(page, limit);
  const pipeline = buildUserPostsPipeline(userId, skip, limit);

  const [result] = await User.aggregate<UserPostsAggregationResult>(pipeline);
  if (!result) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  }

  return {
    data: {
      user: result.user,
      posts: result.posts,
    },
    meta: buildPaginationMeta(page, limit, result.total),
  };
}

export async function listUsers(page: number, limit: number) {
  const { skip } = getPagination(page, limit);

  // Sort uses built-in _id index; estimatedDocumentCount() avoids an unfiltered COLLSCAN.
  const [items, total] = await Promise.all([
    User.find({}).sort({ _id: -1 }).skip(skip).limit(limit).lean(),
    User.estimatedDocumentCount(),
  ]);

  return {
    data: items,
    meta: buildPaginationMeta(page, limit, total),
  };
}

export async function createUserByAdmin(input: AdminCreateUserInput) {
  const existing = await User.exists({ email: input.email });
  if (existing) {
    throw new AppError(409, 'EMAIL_TAKEN', 'A user with this email already exists');
  }

  const env = getEnv();
  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);

  const user = await User.create({
    name: input.name,
    email: input.email,
    passwordHash,
    role: input.role,
    interests: input.interests,
  });

  return user.toJSON();
}

export async function getUserById(targetId: string, caller: AuthUser) {
  if (caller.role !== 'admin' && caller.id !== targetId) {
    throw new AppError(403, 'FORBIDDEN', 'You can only view your own profile');
  }

  const user = await User.findById(targetId).lean();
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  }

  return user;
}

export async function updateUserByAdmin(targetId: string, input: AdminUpdateUserInput) {
  const target = await User.findById(targetId);
  if (!target) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  }

  // Guard against demoting the last remaining admin.
  if (target.role === 'admin' && input.role === 'user') {
    const anotherAdminExists = await User.exists({
      role: 'admin',
      _id: { $ne: target._id },
    });
    if (!anotherAdminExists) {
      throw new AppError(400, 'LAST_ADMIN_GUARD', 'Cannot demote the last remaining admin');
    }
  }

  if (input.email && input.email !== target.email) {
    const emailTaken = await User.exists({ email: input.email, _id: { $ne: target._id } });
    if (emailTaken) {
      throw new AppError(409, 'EMAIL_TAKEN', 'A user with this email already exists');
    }
    target.email = input.email;
  }

  if (input.name !== undefined) {
    target.name = input.name;
  }
  if (input.role !== undefined) {
    target.role = input.role;
  }
  if (input.interests !== undefined) {
    target.interests = input.interests;
  }
  if (input.password !== undefined) {
    const env = getEnv();
    target.passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
  }

  await target.save();
  return target.toJSON();
}

export async function deleteUserByAdmin(targetId: string, callerId: string) {
  if (targetId === callerId) {
    throw new AppError(400, 'CANNOT_DELETE_SELF', 'Admins cannot delete their own account');
  }

  const target = await User.findById(targetId);
  if (!target) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  }

  if (target.role === 'admin') {
    const anotherAdminExists = await User.exists({
      role: 'admin',
      _id: { $ne: target._id },
    });
    if (!anotherAdminExists) {
      throw new AppError(400, 'LAST_ADMIN_GUARD', 'Cannot delete the last remaining admin');
    }
  }

  // Retry-safe cascade delete: remove child notes and posts first using { owner: 1 }
  // and { author: 1 } index prefixes, then remove the user document.
  await Promise.all([
    Note.deleteMany({ owner: target._id }),
    Post.deleteMany({ author: target._id }),
  ]);

  await User.findByIdAndDelete(target._id);
}
