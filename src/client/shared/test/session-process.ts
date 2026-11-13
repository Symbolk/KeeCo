import { projectSessionProcess } from '@keeco/session/process-projection';
import type { SessionItemView } from '@keeco/contracts';

/** Test host: model receipt fixtures are followed by a settlement which names
 * the delivered reply, as SessionAdvance now does. No browser fallback is involved. */
export function projectSessionFixture(items: SessionItemView[]): SessionItemView[] {
  for (const item of items) {
    const p = item.payload as Record<string, unknown> | null;
    if (p?.lastEventType === 'run.settled' && p.status === 'succeeded' && !p.resultItemId) {
      const reply = items.findLast((candidate) => {
        const value = candidate.payload as Record<string, unknown> | null;
        return (
          candidate.kind === 'agent_message' &&
          candidate !== item &&
          value !== null &&
          value.runId === p.runId &&
          value.lastEventType !== 'run.settled' &&
          value.phase !== 'commentary' &&
          !!(value.text || value.summary)
        );
      });
      if (reply) item.payload = { ...p, resultItemId: reply.itemId };
    }
    Object.defineProperty(item, 'process', {
      configurable: true,
      enumerable: true,
      get() {
        const payload = this.payload as Record<string, unknown> | null;
        const delivered = this.kind === 'agent_message' && payload?.text && !payload.callId;
        return projectSessionProcess(
          delivered
            ? {
                itemId: this.itemId,
                sessionId: this.sessionId,
                kind: this.kind,
                parentItemId: this.parentItemId,
                revision: this.revision,
                throughCursor: this.throughCursor,
                audience: this.audience,
                payload: { phase: 'final_answer', ...payload }
              }
            : this
        );
      }
    });
  }
  return items;
}
