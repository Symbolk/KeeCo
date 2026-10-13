import { useEffect, useRef, useState, type ChangeEvent, type CompositionEvent } from 'react';

const HISTORY_LIMIT = 32;

/**
 * Keeps a controlled text field on the characters the user just typed.
 *
 * Several search boxes mirror every keystroke into the URL. That write comes
 * back in a navigation transition, after the browser has painted. Assigning
 * the late value during a pinyin composition interrupts the IME, and the
 * reading is inserted again, so the field fills with repeated fragments.
 * The field shows a local draft until the parent catches up with the latest
 * edit. An older echo of something already typed is ignored; a value this
 * field did not just publish (clear, back navigation) still replaces the draft.
 */
export function useEditableInputValue(value: string, onValueChange: (value: string) => void) {
  const [draft, setDraft] = useState(value);
  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;
  const composing = useRef(false);
  const history = useRef<string[]>([value]);
  const acknowledged = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    if (composing.current) return;
    const entries = history.current;
    const latestIndex = entries.length - 1;
    const latest = entries[latestIndex] ?? '';
    if (value === latest) {
      acknowledged.current = latestIndex;
      return;
    }
    const match = entries.lastIndexOf(value);
    if (match !== -1 && match < latestIndex && acknowledged.current < latestIndex) return;
    if (entries[latestIndex] !== value) {
      entries.push(value);
      if (entries.length > HISTORY_LIMIT) {
        entries.shift();
        acknowledged.current = Math.max(0, acknowledged.current - 1);
      }
    }
    acknowledged.current = entries.length - 1;
    if (draftRef.current !== value) setDraft(value);
  }, [value]);

  function publish(next: string) {
    const entries = history.current;
    if (entries[entries.length - 1] !== next) {
      entries.push(next);
      if (entries.length > HISTORY_LIMIT) {
        entries.shift();
        acknowledged.current = Math.max(0, acknowledged.current - 1);
      }
    }
    onValueChangeRef.current(next);
  }

  return {
    value: draft,
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      composing.current = false;
      const next = event.currentTarget.value;
      setDraft(next);
      publish(next);
    },
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      if (event.nativeEvent instanceof InputEvent && event.nativeEvent.isComposing) {
        composing.current = true;
      }
      const next = event.currentTarget.value;
      setDraft(next);
      if (!composing.current) publish(next);
    }
  };
}
