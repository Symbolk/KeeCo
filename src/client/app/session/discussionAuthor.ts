import type { SessionItemView } from './types';
import type { SessionDiscussionReference } from '@keeco/contracts';

/** Read only the host signature projected on a visible native Session input. */
export function discussionAuthor(item?: SessionItemView) {
  if (item?.kind !== 'user_message' || !item.payload || typeof item.payload !== 'object')
    return undefined;
  const payload = item.payload as {
    discussionAuthor?: { id?: unknown; name?: unknown };
    inputId?: string;
    inputSeq?: number;
    excerpt?: string;
    discussionRelation?: SessionDiscussionReference;
  };
  const actor = payload.discussionAuthor;
  if (!actor || typeof actor.id !== 'string' || !actor.id) return undefined;
  return {
    id: actor.id,
    name: typeof actor.name === 'string' ? actor.name : undefined,
    inputId: payload.inputId,
    inputSeq: payload.inputSeq ?? 0,
    excerpt: payload.excerpt ?? '',
    relation: payload.discussionRelation
  };
}

export function discussionInputLink(sessionId: string, inputId: string) {
  const query = new URLSearchParams({ panel: 'participants', highlightItem: 'input:' + inputId });
  return '/session/' + encodeURIComponent(sessionId) + '?' + query.toString();
}
