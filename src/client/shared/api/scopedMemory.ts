import { z } from 'zod';
import {
  memoryScopeViewSchema,
  scopedMemoryRecordSchema,
  type MemoryScopeRef,
  type SaveScopedMemory,
  type DeleteScopedMemory
} from '@keeco/contracts';
import { apiCommand, apiQuery } from './client';

export const scopedMemoryApi = {
  scopes: async () =>
    z
      .object({ scopes: z.array(memoryScopeViewSchema) })
      .parse(await apiQuery('/api/v1/memory/scopes')).scopes,
  list: async (scope: MemoryScopeRef, query = '') =>
    z
      .object({ records: z.array(scopedMemoryRecordSchema) })
      .parse(await apiQuery('/api/v1/memory/records', { query: { ...scope, query } })).records,
  save: async (input: SaveScopedMemory) =>
    z
      .object({ id: z.string(), revision: z.number(), replayed: z.boolean() })
      .parse(await apiCommand('/api/v1/memory/records', input)),
  forget: async (input: DeleteScopedMemory) => apiCommand('/api/v1/memory/records/forget', input)
};
