import type { UserRole } from '@omnifactory/shared';

export interface AuthContext {
  actorType: 'user' | 'service_account';
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  permissions: string[];
  scopes: string[];
  tenantId: string;
  csrfToken: string;
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: AuthContext;
    }
  }
}

export {};
