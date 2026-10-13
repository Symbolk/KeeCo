import { useContext, useEffect, useRef } from 'react';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router-dom';

type Props = { active: boolean; canLeave: () => boolean | Promise<boolean>; flush?: () => Promise<void> };

/** Data-router navigation joins the editor's existing unsaved-change guard. */
export function DocumentNavigationGuard(props: Props) {
  const router = useContext(UNSAFE_DataRouterContext);
  return router && props.active ? <NavigationBlocker {...props} /> : null;
}

function NavigationBlocker({ active, canLeave, flush }: Props) {
  const actions = useRef({ canLeave, flush });
  actions.current = { canLeave, flush };
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!active) return false;
    if (currentLocation.pathname !== nextLocation.pathname) return true;
    const current = new URLSearchParams(currentLocation.search);
    const next = new URLSearchParams(nextLocation.search);
    return [
      'project',
      'fileId',
      'fileKind',
      'folderId',
      'section',
      'documentId',
      'attachmentId'
    ].some((key) => current.get(key) !== next.get(key));
  });
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    let active = true;
    void Promise.resolve().then(() => actions.current.canLeave()).then(async (allowed) => {
      if (!active) return;
      if (!allowed) { blocker.reset(); return; }
      await actions.current.flush?.();
      if (active) blocker.proceed();
    }).catch(() => { if (active) blocker.reset(); });
    return () => {
      active = false;
    };
  }, [blocker]);
  return null;
}
