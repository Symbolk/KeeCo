import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveSuperEntry, type EntryRoutingDecision } from '@keeco/shared/api';

export type EntryPreparationAction = 'continue' | 'new' | 'retry' | 'cancel';
export type EntryPreparationState = {
  goal: string;
  phase: 'resolving' | 'related' | 'failed' | 'admitting';
  decision?: EntryRoutingDecision;
  error?: string;
};
type Session = {
  controller: AbortController;
  choose?: (action: EntryPreparationAction) => void;
};
const independentDecision = (): EntryRoutingDecision => ({
  context: [],
  scene: 'general',
  reason: '用户选择独立开始'
});

// Preparation has no execution side effects. Only the returned decision may
// enter message admission; a cancelled/unmounted session can never return one.
export function useEntryPreparation() {
  const [state, setState] = useState<EntryPreparationState>();
  const active = useRef<Session | undefined>(undefined);
  const choose = useCallback((action: EntryPreparationAction) => {
    active.current?.choose?.(action);
  }, []);
  useEffect(
    () => () => {
      const session = active.current;
      active.current = undefined;
      session?.controller.abort();
      session?.choose?.('cancel');
    },
    []
  );

  const prepare = useCallback(
    async (
      request: Parameters<typeof resolveSuperEntry>[0],
      cached?: EntryRoutingDecision
    ): Promise<EntryRoutingDecision | null> => {
      if (active.current) return null;
      const session: Session = { controller: new AbortController() };
      active.current = session;
      const action = () =>
        new Promise<EntryPreparationAction>((resolve) => {
          session.choose = resolve;
        });
      try {
        for (;;) {
          setState({ goal: request.goal, phase: 'resolving' });
          const result = await Promise.race([
            (cached
              ? Promise.resolve(cached)
              : resolveSuperEntry(request, session.controller.signal)
            )
              .then((decision) => ({ decision }))
              .catch((error: unknown) => ({ error })),
            action().then((choice) => ({ choice }))
          ]);
          if (active.current !== session) return null;
          if ('choice' in result) return result.choice === 'new' ? independentDecision() : null;
          if ('error' in result) {
            setState({
              goal: request.goal,
              phase: 'failed',
              error: result.error instanceof Error ? result.error.message : '暂时无法核对相关事项。'
            });
            const choice = await action();
            if (active.current !== session) return null;
            if (choice === 'retry') continue;
            return choice === 'new' ? independentDecision() : null;
          }
          const decision = result.decision;
          if (!decision.target) return decision;
          setState({ goal: request.goal, phase: 'related', decision });
          const choice = await action();
          if (active.current !== session) return null;
          if (choice === 'continue') return decision;
          return choice === 'new' ? independentDecision() : null;
        }
      } finally {
        session.controller.abort();
        if (active.current === session) {
          active.current = undefined;
          setState(undefined);
        }
      }
    },
    []
  );
  return { state, prepare, choose };
}
