import { useCallback, useEffect, useRef, useState } from 'react';
import { useNativeImeVisibility } from './useNativeImeVisibility';

/** Soft keyboards shrink the visual viewport by far more than browser chrome
 * (URL bars) ever does; below this delta the change is treated as chrome. */
const KEYBOARD_MIN_INSET = 96;

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit'
]);

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName === 'INPUT')
    return !NON_TEXT_INPUT_TYPES.has((target as HTMLInputElement).type);
  return false;
}

/**
 * Whether a soft keyboard currently occupies the viewport.
 *
 * A native host that owns a real keyboard reports its insets-derived state
 * as typed `ime.visibility` evidence (bridge v1.4): whenever that evidence
 * exists it is AUTHORITATIVE (returns `true`/`false` directly) — insets
 * survive rotation with the IME open and focus transfer between fields, the
 * two cases no viewport height can decide. Without native evidence (every
 * browser/desktop context, or a host that does not report it) the honest
 * browser heuristic below remains the answer.
 *
 * Heuristic: a keyboard is DECLARED only when a large visual-viewport
 * shrink coincides with text focus (hardware keyboards and passive
 * scrolling never qualify), and once declared it HOLDS until the viewport
 * actually recovers — focus moving between editables, or briefly to the
 * body, does not close the IME, so a focusout sample while the keyboard is
 * declared must never re-baseline the resting height. The resting baseline
 * — captured only from samples that prove resting (recovered height, or a
 * large shrink WITHOUT text focus and WITHOUT a declared keyboard, e.g.
 * split view or browser chrome) — carries adjustResize WebViews, where the
 * layout viewport shrinks together with the visual one. Shared browser
 * events only (visualViewport + focus + resize/orientationchange, no
 * generic native plugin); pinch zoom (scale !== 1) is a reading
 * interaction; rotation drops the baseline, and the first sample after the
 * reset is adopted only WITHOUT text focus — a rotation that kept the IME
 * open (no native evidence) has an unknown resting height and stays
 * undecided until a resting sample re-arms it.
 */
export function useMobileKeyboardOpen(mobile: boolean) {
  const nativeImeOpen = useNativeImeVisibility();
  const heuristicOpen = useHeuristicKeyboardOpen(mobile);
  return nativeImeOpen ?? heuristicOpen;
}

function useHeuristicKeyboardOpen(mobile: boolean) {
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const baseline = useRef<number | null>(null);
  const declared = useRef(false);

  const evaluate = useCallback(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    if (viewport.scale !== 1) {
      declared.current = false;
      setKeyboardOpen(false);
      return;
    }
    const focused = isTextEntry(document.activeElement);
    if (baseline.current === null) {
      // First sample after mount or a rotation reset: adopt the height as
      // resting ONLY without text focus. A focused first sample (rotation
      // with the IME still open) has unknown resting height — stay
      // undecided until a resting sample arrives.
      if (!focused) baseline.current = viewport.height;
      return;
    }
    const inset = Math.max(0, baseline.current - viewport.height - viewport.offsetTop);
    if (inset <= KEYBOARD_MIN_INSET) {
      // Resting (keyboard-closed) sample: carry the height as the reference
      // for later shrinks. Only a recovered viewport reaches this branch, so
      // a still-open IME never clobbers the pre-keyboard baseline.
      baseline.current = viewport.height;
      declared.current = false;
      setKeyboardOpen(false);
      return;
    }
    if (mobile && focused) {
      declared.current = true;
      setKeyboardOpen(true);
      return;
    }
    if (!declared.current) {
      // A large shrink WITHOUT text focus and WITHOUT a declared keyboard
      // is not an IME (split view, chrome, a non-IME overlay): the height is
      // the new resting size, so adopt it — a later focus with no further
      // shrink must never be read as a keyboard.
      baseline.current = viewport.height;
      return;
    }
    // Declared keyboard, focus elsewhere: HOLD — focus leaving the field
    // does not close the IME; only the viewport recovery closes it above.
  }, [mobile]);

  useEffect(() => {
    if (!mobile) {
      setKeyboardOpen(false);
      declared.current = false;
      return;
    }
    evaluate();
    const viewport = window.visualViewport;
    const resetOrientation = () => {
      // Rotation swaps the resting size; drop the baseline instead of
      // reading the swap as a keyboard until real heights arrive. An IME
      // that survived the rotation loses the declaration (conservative: the
      // bar reappears) and re-declares on the next shrink once the baseline
      // is re-armed by a resting sample.
      baseline.current = null;
      declared.current = false;
      setKeyboardOpen(false);
    };
    viewport?.addEventListener('resize', evaluate);
    viewport?.addEventListener('scroll', evaluate);
    window.addEventListener('orientationchange', resetOrientation);
    window.addEventListener('resize', evaluate);
    document.addEventListener('focusin', evaluate);
    document.addEventListener('focusout', evaluate);
    return () => {
      viewport?.removeEventListener('resize', evaluate);
      viewport?.removeEventListener('scroll', evaluate);
      window.removeEventListener('orientationchange', resetOrientation);
      window.removeEventListener('resize', evaluate);
      document.removeEventListener('focusin', evaluate);
      document.removeEventListener('focusout', evaluate);
    };
  }, [evaluate, mobile]);

  return keyboardOpen;
}
