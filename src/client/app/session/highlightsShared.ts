/**
 * Shared pieces of the existing Highlights UI: labels and the change event the
 * count badge and card listen to (no focus stealing, design §6).
 */
import { flushSync } from 'react-dom';
import type { HighlightView } from '@keeco/contracts';
import { dismissHighlight } from '../../shared/api/highlights';

export const highlightTypeLabels: Record<HighlightView['type'], string> = {
  memory_change: '记忆',
  authorization: '授权',
  decision: '决策',
  observation: '观点',
  quote: '引用',
  file: '文件',
  milestone: '里程碑'
};

export const HIGHLIGHTS_CHANGED_EVENT = 'keeco:highlights-changed';

export function notifyHighlightsChanged(): void {
  window.dispatchEvent(new CustomEvent(HIGHLIGHTS_CHANGED_EVENT));
}

export async function unmarkHighlight(id: string): Promise<void> {
  await dismissHighlight(id);
  notifyHighlightsChanged();
}

/** Scroll a message into view and flash it briefly (source jump, §6). */
export function revealHighlightSource(itemId: string): boolean {
  const node = document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(itemId)}"]`);
  if (!node) return false;
  // Source links also reach messages folded by the turn control.
  // Open outer disclosures first so each controlled subtree is visible.
  const ancestors: HTMLElement[] = [];
  for (let parent = node.parentElement; parent; parent = parent.parentElement)
    ancestors.unshift(parent);
  for (const parent of ancestors) {
    if (parent instanceof HTMLDetailsElement && !parent.open) parent.open = true;
    if (!parent.hidden) continue;
    const control = parent.id
      ? Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-controls]')).find(
          (button) => button.getAttribute('aria-controls')?.split(/\s+/).includes(parent.id)
        )
      : parent.closest('.sess-process')?.querySelector<HTMLButtonElement>('[data-turn-process]');
    if (control?.getAttribute('aria-expanded') !== 'false' || control.disabled) return false;
    flushSync(() => control.click());
    if (parent.hidden) return false;
  }
  node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  node.classList.add('sess-highlight-flash');
  window.setTimeout(() => node.classList.remove('sess-highlight-flash'), 2400);
  return true;
}

export function highlightSourceLabel(view: HighlightView): string {
  switch (view.source.kind) {
    case 'session_item':
      return view.source.available ? '会话消息' : '会话消息（来源已不可用）';
    case 'artifact_version':
      return view.source.available ? '会话产物' : '会话产物（来源已不可用）';
    case 'tool_approval':
      return view.source.available ? '授权记录' : '授权记录（来源已不可用）';
    case 'memory_record':
      return view.source.available ? '记忆更新' : '记忆（来源已不可用）';
    default:
      return '来源';
  }
}
