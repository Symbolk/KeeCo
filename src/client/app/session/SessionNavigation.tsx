import { IconButton } from '@keeco/components/basic';
import { TimelineNavigationButton } from '@keeco/components/advanced/TimelineNavigationButton';
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Bookmark, ChevronUp, Loader2 } from 'lucide-react';
import { listSessionHighlights } from '../../shared/api/highlights';
import { HIGHLIGHTS_CHANGED_EVENT } from './highlightsShared';
import type { SessionItemView } from './types';
import './SessionNavigation.css';

export interface SessionNavigationEntry {
  key: string;
  question: string;
  answer: string;
  item?: SessionItemView;
}

/** Reads persisted personal marks, including later pages; stale requests never cross sessions. */
function useMarkedMessages(sessionId?: string) {
  const [result, setResult] = useState<{ sessionId: string; ids: Set<string> }>();
  useEffect(() => {
    if (!sessionId) return;
    let generation = 0;
    let disposed = false;
    const refresh = async () => {
      const request = ++generation;
      const ids = new Set<string>();
      let cursor: string | undefined;
      try {
        do {
          const page = await listSessionHighlights(sessionId, {
            origin: 'mine',
            type: 'quote',
            status: 'active',
            limit: 100,
            cursor
          });
          if (disposed || request !== generation) return;
          for (const mark of page.highlights) {
            if (mark.source.kind === 'session_item' && mark.source.available)
              ids.add(mark.source.locator?.itemId ?? mark.source.id);
          }
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
        setResult({ sessionId, ids });
      } catch {
        /* Saving remains available; the parent displays mutation failures. */
      }
    };
    void refresh();
    window.addEventListener(HIGHLIGHTS_CHANGED_EVENT, refresh);
    return () => {
      disposed = true;
      window.removeEventListener(HIGHLIGHTS_CHANGED_EVENT, refresh);
    };
  }, [sessionId]);
  return result?.sessionId === sessionId ? result?.ids : undefined;
}

export default function SessionNavigation({
  entries,
  scrollRef,
  contentRef,
  onNavigate,
  onMark,
  sessionId,
  hasOlder,
  loadingOlder,
  onLoadOlder
}: {
  entries: SessionNavigationEntry[];
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  onNavigate: (key: string) => void;
  onMark?: (item: SessionItemView) => void | Promise<void>;
  sessionId?: string;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder?: () => Promise<void>;
}) {
  const [active, setActive] = useState<string>();
  const [preview, setPreview] = useState<{ key: string; top: number }>();
  const [pending, setPending] = useState<string>();
  const rootRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const marks = useMarkedMessages(onMark ? sessionId : undefined);
  const keys = JSON.stringify(entries.map((entry) => entry.key));
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const rounds = Array.from(
      scroll.querySelectorAll<HTMLElement>('.sess-round[data-timeline-anchor]')
    );
    const update = () => {
      const top = scroll.getBoundingClientRect().top + 48;
      let current = rounds[0];
      for (const round of rounds) {
        if (round.getBoundingClientRect().top <= top) current = round;
        else break;
      }
      setActive(current?.dataset.timelineAnchor);
    };
    update();
    scroll.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    if (contentRef.current) observer?.observe(contentRef.current);
    observer?.observe(scroll);
    return () => {
      scroll.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [keys, scrollRef, contentRef]);
  useEffect(() => {
    const rail = railRef.current;
    const current = rail?.querySelector<HTMLElement>('[aria-current]');
    if (!rail || !current) return;
    const viewport = rail.getBoundingClientRect();
    const rect = current.getBoundingClientRect();
    if (rect.top < viewport.top) rail.scrollTop += rect.top - viewport.top;
    else if (rect.bottom > viewport.bottom) rail.scrollTop += rect.bottom - viewport.bottom;
  }, [active, keys]);
  const selected = entries.find((entry) => entry.key === preview?.key);
  const previewIndex = entries.findIndex((entry) => entry.key === preview?.key);
  const show = (entry: SessionNavigationEntry, button: HTMLElement) => {
    const root = rootRef.current?.getBoundingClientRect();
    if (!root) return;
    setPreview({
      key: entry.key,
      top: Math.max(0, Math.min(button.getBoundingClientRect().top - root.top, root.height - 144))
    });
  };
  if (!entries.length) return null;
  const marked = selected?.item && marks?.has(selected.item.itemId);
  return (
    <nav
      className="sess-navigation"
      aria-label="对话导航"
      ref={rootRef}
      onMouseLeave={() => setPreview(undefined)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPreview(undefined);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setPreview(undefined);
          event.stopPropagation();
        }
      }}
    >
      <div className="sess-navigation-rail" ref={railRef} onScroll={() => setPreview(undefined)}>
        {hasOlder && onLoadOlder ? (
          <TimelineNavigationButton
            htmlType="button"
            aria-label="加载更早的对话"
            title="加载更早的对话"
            disabled={loadingOlder}
            onClick={() => void onLoadOlder()}
          >
            {loadingOlder ? (
              <Loader2 size={13} className="sess-spinner" />
            ) : (
              <ChevronUp size={13} />
            )}
          </TimelineNavigationButton>
        ) : null}
        {entries.map((entry, index) => {
          const isMarked = !!(entry.item && marks?.has(entry.item.itemId));
          // A soft falloff around the hovered/focused round; reading position
          // remains a separate color state, even when previewing another round.
          const proximity =
            previewIndex < 0 ? 0 : Math.max(0, 1 - Math.abs(index - previewIndex) / 5) ** 2;
          return (
            <TimelineNavigationButton
              htmlType="button"
              key={entry.key}
              aria-label={`第 ${index + 1} 轮：${entry.question.slice(0, 80)}`}
              aria-current={active === entry.key ? 'step' : undefined}
              data-marked={isMarked || undefined}
              aria-description={isMarked ? '已添加到收藏夹' : undefined}
              style={{ '--navigation-proximity': proximity } as CSSProperties}
              onMouseEnter={(event) => show(entry, event.currentTarget)}
              onFocus={(event) => show(entry, event.currentTarget)}
              onClick={() => onNavigate(entry.key)}
            >
              <span className="sess-navigation-tick" aria-hidden="true" />
              {isMarked ? <span className="sess-navigation-dot" aria-hidden="true" /> : null}
            </TimelineNavigationButton>
          );
        })}
      </div>
      {selected && preview ? (
        <div className="sess-navigation-preview" style={{ top: preview.top }}>
          <TimelineNavigationButton
            htmlType="button"
            kind="excerpt"
            onClick={() => onNavigate(selected.key)}
            aria-label="跳转到这轮对话"
          >
            <strong>{selected.question}</strong>
            <span>{selected.answer || '暂无回复'}</span>
          </TimelineNavigationButton>
          {selected.item && onMark ? (
            <IconButton
              htmlType="button"

              label={marked ? '已添加到收藏夹' : '添加到收藏夹'}
              title={marked ? '已添加到收藏夹，可在收藏夹中管理' : '将这条提问添加到收藏夹'}
              aria-pressed={!!marked}
              disabled={!!pending || !!marked}
              onClick={async () => {
                setPending(selected.key);
                try {
                  await onMark(selected.item!);
                } finally {
                  setPending(undefined);
                }
              }}
              size="small"
              icon={
                pending === selected.key ? (
                  <Loader2 size={16} className="sess-spinner" />
                ) : (
                  <Bookmark size={16} fill={marked ? 'currentColor' : 'none'} />
                )
              }
            />
          ) : null}
        </div>
      ) : null}
    </nav>
  );
}
