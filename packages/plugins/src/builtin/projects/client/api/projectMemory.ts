import { z } from 'zod';
import { projectMemoryViewSchema, type SaveProjectMemory } from '@keeco/contracts';
import { apiCommand, apiQuery, type RequestOptions } from '@keeco/shared/api/client';

const path = (id: string) => `/api/v1/projects/${encodeURIComponent(id)}/memory`;

export const projectMemoryApi = {
  read: async (id: string, options?: Pick<RequestOptions, 'signal'>) =>
    projectMemoryViewSchema.parse(await apiQuery(path(id), options)),
  save: async (id: string, input: SaveProjectMemory, options?: Pick<RequestOptions, 'signal'>) =>
    z
      .object({ revision: z.number().int().positive(), replayed: z.boolean() })
      .parse(await apiCommand(path(id), input, options))
};
