import { Request, Response } from 'express';
import { AdminCreateUserInput, AdminUpdateUserInput } from './users.schemas';
import * as usersService from './users.service';

export async function searchUsers(req: Request, res: Response): Promise<void> {
  const { q, limit } = req.query as unknown as { q: string; limit: number };
  const result = await usersService.searchUsersByName(q, limit);
  res.status(200).json(result);
}

export async function getUsersByInterests(req: Request, res: Response): Promise<void> {
  const { page, limit, interest } = req.query as unknown as {
    page: number;
    limit: number;
    interest?: string;
  };
  const result = await usersService.getUsersGroupedByInterests(page, limit, interest);
  res.status(200).json(result);
}

export async function getUserPosts(req: Request, res: Response): Promise<void> {
  const { page, limit } = req.query as unknown as { page: number; limit: number };
  const result = await usersService.getUserPosts(req.params.userId, page, limit);
  res.status(200).json(result);
}

export async function listUsers(req: Request, res: Response): Promise<void> {
  const { page, limit } = req.query as unknown as { page: number; limit: number };
  const result = await usersService.listUsers(page, limit);
  res.status(200).json(result);
}

export async function createUser(req: Request, res: Response): Promise<void> {
  const user = await usersService.createUserByAdmin(req.body as AdminCreateUserInput);
  res.status(201).json({ data: user });
}

export async function getUserById(req: Request, res: Response): Promise<void> {
  const user = await usersService.getUserById(req.params.id, req.user!);
  res.status(200).json({ data: user });
}

export async function updateUser(req: Request, res: Response): Promise<void> {
  const user = await usersService.updateUserByAdmin(
    req.params.id,
    req.body as AdminUpdateUserInput
  );
  res.status(200).json({ data: user });
}

export async function deleteUser(req: Request, res: Response): Promise<void> {
  await usersService.deleteUserByAdmin(req.params.id, req.user!.id);
  res.status(204).send();
}
