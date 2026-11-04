import { useEffect, useRef, useState } from 'react';

const shown = new Set<string>();
const promptKey = (subjectId: string) => `keeco:model-setup-prompt:${subjectId}`;

function wasShown(subjectId: string) {
  if (shown.has(subjectId)) return true;
  try {
    return sessionStorage.getItem(promptKey(subjectId)) === 'shown';
  } catch {
    return false;
  }
}

/** Only the fresh native composer prompts; explicit recovery is always available. */
export function useModelSetupPrompt(subjectId: string | undefined, needsSetup: boolean) {
  const [openFor, setOpenFor] = useState<string>();
  const priorSubject = useRef(subjectId);
  const markShown = (id: string) => {
    shown.add(id);
    try {
      sessionStorage.setItem(promptKey(id), 'shown');
    } catch {
      // In-memory dismissal still works when browser storage is unavailable.
    }
  };
  useEffect(() => {
    if (priorSubject.current !== subjectId) {
      priorSubject.current = subjectId;
      setOpenFor(undefined);
    }
    if (!subjectId || !needsSetup || wasShown(subjectId)) return;
    markShown(subjectId);
    setOpenFor(subjectId);
  }, [subjectId, needsSetup]);
  const setOpen = (open: boolean) => {
    if (subjectId && (open || openFor === subjectId)) markShown(subjectId);
    setOpenFor(open ? subjectId : undefined);
  };
  return [Boolean(subjectId && openFor === subjectId), setOpen] as const;
}
