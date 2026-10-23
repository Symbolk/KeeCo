import type { UserTerminalFrame, UserTerminalInfo, TerminalOperation } from '@keeco/contracts';
import { apiCommand } from '../../../shared/api/client';
import { registerWorkspaceResource } from '../workspaceResourceRegistry';
export const terminalCommand = <T = { info: UserTerminalInfo }>(
  id: string,
  operation: TerminalOperation
) => apiCommand<T>(`/api/v1/user-terminals/${encodeURIComponent(id)}`, operation);
export const readTerminal = (id: string, after?: number, lease?: string) =>
  terminalCommand<UserTerminalFrame>(id, {
    action: 'read',
    ...(after === undefined ? {} : { after }),
    ...(lease ? { lease } : {})
  });
const unregister = registerWorkspaceResource({
  id: 'terminal',
  validateId: (id) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id),
  close: async (id) => {
    try {
      await terminalCommand(id, { action: 'close' });
    } catch (error) {
      if (!(error instanceof Error) || !('status' in error) || error.status !== 404) throw error;
    }
  }
});
if (import.meta.hot) import.meta.hot.dispose(unregister);
