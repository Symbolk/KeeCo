import { ResourceExplorer, ExplorerLayoutSwitch } from './ResourceExplorer';
import { QueryMessage } from './WorkspacePanelPrimitives';
import type { KnowledgeUIHost } from '@keeco/plugins/builtin/knowledge/client/host';
export const knowledgeHost: KnowledgeUIHost = {
  Frame: ResourceExplorer,
  LayoutSwitch: ExplorerLayoutSwitch,
  QueryMessage
};
