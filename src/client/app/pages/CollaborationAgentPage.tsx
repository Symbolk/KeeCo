import { OfficePreviewProvider } from '@tlaic/shared/agent';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import AgentPage from './AgentPage';
import AutomationConversationPage from './AutomationConversationPage';
import ConversionConversationPage from './ConversionConversationPage';
import { parseCollaborationPurpose } from './collaborationPurpose';

/** One URL surface with purpose-specific conversation experiences. */
export default function CollaborationAgentPage() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const launchId = (location.state as { composerLaunchId?: unknown } | null)?.composerLaunchId;
  const [launchKey, setLaunchKey] = useState<string>();
  // A new desktop submission starts a fresh composer, while subsequent cid
  // navigation and window switching preserve that same conversation instance.
  if (typeof launchId === 'string' && launchId !== launchKey) setLaunchKey(launchId);
  const purpose = parseCollaborationPurpose(searchParams.get('purpose'));

  if (purpose === 'conversion') return <ConversionConversationPage />;
  if (purpose === 'automation') return <AutomationConversationPage />;
  return (
    <OfficePreviewProvider key={launchKey}>
      <AgentPage />
    </OfficePreviewProvider>
  );
}
