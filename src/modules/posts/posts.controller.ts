import { Request, Response } from 'express';
import { CreatePostInput } from './posts.schemas';
import * as postsService from './posts.service';

export async function createPost(req: Request, res: Response): Promise<void> {
  const post = await postsService.createPost(req.user!.id, req.body as CreatePostInput);
  res.status(201).json({ data: post });
}

export async function listAllPosts(req: Request, res: Response): Promise<void> {
  const { page, limit } = req.query as unknown as { page: number; limit: number };
  const result = await postsService.listAllPosts(page, limit);
  res.status(200).json(result);
}

export async function getPostById(req: Request, res: Response): Promise<void> {
  const post = await postsService.getPostById(req.params.id);
  res.status(200).json({ data: post });
}

export async function deletePost(req: Request, res: Response): Promise<void> {
  await postsService.deletePost(req.params.id, req.user!);
  res.status(204).send();
}
