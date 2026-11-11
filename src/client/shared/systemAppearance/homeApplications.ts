import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { applicationCatalog } from '../applications/catalog';

export const homeApplicationIds = [
  'agenda',
  'todos',
  'files',
  'knowledge',
  'memory',
  'highlights',
  'whiteboard',
  'agents',
  'matters',
  'automation',
  'market',
  'session',
  'notifications',
  'authorizations'
] as const satisfies readonly (keyof typeof applicationCatalog)[];
export type HomeApplicationId = (typeof homeApplicationIds)[number];

const changed = 'keeco:home-applications';
const keyOf = (subjectId?: string) => `keeco.home-applications.v1:${subjectId ?? 'guest'}`;
function readSnapshot(subjectId?: string): string | null {
  try {
    return localStorage.getItem(keyOf(subjectId));
  } catch {
    return null;
  }
}
function normalize(value: unknown): HomeApplicationId[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is HomeApplicationId => homeApplicationIds.includes(id)))]
    : [];
}
function parse(value: string | null): HomeApplicationId[] {
  try {
    return normalize(JSON.parse(value ?? '[]'));
  } catch {
    return [];
  }
}
export function readHomeApplications(subjectId?: string): HomeApplicationId[] {
  return parse(readSnapshot(subjectId));
}
export function setHomeApplications(
  applications: readonly HomeApplicationId[],
  subjectId?: string
) {
  localStorage.setItem(keyOf(subjectId), JSON.stringify(normalize(applications)));
  window.dispatchEvent(new Event(changed));
}
function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener('storage', listener);
  };
}
export function useHomeApplications(subjectId?: string) {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => readSnapshot(subjectId),
    () => null
  );
  const value = useMemo(() => parse(snapshot), [snapshot]);
  const save = useCallback(
    (next: readonly HomeApplicationId[]) => setHomeApplications(next, subjectId),
    [subjectId]
  );
  return [value, save] as const;
}
