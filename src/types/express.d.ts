import { UserRole } from '../models/User';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  interests: string[];
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
