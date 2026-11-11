import KnowledgeHub from '@keeco/plugins/builtin/knowledge/client/KnowledgeHubPage';
import { knowledgeHost } from '../../workspace/knowledgeHost';
export default function KnowledgeHubPage() {
  return <KnowledgeHub {...knowledgeHost} />;
}
