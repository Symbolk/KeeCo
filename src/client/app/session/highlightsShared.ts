/**
 * Shared pieces of the session Highlights UI: labels, the marking helper the
 * timeline and selection flows call, and the lightweight change event the
 * count badge and card listen to (no focus stealing, design §6).
 */
import type { HighlightView } from '@keeco/contracts';
import { createHighlight, dismissHighlight } from '../../shared/api/highlights';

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

/** Mark one message (whole or selected span). The server re-verifies the
 * quote against the stored item; a mismatch surfaces as a 400. */
export async function markSessionItemHighlight(input: {
  sessionId: string;
  itemId: string;
  quote?: string;
  prefix?: string;
  suffix?: string;
  title?: string;
}): Promise<HighlightView> {
  const view = await createHighlight({
    scope: { kind: 'session', sessionId: input.sessionId },
    type: 'quote',
    source: {
      kind: 'session_item',
      sessionId: input.sessionId,
      itemId: input.itemId,
      ...(input.quote !== undefined
        ? { quote: input.quote, prefix: input.prefix, suffix: input.suffix }
        : {})
    },
    ...(input.title ? { title: input.title } : {})
  });
  notifyHighlightsChanged();
  return view;
}

export async function unmarkHighlight(id: string): Promise<void> {
  await dismissHighlight(id);
  notifyHighlightsChanged();
}

/** Scroll a message into view and flash it briefly (source jump, §6). */
export function revealHighlightSource(itemId: string): boolean {
  const node = document.querySelector<HTMLElement>(
    `[data-item-id="${CSS.escape(itemId)}"]`
  );
  if (!node) return false;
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
      return view.source.available ? '会话文件' : '会话文件（来源已不可用）';
    case 'tool_approval':
      return view.source.available ? '授权记录' : '授权记录（来源已不可用）';
    case 'memory_record':
      return view.source.available ? '记忆更新' : '记忆（来源已不可用）';
    default:
      return '来源';
  }
}
