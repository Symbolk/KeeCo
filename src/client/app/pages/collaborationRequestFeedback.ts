import { ApiError } from '@tlaic/shared/api';

/** A missing response cannot establish whether a server mutation took effect. */
export function collaborationRequestFeedback(error: unknown, unconfirmed: string): string {
  if (
    error instanceof ApiError &&
    error.status !== 0 &&
    error.body &&
    typeof error.body === 'object'
  ) {
    const body = error.body as Record<string, unknown>;
    for (const field of ['message', 'error']) {
      const value = body[field];
      if (typeof value === 'string' && value.trim()) return value;
    }
  }
  return unconfirmed;
}
