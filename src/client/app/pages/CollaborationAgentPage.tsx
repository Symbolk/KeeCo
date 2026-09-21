import { OfficePreviewProvider } from '@tlaic/shared/agent';
import { useSearchParams } from 'react-router-dom';
import AgentPage from './AgentPage';
import AutomationConversationPage from './AutomationConversationPage';
import ConversionConversationPage from './ConversionConversationPage';
import { parseCollaborationPurpose } from './collaborationPurpose';

/** One URL surface with purpose-specific conversation experiences. */
export default function CollaborationAgentPage() {
  const [searchParams] = useSearchParams();
  const purpose = parseCollaborationPurpose(searchParams.get('purpose'));

  if (purpose === 'conversion') return <ConversionConversationPage />;
  if (purpose === 'automation') return <AutomationConversationPage />;
  return (
    <OfficePreviewProvider>
      <AgentPage />
    </OfficePreviewProvider>
  );
}
