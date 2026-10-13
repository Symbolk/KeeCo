import { Button as ControlButton } from '@keeco/components/basic/Controls';
/**
 * Text-selection marking (design §6): selecting text inside one message
 * shows a floating 添加到收藏夹 action; nothing is written until the user
 * clicks it. A selection spanning messages is not offered — the server
 * would refuse the quote anyway.
 */
import { type JSX, useCallback, useEffect, useState } from 'react';
import { Bookmark } from 'lucide-react';

interface SelectionTarget {
  itemId: string;
  quote: string;
  x: number;
  y: number;
}

export function useHighlightSelection(
  enabled: boolean,
  onMark: (itemId: string, quote: string) => void
): JSX.Element | null {
  const [target, setTarget] = useState<SelectionTarget | null>(null);

  const evaluate = useCallback(() => {
    if (!enabled) {
      setTarget(null);
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) {
      setTarget(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const quote = selection.toString().trim();
    if (!quote || quote.length > 4000) {
      setTarget(null);
      return;
    }
    const anchor = (range.startContainer.parentElement ?? null)?.closest<HTMLElement>(
      '[data-item-id]'
    );
    const focus = (range.endContainer.parentElement ?? null)?.closest<HTMLElement>(
      '[data-item-id]'
    );
    if (!anchor || !focus || anchor !== focus) {
      setTarget(null);
      return;
    }
    const itemId = anchor.dataset.itemId;
    if (!itemId) {
      setTarget(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    setTarget({
      itemId,
      quote,
      x: Math.min(Math.max(12, rect.left + rect.width / 2), window.innerWidth - 12),
      y: Math.min(rect.bottom + 8, window.innerHeight - 44)
    });
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const onChange = () => window.requestAnimationFrame(evaluate);
    document.addEventListener('selectionchange', onChange);
    window.addEventListener('scroll', onChange, true);
    return () => {
      document.removeEventListener('selectionchange', onChange);
      window.removeEventListener('scroll', onChange, true);
    };
  }, [enabled, evaluate]);

  useEffect(() => {
    if (!target) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTarget(null);
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [target]);

  if (!target) return null;
  return (
    <div
      className="sess-hl-selection"
      style={{ left: target.x, top: target.y, transform: 'translateX(-50%)' }}
      role="toolbar"
      aria-label="添加到收藏夹"
    >
      <ControlButton
        htmlType="button"
        onClick={() => {
          onMark(target.itemId, target.quote);
          window.getSelection()?.removeAllRanges();
          setTarget(null);
        }}
      >
        <Bookmark size={13} aria-hidden />
        添加到收藏夹
      </ControlButton>
    </div>
  );
}
