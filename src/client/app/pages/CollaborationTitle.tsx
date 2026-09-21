import { useEffect, useRef, useState } from 'react';

/** Animate replacements, not history hydration. The parent keys by collaboration
 * identity so switching conversations cannot display another conversation's text. */
export function CollaborationTitle({ title }: { title: string }) {
  const [displayed, setDisplayed] = useState(title);
  const target = useRef(title);
  useEffect(() => {
    if (target.current === title) return;
    target.current = title;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (motion?.matches) {
      setDisplayed(title);
      return;
    }
    const characters = Array.from(
      new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(title),
      (part) => part.segment
    );
    let count = 0;
    setDisplayed('');
    const timer = window.setInterval(() => {
      count += 1;
      setDisplayed(characters.slice(0, count).join(''));
      if (count >= characters.length) window.clearInterval(timer);
    }, 35);
    const stopAnimation = () => {
      if (!motion?.matches) return;
      window.clearInterval(timer);
      setDisplayed(title);
    };
    motion?.addEventListener?.('change', stopAnimation);
    return () => {
      window.clearInterval(timer);
      motion?.removeEventListener?.('change', stopAnimation);
    };
  }, [title]);
  return (
    <span aria-label={title}>
      <span aria-hidden="true">{displayed || '\u200b'}</span>
    </span>
  );
}
