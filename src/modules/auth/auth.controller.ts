import { Request, Response } from 'express';
import { LoginInput, RegisterInput, UpdateProfileInput } from './auth.schemas';
import * as authService from './auth.service';

export async function register(req: Request, res: Response): Promise<void> {
  const result = await authService.registerUser(req.body as RegisterInput);
  res.status(201).json({ data: result });
}

export async function login(req: Request, res: Response): Promise<void> {
  const result = await authService.loginUser(req.body as LoginInput);
  res.status(200).json({ data: result });
}

export async function getMe(req: Request, res: Response): Promise<void> {
  const user = await authService.getMyProfile(req.user!.id);
  res.status(200).json({ data: user });
}

export async function updateMe(req: Request, res: Response): Promise<void> {
  const user = await authService.updateMyProfile(req.user!.id, req.body as UpdateProfileInput);
  res.status(200).json({ data: user });
}
