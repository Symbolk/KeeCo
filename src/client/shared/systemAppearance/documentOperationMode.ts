import { useCallback, useSyncExternalStore } from 'react';
import type { SessionDocumentReference } from '@keeco/contracts';

export type DocumentOperationMode = NonNullable<SessionDocumentReference['intent']>;
const changed = 'keeco:document-operation-mode';
const keyOf = (subjectId?: string) => `keeco.document-operation-mode.v1:${subjectId ?? 'guest'}`;
const valid = (value: unknown): value is DocumentOperationMode =>
  value === 'suggest' || value === 'analyze' || value === 'edit';

export function readDocumentOperationMode(subjectId?: string): DocumentOperationMode {
  try {
    const value = window.localStorage.getItem(keyOf(subjectId));
    return valid(value) ? value : 'suggest';
  } catch {
    return 'suggest';
  }
}

/** A user preference, never a grant. Failed writes leave the last saved mode active. */
export function setDocumentOperationMode(mode: DocumentOperationMode, subjectId?: string) {
  if (!valid(mode)) return false;
  try {
    window.localStorage.setItem(keyOf(subjectId), mode);
    window.dispatchEvent(new Event(changed));
    return true;
  } catch {
    return false;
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

export function useDocumentOperationMode(subjectId?: string) {
  const mode = useSyncExternalStore(
    subscribe,
    () => readDocumentOperationMode(subjectId),
    () => 'suggest' as const
  );
  const update = useCallback(
    (next: DocumentOperationMode) => setDocumentOperationMode(next, subjectId),
    [subjectId]
  );
  return [mode, update] as const;
}
