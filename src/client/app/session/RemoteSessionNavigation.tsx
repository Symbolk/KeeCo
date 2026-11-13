import { NativeAgentBadge } from '../permissions/NativeAgentBadge';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import {
  SidebarIconButton,
  SidebarLink,
  SidebarSectionButton
} from '@keeco/components/advanced/SidebarNavigation';
import { Button } from '@keeco/components/basic/Controls';
import { interfaceCopy } from '../../shared/interfaceCopy';
import { remoteSessionLink } from './SessionAccess';
import { useRemoteSessionGroups } from './useRemoteSessionGroups';
import './RemoteSessionNavigation.css';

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
  return (
    <div className="remote-session-navigation">
      {query.isError && (
        <div role="alert" className="remote-session-recovery">
          <span>{interfaceCopy('远端会话读取失败')}</span>
          <Button disabled={query.isFetching} onClick={() => void query.refetch()}>
            {interfaceCopy('重试')}
          </Button>
        </div>
      )}
      {query.isPending && (
        <p role="status" className="remote-session-status">
          {interfaceCopy('正在读取远端会话…')}
        </p>
      )}
      {query.data?.groups.map((group) => (
        <section
          key={group.deviceId}
          aria-label={interfaceCopy('远端设备：{{name}}', { name: group.label })}
        >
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
            {collapsed.has(group.deviceId) ? (
              <ChevronRight size={14} aria-hidden />
            ) : (
              <ChevronDown size={14} aria-hidden />
            )}
            <span className="remote-session-device-label">
              {interfaceCopy('远端设备：{{name}}', { name: group.label })}
            </span>
          </SidebarSectionButton>
          {group.state !== 'available' && (
            <div className="remote-session-recovery" role="status">
              <span>{interfaceCopy('远端会话暂不可用')}</span>
              <div className="remote-session-actions">
                <SidebarIconButton
                  aria-label={interfaceCopy(query.isFetching ? '正在刷新…' : '刷新')}
                  title={interfaceCopy('刷新')}
                  disabled={query.isFetching}
                  loading={query.isFetching}
                  onClick={() => void query.refetch()}
                  icon={<RefreshCw size={14} aria-hidden />}
                />
                <SidebarLink
                  kind="shortcut"
                  to="/profile/devices"
                  onClick={(event) => {
                    if (beforeNavigate?.() === false) event.preventDefault();
                  }}
                >
                  {interfaceCopy('设备管理')}
                </SidebarLink>
              </div>
            </div>
          )}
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
                      <NativeAgentBadge iconOnly source={undefined} fallback="agent" />
                      <span>{session.title || interfaceCopy('新会话')}</span>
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
