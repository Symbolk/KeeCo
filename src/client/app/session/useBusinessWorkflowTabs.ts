import { useEffect } from 'react';
import { listBusinessWorkflows } from './businessWorkflowApi';
import { resourceTab } from '../workspace/workspaceResourceRegistry';
import type { SessionTab } from '../workspace/useWorkspaceTabs';

export function useBusinessWorkflowTabs(input: {
  sessionId?: string;
  enabled: boolean;
  isCurrent: () => boolean;
  attach: (tab: SessionTab) => void;
}) {
  const { sessionId, enabled, isCurrent, attach } = input;
  useEffect(() => {
    if (!enabled || !sessionId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const discover = async () => {
      try {
        const page = await listBusinessWorkflows(sessionId, controller.signal);
        if (controller.signal.aborted || !isCurrent()) return;
        for (const workflow of page.workflows.toReversed())
          attach(resourceTab('business-workflow', workflow.id, workflow.name));
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'status' in error &&
          [401, 403, 404, 501].includes(Number(error.status))
        )
          return;
        /* Workspace reads expose errors; discovery never grants access. */
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void discover(), 5000);
    };
    void discover();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [sessionId, enabled, isCurrent, attach]);
}
