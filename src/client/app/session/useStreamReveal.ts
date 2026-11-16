import { useEffect, useRef, useState } from 'react';
export interface StreamText {
  text: string;
  epoch: string;
}
/** The scheduled frame reads the latest target. Incoming deltas never cancel it. */
export function useStreamReveal(streams: Record<string, StreamText>) {
  const targets = useRef(streams);
  targets.current = streams;
  const [shown, setShown] = useState<Record<string, StreamText>>({});
  const shownRef = useRef(shown);
  const frame = useRef<number | undefined>(undefined);
  const last = useRef(0);
  useEffect(
    () => () => {
      if (frame.current !== undefined) window.cancelAnimationFrame(frame.current);
      frame.current = undefined;
    },
    []
  );
  useEffect(() => {
    if (frame.current !== undefined) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const render = (now: number) => {
      frame.current = undefined;
      const elapsed = Math.max(16, Math.min(250, now - last.current));
      last.current = now;
      const next: Record<string, StreamText> = {};
      let pending = false;
      let changed = false;
      for (const [id, target] of Object.entries(targets.current)) {
        const prior = shownRef.current[id];
        const length =
          prior?.epoch === target.epoch && target.text.startsWith(prior.text)
            ? prior.text.length
            : 0;
        const backlog = target.text.length - length;
        const count = reduced || backlog > 512 ? backlog : Math.max(1, Math.ceil(elapsed * 0.18));
        let through = Math.min(target.text.length, length + count);
        const char = target.text.charCodeAt(through - 1);
        if (char >= 0xd800 && char <= 0xdbff) through = Math.min(target.text.length, through + 1);
        if (through === length && prior?.epoch === target.epoch && prior.text.length === length) {
          next[id] = prior;
        } else {
          next[id] = { epoch: target.epoch, text: target.text.slice(0, through) };
          changed = true;
        }
        pending ||= through < target.text.length;
      }
      if (changed || Object.keys(next).length !== Object.keys(shownRef.current).length) {
        shownRef.current = next;
        setShown(next);
      }
      if (pending) frame.current = window.requestAnimationFrame(render);
    };
    frame.current = window.requestAnimationFrame(render);
  }, [streams]);
  // Do not flash a previous attempt while its first new animation frame is pending.
  return Object.fromEntries(
    Object.entries(shown).filter(
      ([id, value]) =>
        streams[id]?.epoch === value.epoch && streams[id]!.text.startsWith(value.text)
    )
  );
}
