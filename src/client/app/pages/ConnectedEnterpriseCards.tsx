import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Bot, ChevronRight, Cpu, Search } from 'lucide-react';
import { Alert, Button, Input, Modal } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import type { AccountConnectionView } from './ProfileUnifiedConnection';
import type { Catalog } from './ConnectedResources';

/** Read-only information for the person using this connection, never an admin view. */
export function ConnectedEnterpriseCards({
  connection
}: {
  connection: AccountConnectionView['connections'][number];
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const connected = connection.state === 'connected' && connection.availability === 'available';
  const request = <T,>(action: string) =>
    apiRequest<T>(`/api/v1/account/resources/${action}`, {
      method: 'POST',
      body: { connectionId: connection.id, input: {} },
      tolerate401: true
    });
  const catalog = useQuery({
    queryKey: ['account-resources', connection.id],
    queryFn: () => request<Catalog>('catalog'),
    enabled: connected,
    retry: false,
    staleTime: 60_000
  });
  if (!connected) return null;
  const enterprise = connection.enterprises?.find((item) => item.id === selected);
  return (
    <div className="connected-enterprises">
      {!connection.enterprises?.length && (
        <p className="connection-empty-membership">
          账号已连接，暂无企业成员关系。个人使用不受影响。
        </p>
      )}
      {connection.enterprises?.map((item) => {
        const models = catalog.data?.models.filter((model) => model.source.id === item.id);
        const agents = catalog.data?.agents.filter((agent) => agent.source.id === item.id);
        return (
          <div key={item.id} className="connected-enterprise">
            <button
              type="button"
              className="connected-enterprise-open"
              aria-label={`查看${item.name}授权资源`}
              onClick={() => {
                setSearch('');
                setSelected(item.id);
              }}
            >
              <span className="connection-source-icon">
                <Building2 size={22} aria-hidden />
              </span>
              <span className="connected-enterprise-copy">
                <strong>{item.name}</strong>
                <small>
                  {catalog.isError
                    ? '资源暂不可用'
                    : catalog.isPending
                      ? '正在读取资源…'
                      : `${models?.length ?? 0} 个模型 · ${agents?.length ?? 0} 个智能体`}
                </small>
              </span>
              <span
                className="connection-source-status"
                data-tone={catalog.isError ? 'offline' : 'ready'}
              >
                <i aria-hidden />
                {catalog.isError
                  ? '待核验'
                  : models?.length || agents?.length
                    ? '有可用资源'
                    : '已连接'}
              </span>
              <EnterpriseResourceMark />
              <ChevronRight size={16} aria-hidden />
            </button>
            {catalog.isError && (
              <Button type="text" onClick={() => void catalog.refetch()}>
                重新读取
              </Button>
            )}
          </div>
        );
      })}
      <Modal
        title={`${enterprise?.name || '企业'} · 授权资源`}
        open={selected !== null}
        overlaySize="wide"
        footer={null}
        onCancel={() => setSelected(null)}
      >
        <p>
          连接不等于获得所有资源权限。需要其他企业模型时，可为本设备单独申请授权。
          <Button
            type="text"
            href={`${connection.baseUrl}/enterprise/authorizations${connection.deviceId ? `?deviceId=${encodeURIComponent(connection.deviceId)}` : ''}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            申请或管理模型授权
          </Button>
        </p>
        <Input
          aria-label="搜索授权资源"
          prefix={<Search size={16} />}
          placeholder="搜索模型、智能体或提供方"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          allowClear
        />
        {catalog.isError ? (
          <Alert type="warning" title="授权资源暂时无法读取" />
        ) : catalog.isPending ? (
          <p role="status">正在读取授权资源…</p>
        ) : (
          <>
            {(['models', 'agents'] as const).map((kind) => {
              const items =
                catalog.data?.[kind].filter(
                  (item) =>
                    item.source.id === selected &&
                    [item.name, item.providerName, item.description]
                      .join(' ')
                      .toLowerCase()
                      .includes(search.trim().toLowerCase())
                ) ?? [];
              const Icon = kind === 'models' ? Cpu : Bot;
              return (
                <section className="connection-resource-group" key={kind}>
                  <h4>
                    <Icon size={17} aria-hidden />
                    {kind === 'models' ? '模型' : '智能体'} <small>{items.length}</small>
                  </h4>
                  {items.length ? (
                    <ul>
                      {items.map((item) => (
                        <li key={item.id}>
                          <div className="connection-resource-copy">
                            <strong>{item.name}</strong>
                            {(item.providerName || item.description) && (
                              <span>{item.providerName || item.description}</span>
                            )}
                          </div>
                          <EnterpriseResourceMark
                            enterprise={item.source.kind === 'organization'}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>
                      {search
                        ? '没有匹配的资源'
                        : `暂无获授权的${kind === 'models' ? '模型' : '智能体'}`}
                    </p>
                  )}
                </section>
              );
            })}
          </>
        )}
      </Modal>
    </div>
  );
}
