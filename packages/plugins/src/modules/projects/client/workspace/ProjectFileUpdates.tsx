import { useEffect } from 'react';
import { observeProjectFiles } from '@keeco/plugins/builtin/projects/client/projectApi';

/** One observer per open project. Hints fan out to the existing version-aware readers. */
export function ProjectFileUpdates({ projectId }: { projectId: string }) {
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let checking = false;
    let forceReconcile = false;
    let revision: string | null | undefined;
    let lastReconciled = Date.now();
    let delay = 2000;
    const refresh = () => {
      lastReconciled = Date.now();
      window.dispatchEvent(new CustomEvent('keeco-project-files-changed', { detail: projectId }));
    };
    const check = async () => {
      if (controller.signal.aborted || checking) return;
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(() => void check(), 5000);
        return;
      }
      checking = true;
      try {
        const observation = await observeProjectFiles(projectId, controller.signal);
        if (controller.signal.aborted) return;
        delay = observation.state === 'watching' || observation.state === 'starting' ? 2000 : 15000;
        const changed = revision !== undefined && observation.revision !== revision;
        revision = observation.revision;
        // OS notifications may be coalesced/lost; focus, reconnect and periodic reads recover.
        if (changed || forceReconcile || Date.now() - lastReconciled >= 30000) refresh();
        forceReconcile = false;
      } catch {
        // No authoritative reply means no change claim. Recover after reconnect or next poll.
        forceReconcile = true;
        delay = Math.min(delay * 2, 30000);
      } finally {
        checking = false;
        if (!controller.signal.aborted) timer = setTimeout(() => void check(), delay);
      }
    };
    const resume = () => {
      forceReconcile = true;
      void check();
    };
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [projectId]);
  return null;
}
