import { useContext, useEffect } from 'react';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router-dom';

type Props = { active: boolean; canLeave: () => boolean; flush?: () => Promise<void> };

/** Data-router navigation joins the editor's existing unsaved-change guard. */
export function DocumentNavigationGuard(props: Props) {
  const router = useContext(UNSAFE_DataRouterContext);
  return router ? <NavigationBlocker {...props} /> : null;
}

function NavigationBlocker({ active, canLeave, flush }: Props) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!active) return false;
    if (currentLocation.pathname !== nextLocation.pathname) return true;
    const current = new URLSearchParams(currentLocation.search);
    const next = new URLSearchParams(nextLocation.search);
    return ['fileId', 'fileKind', 'folderId', 'section', 'documentId', 'attachmentId'].some(
      (key) => current.get(key) !== next.get(key)
    );
  });
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (!canLeave()) {
      blocker.reset();
      return;
    }
    let active = true;
    void (flush?.() ?? Promise.resolve())
      .then(() => {
        if (active) blocker.proceed();
      })
      .catch(() => {
        if (active) blocker.reset();
      });
    return () => {
      active = false;
    };
  }, [blocker, canLeave, flush]);
  return null;
}
