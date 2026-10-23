import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
        <span>{interfaceCopy('企业服务')}</span>
        <span>{connection.baseUrl}</span>
        <CapabilityStatus tone={connected ? 'success' : 'warning'}>
          {connected
            ? interfaceCopy('已连接')
            : connection.state === 'revoked'
              ? interfaceCopy('已撤销')
              : interfaceCopy('暂不可用')}
        </CapabilityStatus>
      </div>
      {!enterprise ? (
        <CapabilityEmpty title={interfaceCopy('暂无连接的企业')}>
          {connected
            ? interfaceCopy('账号已连接，暂无企业成员关系。个人使用不受影响。')
            : interfaceCopy('连接恢复后可重新核验企业资源。')}
        </CapabilityEmpty>
      ) : (
        <div className="cap-directory">
          <aside className="cap-directory-nav">
            <div className="cap-nav-caption">
              <span className="cap-eyebrow">{interfaceCopy('连接的企业')}</span>
            </div>
            <nav aria-label={interfaceCopy('连接的企业')}>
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
          <section
            className="cap-directory-main"
            aria-label={interfaceCopy('{{v0}}授权资源', { v0: enterprise.name })}
          >
            <header className="enterprise-resource-heading">
              <div>
                <h3>
                  {enterprise.name}
                  <EnterpriseResourceMark />
                </h3>
                <p>
                  {!connected
                    ? interfaceCopy('连接暂不可用')
                    : catalog.isError
                      ? interfaceCopy('资源暂不可用')
                      : !resources
                        ? interfaceCopy('正在读取资源…')
                        : interfaceCopy('{{v0}} 个模型 · {{v1}} 个智能体', {
                            v0: scoped.models.length,
                            v1: scoped.agents.length
                          })}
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
                      aria-label={interfaceCopy('在企业服务查看{{v0}}的 Token 用量', {
                        v0: enterprise.name
                      })}
                    >
                      <LineChart size={15} aria-hidden />
                      {interfaceCopy('Token 用量')}
                      <ExternalLink size={12} aria-hidden />
                    </a>
                    <a
                      className="profile-link"
                      href={`${serviceUrl}/profile/billing`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={interfaceCopy('在企业服务查看{{v0}}的费用账单', {
                        v0: enterprise.name
                      })}
                    >
                      <ReceiptText size={15} aria-hidden />
                      {interfaceCopy('费用账单')}
                      <ExternalLink size={12} aria-hidden />
                    </a>
                  </>
                )}
                <Button
                  type="text"
                  aria-label={interfaceCopy('刷新{{v0}}资源', { v0: enterprise.name })}
                  icon={<RefreshCw size={15} />}
                  loading={catalog.isFetching}
                  disabled={!connected}
                  onClick={() => void catalog.refetch()}
                />
              </div>
            </header>
            <p className="enterprise-resource-hint">
              {interfaceCopy('资源按企业授权提供。Token 用量与费用账单在此企业服务中查看。')}
            </p>
            <div className="enterprise-resource-toolbar">
              <div
                className="cap-tabs tm-option-switch"
                role="group"
                aria-label={interfaceCopy('资源类型')}
              >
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
                      {value === 'models' ? interfaceCopy('模型') : interfaceCopy('智能体')}
                      <small>{resources ? scoped[value].length : '—'}</small>
                    </button>
                  );
                })}
              </div>
              <Input
                aria-label={interfaceCopy('搜索{{v0}}授权资源', { v0: enterprise.name })}
                prefix={<Search size={16} aria-hidden />}
                placeholder={interfaceCopy('搜索资源名称或提供方')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                allowClear
              />
            </div>
            {!connected ? (
              <Alert type="warning" title={interfaceCopy('连接恢复后才能核验和使用企业资源')} />
            ) : catalog.isError ? (
              <Alert
                type="warning"
                title={interfaceCopy('授权资源暂时无法读取')}
                action={
                  <Button type="text" onClick={() => void catalog.refetch()}>
                    {interfaceCopy('重新读取')}
                  </Button>
                }
              />
            ) : !resources ? (
              <p role="status">{interfaceCopy('正在读取授权资源…')}</p>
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
                      <CapabilityStatus tone="success">{interfaceCopy('已授权')}</CapabilityStatus>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <CapabilityEmpty
                title={
                  search
                    ? interfaceCopy('没有匹配的资源')
                    : interfaceCopy('暂无获授权的{{v0}}', {
                        v0: kind === 'models' ? interfaceCopy('模型') : interfaceCopy('智能体')
                      })
                }
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
