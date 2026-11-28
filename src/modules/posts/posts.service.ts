import { Types } from 'mongoose';
import { Post } from '../../models/Post';
import { AuthUser } from '../../types/express';
import { AppError } from '../../utils/AppError';
import { CreatePostInput } from './posts.schemas';

export async function createPost(authorId: string, input: CreatePostInput) {
  const post = await Post.create({
    title: input.title,
    body: input.body,
    author: new Types.ObjectId(authorId),
  });
  return post.toJSON();
}

export async function getPostById(postId: string) {
  const post = await Post.findById(postId).populate('author', 'name interests').lean();
  if (!post) {
    throw new AppError(404, 'POST_NOT_FOUND', 'Post not found');
  }
  return post;
}

// Author can delete their own post; Admin can delete any post for standard public-content moderation.
export async function deletePost(postId: string, caller: AuthUser) {
  const post = await Post.findById(postId);
  if (!post) {
    throw new AppError(404, 'POST_NOT_FOUND', 'Post not found');
  }

  if (caller.role !== 'admin' && post.author.toString() !== caller.id) {
    throw new AppError(403, 'FORBIDDEN', 'You can only delete your own posts');
  }

  await Post.findByIdAndDelete(post._id);
}
