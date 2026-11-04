import { apiCommand, apiGet } from './client';

export interface PersonalContactFields {
  name: string;
  email: string;
  phone: string;
  notes: string;
}
export interface PersonalContact extends PersonalContactFields {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export interface PersonalContactPage {
  contacts: PersonalContact[];
  nextCursor?: string;
}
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
