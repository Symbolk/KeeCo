import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { X } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useRemoteSessionGroups } from '../session/useRemoteSessionGroups';
import { remoteSessionLink } from '../session/SessionAccess';
import { useSharedSessionLayout } from '../session/SessionLayout';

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
      {query.isLoading ? (
        <p role="status">{interfaceCopy('正在读取会话…')}</p>
      ) : query.isError ? (
        <div role="alert">
          <p>{interfaceCopy('设备会话读取失败')}</p>
          <Button type="text" onClick={() => void query.refetch()}>
            {interfaceCopy('重试')}
          </Button>
        </div>
      ) : !group ? (
        <p role="status">{interfaceCopy('设备连接已失效，请重新连接。')}</p>
      ) : group.state !== 'available' ? (
        <div role="status">
          <p>{interfaceCopy('暂时无法连接此设备')}</p>
          <Button type="text" onClick={() => void query.refetch()}>
            {interfaceCopy('重新连接')}
          </Button>
        </div>
      ) : !group.sessions.length ? (
        <p role="status">{interfaceCopy('暂无获准会话，请在电脑上授权要访问的会话。')}</p>
      ) : !sessions.length ? (
        <p role="status">{interfaceCopy('没有匹配的会话')}</p>
      ) : (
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
                {!session.actions.includes('input.submit') && (
                  <small>{interfaceCopy('只读')}</small>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
