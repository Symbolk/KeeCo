import { apiCommand, apiGet } from '@keeco/shared/api/client';
import {
  type PersonalContactFields,
  type PersonalContact,
  type PersonalContactPage
} from '@keeco/shared/api/types/personalContacts';

const path = '/api/v1/personal-contacts';

const scope = { inheritTenantScope: false };

export const personalContactsApi = {
  list: (query: string, cursor?: string, signal?: AbortSignal) =>
    apiGet<PersonalContactPage>(path, {
      ...scope,
      query: { query, ...(cursor ? { cursor } : {}) },
      signal
    }),
  create: (body: PersonalContactFields & { commandKey: string }) =>
    apiCommand<{ contact: PersonalContact }>(path, body, scope),
  update: (id: string, body: PersonalContactFields & { expectedRevision: number }) =>
    apiCommand<{ contact: PersonalContact }>(`${path}/${encodeURIComponent(id)}`, body, scope),
  remove: (id: string, expectedRevision: number) =>
    apiCommand<{ id: string; deleted: boolean; revision: number }>(
      `${path}/${encodeURIComponent(id)}/remove`,
      { expectedRevision },
      scope
    )
};
export type {
  PersonalContactFields,
  PersonalContact,
  PersonalContactPage
} from '@keeco/shared/api/types/personalContacts';
