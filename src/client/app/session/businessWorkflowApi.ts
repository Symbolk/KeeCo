import type { BusinessWorkflowView } from '@keeco/contracts';
import { apiQuery } from '../../shared/api/client';
import { registerWorkspaceResource } from '../workspace/workspaceResourceRegistry';

const unregister = registerWorkspaceResource({
  id: 'business-workflow',
  validateId: (id) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id),
  close: async () => {
    /* Closing a view never cancels the owning session run. */
  }
});
if (import.meta.hot) import.meta.hot.dispose(unregister);
export const readBusinessWorkflow = (id: string, signal?: AbortSignal) =>
  apiQuery<{ workflow: BusinessWorkflowView }>(
    `/api/v1/business-workflows/${encodeURIComponent(id)}`,
    { signal }
  );
export const listBusinessWorkflows = (sessionId: string, signal?: AbortSignal) =>
  apiQuery<{ workflows: BusinessWorkflowView[] }>(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/business-workflows`,
    { signal }
  );
export const exportBusinessWorkflow = (id: string, revision: number, signal?: AbortSignal) =>
  apiQuery<{ instruction: string }>(`/api/v1/business-workflows/${encodeURIComponent(id)}/export`, {
    query: { revision },
    signal
  });
