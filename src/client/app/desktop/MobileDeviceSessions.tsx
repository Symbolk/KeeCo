import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  CircleAlert,
  MessagesSquare,
  MonitorX,
  RefreshCw,
  Search,
  ShieldAlert,
  WifiOff,
  X
} from 'lucide-react';
import { Button, ContentState } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useRemoteSessionGroups } from '../session/useRemoteSessionGroups';
import { remoteSessionLink } from '../session/SessionAccess';
import { useSharedSessionLayout } from '../session/SessionLayout';
import {
  peerSessionStatus,
  peerSessionPermission
} from '@keeco/plugins/connections/client/peerSessionPresentation';

export function MobileDeviceSessions({
  deviceId,
  searchOpen,
  onCloseSearch
}: {
  deviceId: string;
  searchOpen: boolean;
  onCloseSearch: () => void;
}) {
  const query = useRemoteSessionGroups();
  const location = useLocation();
  const layout = useSharedSessionLayout();
  const [search, setSearch] = useState('');
  const group = query.data?.groups.find((item) => item.deviceId === deviceId);
  const message = group && peerSessionStatus(group);
  const refreshing = query.refreshingDevices.has(deviceId);
  const sessions =
    group?.sessions.filter(
      (session) =>
        !searchOpen || session.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    ) ?? [];
  return (
    <section
      className="mobile-device-sessions"
      aria-label={group?.label ?? interfaceCopy('设备会话')}
    >
      {searchOpen && (
        <div className="mobile-device-search">
          <UnifiedSearchInput
            autoFocus
            value={search}
            onChange={setSearch}
            aria-label={interfaceCopy('搜索此设备会话')}
            placeholder={interfaceCopy('搜索此设备会话')}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onCloseSearch();
            }}
          />
          <Button type="text" aria-label={interfaceCopy('关闭搜索')} onClick={onCloseSearch}>
            <X size={20} />
          </Button>
        </div>
      )}
      {query.isLoading || group?.state === 'checking' ? (
        <ContentState busy title={interfaceCopy('正在读取会话…')} />
      ) : query.isError ? (
        <ContentState
          tone="error"
          title={interfaceCopy('设备会话读取失败')}
          actions={
            <Button
              variant="outlined"
              icon={<RefreshCw size={16} />}
              loading={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {interfaceCopy('重试')}
            </Button>
          }
        />
      ) : !group ? (
        <ContentState
          tone="warning"
          icon={<MonitorX size={32} />}
          title={interfaceCopy('此设备已不在连接列表中')}
          actions={<Link to="/profile/devices">{interfaceCopy('检查设备')}</Link>}
        />
      ) : group.state !== 'available' || group.sessionsState === 'unavailable' ? (
        <ContentState
          tone={group.sessionsState === 'unavailable' ? 'error' : 'warning'}
          icon={
            group.state === 'blocked' ? (
              <ShieldAlert size={32} />
            ) : group.state === 'unavailable' ? (
              <WifiOff size={32} />
            ) : (
              <CircleAlert size={32} />
            )
          }
          title={interfaceCopy(message!)}
          actions={
            <>
              <Button
                variant="outlined"
                icon={<RefreshCw size={16} />}
                loading={refreshing}
                onClick={() => void query.refreshDevice(deviceId)}
              >
                {interfaceCopy('重试')}
              </Button>
              <Link to="/profile/devices">{interfaceCopy('检查设备')}</Link>
            </>
          }
        />
      ) : !group.sessions.length ? (
        <ContentState
          icon={<MessagesSquare size={32} />}
          title={interfaceCopy(
            group.sessionsState === 'empty' ? '没有可访问的会话' : '尚未共享会话'
          )}
          description={
            group.sessionsState !== 'empty'
              ? interfaceCopy('请在「{{name}}」选择要共享的会话。', { name: group.label })
              : undefined
          }
          actions={
            <>
              <Button
                variant="outlined"
                icon={<RefreshCw size={16} />}
                loading={refreshing}
                onClick={() => void query.refreshDevice(deviceId)}
              >
                {interfaceCopy('刷新会话')}
              </Button>
              <Link to="/profile/devices">{interfaceCopy('管理设备')}</Link>
            </>
          }
        />
      ) : !sessions.length ? (
        <ContentState
          icon={<Search size={32} />}
          title={interfaceCopy('没有匹配的会话')}
          actions={
            <Button variant="outlined" onClick={() => setSearch('')}>
              {interfaceCopy('清除搜索')}
            </Button>
          }
        />
      ) : (
        <>
          {group.sessionsState === 'partial' && (
            <StatusNotice
              tone="warning"
              role="status"
              actions={
                <Button loading={refreshing} onClick={() => void query.refreshDevice(deviceId)}>
                  {interfaceCopy('重试')}
                </Button>
              }
            >
              {interfaceCopy(message!)}
            </StatusNotice>
          )}
          <ul>
            {sessions.map((session) => (
              <li key={`${session.id}:${session.grantId}`}>
                <Link
                  to={remoteSessionLink({
                    pairingId: session.pairingId ?? group.pairingId,
                    grantId: session.grantId,
                    deviceId: group.deviceId,
                    sessionId: session.id
                  })}
                  state={{ sessionReturnTo: location.pathname + location.search }}
                  onClick={(event) => {
                    if (layout?.beforeNavigate?.() === false) event.preventDefault();
                  }}
                >
                  <span>{session.title || interfaceCopy('新会话')}</span>
                  <small>{interfaceCopy(peerSessionPermission(session.actions))}</small>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
