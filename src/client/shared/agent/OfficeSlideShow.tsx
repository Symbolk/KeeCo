import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageSquareText, X } from 'lucide-react';
import type { OfficeSlide } from '../api/office';

export function OfficeSlideShow({
  slides,
  initialIndex,
  renderSlide,
  onClose
}: {
  slides: OfficeSlide[];
  initialIndex: number;
  renderSlide: (slideId: string) => Promise<string>;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(initialIndex);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [notes, setNotes] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const slide = slides[index];
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => before?.focus();
  }, []);
  useEffect(() => {
    let active = true;
    setSvg('');
    setError('');
    if (slide)
      void renderSlide(slide.slideId)
        .then((svg) => {
          if (active) setSvg(svg);
        })
        .catch(() => {
          if (active) setError('这一页暂时无法加载。');
        });
    return () => {
      active = false;
    };
  }, [renderSlide, slide?.slideId, retry]);
  const previous = () => setIndex((index) => Math.max(0, index - 1));
  const next = () => setIndex((index) => Math.min(slides.length - 1, index + 1));
  return createPortal(
    <div
      className="office-slide-show"
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="幻灯片放映"
      onKeyDown={(event) => {
        if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(event.key)) {
          event.preventDefault();
          next();
        }
        if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) {
          event.preventDefault();
          previous();
        }
        if (event.key === 'Home') {
          event.preventDefault();
          setIndex(0);
        }
        if (event.key === 'End') {
          event.preventDefault();
          setIndex(slides.length - 1);
        }
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
        if (event.key === 'Tab') {
          const buttons = [
            ...(root.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
          ];
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
          event.preventDefault();
          buttons[(current + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
        }
      }}
    >
      <header>
        <span>
          {index + 1} / {slides.length}
        </span>
        <button type="button" aria-label="退出放映" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <main>
        {svg ? (
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
            alt={`放映第 ${index + 1} 页`}
          />
        ) : error ? (
          <div role="alert">
            {error}
            <button type="button" onClick={() => setRetry((value) => value + 1)}>
              重试本页
            </button>
          </div>
        ) : (
          <p role="status">正在加载第 {index + 1} 页…</p>
        )}
      </main>
      {notes ? (
        <aside aria-label="演讲者备注">{slide?.notes || '本页没有演讲者备注。'}</aside>
      ) : null}
      <footer>
        <button type="button" aria-label="上一张幻灯片" disabled={index === 0} onClick={previous}>
          <ChevronLeft size={20} />
        </button>
        <span>← → 切换 · Esc 退出</span>
        <button
          type="button"
          aria-label="下一张幻灯片"
          disabled={index === slides.length - 1}
          onClick={next}
        >
          <ChevronRight size={20} />
        </button>
        <button
          type="button"
          aria-label="显示演讲者备注"
          aria-pressed={notes}
          onClick={() => setNotes(!notes)}
        >
          <MessageSquareText size={18} />
        </button>
      </footer>
    </div>,
    document.body
  );
}
