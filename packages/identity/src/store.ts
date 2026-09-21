import { createHash } from 'node:crypto';

/** Identity domain records. Dates are UTC ISO strings on the wire boundary. */

export type UserStatus = 'active' | 'suspended' | 'archived';

export interface UserRecord {
  id: string;
  tenantId: string;
  /** Normalized (trimmed, lowercased) — unique per tenant. */
  email: string;
  displayName: string;
  status: UserStatus;
  roles: string[];
  passwordHash: string;
  passwordChangeRequired: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tenantId: string;
  /** SHA-256 hex of the bearer token; the raw token never persists. */
  tokenHash: string;
  rememberMe: boolean;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  ip: string | null;
  userAgent: string | null;
}

export interface CreateUserInput {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  roles: string[];
  passwordHash: string;
  passwordChangeRequired?: boolean;
}

export interface CreateSessionInput {
  id: string;
  userId: string;
  tenantId: string;
  tokenHash: string;
  rememberMe: boolean;
  expiresAt: string;
  ip: string | null;
  userAgent: string | null;
}

export class DuplicateEmailError extends Error {
  constructor() {
    super('A user with this email already exists in the tenant');
    this.name = 'DuplicateEmailError';
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface IdentityStore {
  createUser(input: CreateUserInput): Promise<UserRecord>;
  findUserByEmail(tenantId: string, email: string): Promise<UserRecord | null>;
  getUser(id: string): Promise<UserRecord | null>;
  updatePassword(userId: string, passwordHash: string, updatedAt: string): Promise<void>;
  setUserStatus(userId: string, status: UserStatus, updatedAt: string): Promise<void>;
  listUsers(tenantId: string): Promise<UserRecord[]>;
  createSession(input: CreateSessionInput): Promise<SessionRecord>;
  getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  revokeSession(id: string, revokedAt: string): Promise<void>;
  /** Revoke every live session of the user except `exceptSessionId`. */
  revokeOtherSessions(userId: string, exceptSessionId: string, revokedAt: string): Promise<void>;
}
