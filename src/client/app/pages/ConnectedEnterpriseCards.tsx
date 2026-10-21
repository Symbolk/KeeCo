import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  Bot,
  Cpu,
  ExternalLink,
  LineChart,
  ReceiptText,
  RefreshCw,
  Search
} from 'lucide-react';
import { Alert, Button, Input } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import { CapabilityEmpty, CapabilityStatus } from '@keeco/shared/capabilities/CapabilityDirectory';
import type { AccountConnectionView } from '../../shared/hooks/useAccountConnection';
import type { Catalog } from './ConnectedResources';
import './ConnectedEnterpriseCards.css';

/** Enterprise resources are a read-only projection of this service's grants. */
export function ConnectedEnterpriseCards({
  connection
}: {
  connection: AccountConnectionView['connections'][number];
}) {
  const [selected, setSelected] = useState<string>();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'models' | 'agents'>('models');
  const connected = connection.state === 'connected' && connection.availability === 'available';
  const catalog = useQuery({
    queryKey: ['account-resources', connection.id],
    queryFn: () =>
      apiRequest<Catalog>('/api/v1/account/resources/catalog', {
        method: 'POST',
        body: { connectionId: connection.id, input: {} },
        tolerate401: true
      }),
    enabled: connected,
    retry: false,
    staleTime: 60_000
  });
  const enterprises = connection.enterprises ?? [];
  const enterprise = enterprises.find((item) => item.id === selected) ?? enterprises[0];
  // Failed refreshes must not present a cached grant as currently available.
  const resources = connected && !catalog.isError ? catalog.data : undefined;
  const scoped = {
    models: resources?.models.filter((item) => item.source.id === enterprise?.id) ?? [],
    agents: resources?.agents.filter((item) => item.source.id === enterprise?.id) ?? []
  };
  const items = scoped[kind].filter((item) =>
    [item.name, item.providerName, item.description]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase())
  );
  const serviceUrl = connection.baseUrl.replace(/\/+$/, '');
  return (
    <div className="connected-enterprise-directory cap-page">
      <div className="enterprise-service-address">
        <span>企业服务</span>
        <span>{connection.baseUrl}</span>
        <CapabilityStatus tone={connected ? 'success' : 'warning'}>
          {connected ? '已连接' : connection.state === 'revoked' ? '已撤销' : '暂不可用'}
        </CapabilityStatus>
      </div>
      {!enterprise ? (
        <CapabilityEmpty title="暂无连接的企业">
          {connected
            ? '账号已连接，暂无企业成员关系。个人使用不受影响。'
            : '连接恢复后可重新核验企业资源。'}
        </CapabilityEmpty>
      ) : (
        <div className="cap-directory">
          <aside className="cap-directory-nav">
            <div className="cap-nav-caption">
              <span className="cap-eyebrow">连接的企业</span>
            </div>
            <nav aria-label="连接的企业">
              {enterprises.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  aria-current={enterprise.id === item.id ? 'true' : undefined}
                  onClick={() => {
                    setSelected(item.id);
                    setSearch('');
                    setKind('models');
                  }}
                >
                  <Building2 size={17} aria-hidden />
                  <span>{item.name}</span>
                </button>
              ))}
            </nav>
          </aside>
          <section className="cap-directory-main" aria-label={`${enterprise.name}授权资源`}>
            <header className="enterprise-resource-heading">
              <div>
                <h3>
                  {enterprise.name}
                  <EnterpriseResourceMark />
                </h3>
                <p>
                  {!connected
                    ? '连接暂不可用'
                    : catalog.isError
                      ? '资源暂不可用'
                      : !resources
                        ? '正在读取资源…'
                        : `${scoped.models.length} 个模型 · ${scoped.agents.length} 个智能体`}
                </p>
              </div>
              <div className="enterprise-service-actions">
                {connected && (
                  <>
                    <a
                      className="profile-link"
                      href={`${serviceUrl}/profile/token`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`在企业服务查看${enterprise.name}的 Token 用量`}
                    >
                      <LineChart size={15} aria-hidden />
                      Token 用量
                      <ExternalLink size={12} aria-hidden />
                    </a>
                    <a
                      className="profile-link"
                      href={`${serviceUrl}/profile/billing`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`在企业服务查看${enterprise.name}的费用账单`}
                    >
                      <ReceiptText size={15} aria-hidden />
                      费用账单
                      <ExternalLink size={12} aria-hidden />
                    </a>
                  </>
                )}
                <Button
                  type="text"
                  aria-label={`刷新${enterprise.name}资源`}
                  icon={<RefreshCw size={15} />}
                  loading={catalog.isFetching}
                  disabled={!connected}
                  onClick={() => void catalog.refetch()}
                />
              </div>
            </header>
            <p className="enterprise-resource-hint">
              资源按企业授权提供。Token 用量与费用账单在此企业服务中查看。
            </p>
            <div className="enterprise-resource-toolbar">
              <div className="cap-tabs tm-option-switch" role="group" aria-label="资源类型">
                {(['models', 'agents'] as const).map((value) => {
                  const Icon = value === 'models' ? Cpu : Bot;
                  return (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={kind === value}
                      onClick={() => setKind(value)}
                    >
                      <Icon size={16} aria-hidden />
                      {value === 'models' ? '模型' : '智能体'}
                      <small>{resources ? scoped[value].length : '—'}</small>
                    </button>
                  );
                })}
              </div>
              <Input
                aria-label={`搜索${enterprise.name}授权资源`}
                prefix={<Search size={16} aria-hidden />}
                placeholder="搜索资源名称或提供方"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                allowClear
              />
            </div>
            {!connected ? (
              <Alert type="warning" title="连接恢复后才能核验和使用企业资源" />
            ) : catalog.isError ? (
              <Alert
                type="warning"
                title="授权资源暂时无法读取"
                action={
                  <Button type="text" onClick={() => void catalog.refetch()}>
                    重新读取
                  </Button>
                }
              />
            ) : !resources ? (
              <p role="status">正在读取授权资源…</p>
            ) : items.length ? (
              <ul className="enterprise-resource-list">
                {items.map((item) => {
                  const Icon = kind === 'models' ? Cpu : Bot;
                  return (
                    <li key={item.id} className="cap-row">
                      <span className="cap-group-icon">
                        <Icon size={19} aria-hidden />
                      </span>
                      <div className="connection-resource-copy">
                        <strong>{item.name}</strong>
                        {item.providerName && <span>{item.providerName}</span>}
                        {item.description && <p>{item.description}</p>}
                      </div>
                      <CapabilityStatus tone="success">已授权</CapabilityStatus>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <CapabilityEmpty
                title={
                  search ? '没有匹配的资源' : `暂无获授权的${kind === 'models' ? '模型' : '智能体'}`
                }
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
