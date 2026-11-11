import { terminalResourcePolicy } from '@keeco/plugins/builtin/user-terminal/client/terminalApi';
import { registerWorkspaceResource } from '../workspaceResourceRegistry';
const unregister = registerWorkspaceResource(terminalResourcePolicy);
if (import.meta.hot) import.meta.hot.dispose(unregister);
