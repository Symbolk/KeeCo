import { z } from 'zod';
import { projectCreateSchema, projectIdSchema, projectSessionBatchSchema } from './projects.js';

/** Finite mobile navigation requests; ownership is resolved by the host. */
export const mobileNavigationPayloads = {
  'project.list': z.null(),
  'project.get': z.strictObject({ projectId: projectIdSchema }),
  'project.create': projectCreateSchema,
  'project.sessions': z.strictObject({ projectId: projectIdSchema }),
  'project.sessionPages': projectSessionBatchSchema,
  'session.search': z.strictObject({
    query: z.string().trim().max(200),
    offset: z.number().int().min(0).max(10000).default(0),
    limit: z.number().int().min(1).max(50).default(20)
  })
} as const;

export type MobileNavigationOperation = keyof typeof mobileNavigationPayloads;
