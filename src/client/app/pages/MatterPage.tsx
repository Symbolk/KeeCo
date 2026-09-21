import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@tlaic/shared/auth';
import { queryKeys } from '@tlaic/shared/hooks';
import { GuestAccessEmpty } from '../guestAccess';
import { MatterDetails } from './MatterDetails';
import { saveWorkingMatterSelection } from './matterRunSelection';
import { agentCollaborationPath } from './agentCollaborationRoute';
import './MattersPage.css';

export default function MatterPage() {
  const [search] = useSearchParams();
  const matterId = search.get('matterId')?.trim();
  const { status, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const from = (location.state as { from?: unknown } | null)?.from;
  const back =
    typeof from === 'string' && (from === '/matters' || from.startsWith('/matters?'))
      ? from
      : '/matters';

  return (
    <main className="matters-page matter-standalone-page" aria-label="事项工作区">
      {status !== 'authenticated' ? (
        <GuestAccessEmpty description="登录后查看事项" />
      ) : !matterId ? (
        <GuestAccessEmpty description="事项链接不完整" hint="请从事项列表重新打开。" />
      ) : (
        <MatterDetails
          key={matterId}
          matterId={matterId}
          currentUserId={user?.id}
          onContinue={(entry, context) => {
            saveWorkingMatterSelection(context, user?.id, entry.collaborationId, user?.tenantId);
            navigate(agentCollaborationPath(entry.collaborationId, new URLSearchParams()), {
              state: { focusCollaborationComposer: entry.collaborationId }
            });
          }}
          onBack={() => navigate(back)}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
          }}
        />
      )}
    </main>
  );
}
