import { z } from 'zod';
import {
  memoryScopeViewSchema,
  memoryDocumentViewSchema,
  type MemoryScopeRef,
  type SaveMemoryDocument
} from '@keeco/contracts';
import { apiCommand, apiQuery } from './client';

export const scopedMemoryApi = {
  scopes: async () =>
    z
      .object({ scopes: z.array(memoryScopeViewSchema) })
      .parse(await apiQuery('/api/v1/memory/scopes')).scopes,
  read: async (scope: MemoryScopeRef) =>
    memoryDocumentViewSchema.parse(await apiQuery('/api/v1/memory/document', { query: scope })),
  save: async (input: SaveMemoryDocument) =>
    z
      .object({ revision: z.number(), replayed: z.boolean() })
      .parse(await apiCommand('/api/v1/memory/document', input))
};
