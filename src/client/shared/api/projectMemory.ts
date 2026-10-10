import { z } from 'zod';
import { projectMemoryViewSchema, type SaveProjectMemory } from '@keeco/contracts';
import { apiCommand, apiQuery } from './client';
const path = (id: string) => `/api/v1/projects/${encodeURIComponent(id)}/memory`;
export const projectMemoryApi = {
  read: async (id: string) => projectMemoryViewSchema.parse(await apiQuery(path(id))),
  save: async (id: string, input: SaveProjectMemory) =>
    z
      .object({ revision: z.number().int().positive(), replayed: z.boolean() })
      .parse(await apiCommand(path(id), input))
};
