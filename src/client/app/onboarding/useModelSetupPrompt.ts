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
  const [prompt, setPrompt] = useState<{ subjectId: string; automatic: boolean }>();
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
      setPrompt(undefined);
    }
    if (!subjectId || !needsSetup || wasShown(subjectId)) return;
    markShown(subjectId);
    setPrompt({ subjectId, automatic: true });
  }, [subjectId, needsSetup]);
  const setOpen = (open: boolean) => {
    if (subjectId && (open || prompt?.subjectId === subjectId)) markShown(subjectId);
    setPrompt(open && subjectId ? { subjectId, automatic: false } : undefined);
  };
  return [
    Boolean(subjectId && prompt?.subjectId === subjectId),
    setOpen,
    prompt?.automatic === true
  ] as const;
}
