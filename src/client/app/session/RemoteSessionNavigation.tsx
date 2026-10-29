import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { SidebarLink, SidebarSectionButton } from '@keeco/components/advanced/SidebarNavigation';
import { Button } from '@keeco/components/basic/Controls';
import { interfaceCopy } from '../../shared/interfaceCopy';
import { remoteSessionLink } from './SessionAccess';
import { useRemoteSessionGroups } from './useRemoteSessionGroups';

export function RemoteSessionNavigation({
  refresh,
  beforeNavigate
}: {
  identity?: string;
  refresh: number;
  beforeNavigate?: () => boolean;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const location = useLocation();
  const query = useRemoteSessionGroups(refresh);
  if (!query.enabled) return null;
  if (query.isError)
    return (
      <div role="status">
        <Button onClick={() => void query.refetch()}>
          {interfaceCopy('设备会话读取失败，重试')}
        </Button>
      </div>
    );
  return (
    <div className="remote-session-navigation">
      {query.data?.groups.map((group) => (
        <section key={group.deviceId} aria-label={group.label}>
          <SidebarSectionButton
            onClick={() =>
              setCollapsed((previous) => {
                const next = new Set(previous);
                if (next.has(group.deviceId)) next.delete(group.deviceId);
                else next.add(group.deviceId);
                return next;
              })
            }
            aria-expanded={!collapsed.has(group.deviceId)}
          >
            {collapsed.has(group.deviceId) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            {group.label}
            {group.state !== 'available' && <span>{interfaceCopy('不可达')}</span>}
          </SidebarSectionButton>
          {!collapsed.has(group.deviceId) && (
            <ul className="sess-history-list">
              {group.sessions.map((session) => {
                const href = remoteSessionLink({
                  pairingId: session.pairingId ?? group.pairingId,
                  grantId: session.grantId,
                  deviceId: group.deviceId,
                  sessionId: session.id
                });
                return (
                  <li key={session.id}>
                    <SidebarLink
                      to={href}
                      aria-current={
                        location.pathname + location.search === href ? 'page' : undefined
                      }
                      onClick={(event) => {
                        if (beforeNavigate?.() === false) event.preventDefault();
                      }}
                    >
                      {session.title || interfaceCopy('新会话')}
                      {!session.actions.includes('input.submit') && (
                        <span>{interfaceCopy('只读')}</span>
                      )}
                    </SidebarLink>
                  </li>
                );
              })}
            </ul>
          )}
          {!collapsed.has(group.deviceId) &&
            group.state === 'available' &&
            !group.sessions.length && <span>{interfaceCopy('暂无获准会话')}</span>}
        </section>
      ))}
    </div>
  );
}
