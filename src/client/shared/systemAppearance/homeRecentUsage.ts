import { useMemo, useSyncExternalStore } from 'react';
import { z } from 'zod';
import type { AuthUser } from '../auth/AuthContext';
import { authSubjectId } from '../auth/subject';

export const recentHomeApplications = ['memory', 'knowledge', 'whiteboard', 'automation'] as const;

const identity = z.string().min(1);
const named = { name: identity };
const entrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('application'), id: z.enum(recentHomeApplications) }),
  z.object({
    kind: z.literal('plugin'),
    packageKey: identity,
    installationId: identity.optional(),
    icon: identity.optional(),
    ...named
  }),
  z.object({
    kind: z.literal('agent'),
    id: identity,
    installationId: identity.optional(),
    installationRevisionId: identity.optional(),
    entry: z.enum(['card', 'workspace']).optional(),
    ...named
  }),
  z.object({ kind: z.literal('template'), id: identity, projectId: identity.optional(), ...named })
]);
export type HomeRecentEntry = z.infer<typeof entrySchema>;

const limit = 6;
const changed = 'keeco:home-recent-usage';

export function homeRecentScope(user: AuthUser | null | undefined) {
  const subject = authSubjectId(user);
  return subject
    ? `keeco.home-recent-usage.v1:${JSON.stringify([subject, user?.tenantId])}`
    : undefined;
}

export function homeRecentKey(entry: HomeRecentEntry) {
  switch (entry.kind) {
    case 'application':
      return JSON.stringify([entry.kind, entry.id]);
    case 'plugin':
      return JSON.stringify([entry.kind, entry.packageKey]);
    case 'agent':
      return JSON.stringify([entry.kind, entry.id, entry.installationId, entry.entry]);
    case 'template':
      return JSON.stringify([entry.kind, entry.id, entry.projectId]);
  }
}

function readSnapshot(scope?: string) {
  try {
    return scope ? localStorage.getItem(scope) : null;
  } catch {
    return null;
  }
}

function parseSnapshot(snapshot: string | null) {
  try {
    const value: unknown = JSON.parse(snapshot ?? 'null');
    if (Array.isArray(value)) {
      return value.flatMap((item) => {
        const entry = entrySchema.safeParse(item);
        return entry.success ? [entry.data] : [];
      });
    }
  } catch {
    // A malformed shortcut cache can be replaced by the next successful use.
  }
  return [];
}

export function recordHomeUsage(scope: string | undefined, entries: readonly HomeRecentEntry[]) {
  if (!scope || !entries.length) return;
  const snapshot = readSnapshot(scope);
  const recent = new Map<string, HomeRecentEntry>();
  for (const entry of [...entries, ...parseSnapshot(snapshot)]) {
    const key = homeRecentKey(entry);
    if (!recent.has(key)) recent.set(key, entry);
    if (recent.size === limit) break;
  }
  const next = JSON.stringify([...recent.values()]);
  if (next === snapshot) return;
  try {
    localStorage.setItem(scope, next);
    window.dispatchEvent(new Event(changed));
  } catch {
    // Shortcut storage must not interfere with the completed action.
  }
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useHomeRecentUsage(scope?: string) {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => readSnapshot(scope),
    () => null
  );
  return useMemo(() => parseSnapshot(snapshot), [snapshot]);
}
