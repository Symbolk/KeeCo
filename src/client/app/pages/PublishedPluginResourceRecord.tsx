import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button, ContentState } from '@keeco/components/basic';
import type { AppStoreInstallation } from '@keeco/contracts';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { pluginResourcesApi, type PluginResourceDetail } from '@keeco/shared/api/pluginResources';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { PluginDetailLayout } from '@keeco/components/advanced/market/PluginDetailLayout';
import { Settings2 } from 'lucide-react';
import { catalogCopy, type CatalogCategory } from '../workspace/capabilitySections';
import { PluginCatalogStatus } from './PluginCatalogStatus';
import { AppStoreInstallActions } from './AppStoreInstallActions';
import { AppStoreInstallationSettings } from './AppStoreInstallationSettings';
import { installationStatus } from './appStoreNavigation';

export function PublishedPluginResourceRecord({
  detail,
  icon,
  category,
  management,
  status,
  onManage,
  onDetail,
  installations,
  scope,
  onBack
}: {
  detail: PluginResourceDetail;
  icon: ReactNode;
  category: CatalogCategory;
  management: boolean;
  status: string;
  onManage(): void;
  onDetail(): void;
  installations: AppStoreInstallation[];
  scope: string[];
  onBack(): void;
}) {
  const labels = catalogCopy[category];
  const controls = installations.map((installation) => (
    <PublishedInstallation
      key={installation.id}
      installation={installation}
      detail={detail}
      scope={scope}
      management={management}
    />
  ));
  const install = <AppStoreInstallActions detail={detail} installations={[]} queryScope={scope} />;
  return (
    <div className={management ? 'plugin-settings-record' : 'plugin-record'}>
      <PluginDetailLayout
        resourceKind={detail.item.kind === 'agent' ? 'agent' : 'skill'}
        name={detail.item.name}
        titleTags={<PluginCatalogStatus state={status} />}
        publisher={detail.item.publisherName}
        description={detail.item.summary}
        icon={icon}
        backLabel={copy(management ? labels.settings : labels.back)}
        backInlineLabel={copy(management ? labels.settings : labels.name)}
        onBack={onBack}
        actions={
          management ? (
            <Button type="text" onClick={onDetail}>
              {copy('查看详情')}
            </Button>
          ) : installations.length ? (
            <Button icon={<Settings2 size={16} />} onClick={onManage}>
              {copy('管理')}
            </Button>
          ) : (
            install
          )
        }
        sections={
          installations.length
            ? [{ key: 'installations', children: controls }]
            : management
              ? [{ key: 'install', children: install }]
              : []
        }
        factsHeading={copy('关于')}
        facts={[
          { label: copy('类别'), value: copy(detail.item.kind === 'agent' ? '智能体' : '技能') },
          { label: copy('版本'), value: detail.version.label }
        ]}
      />
    </div>
  );
}

function PublishedInstallation({
  management,
  installation,
  detail,
  scope
}: {
  management: boolean;
  installation: AppStoreInstallation;
  detail: PluginResourceDetail;
  scope: string[];
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const capacity = detail.item.kind === 'agent' ? { allowAgent: true } : { maxSkills: 8 };
  const state = useQuery({
    queryKey: [...scope, 'published-installation', installation.id, capacity],
    queryFn: ({ signal }) => pluginResourcesApi.installation(installation.id, signal, capacity),
    retry: false,
    refetchInterval: (query) =>
      ['pending', 'preparing'].includes(query.state.data?.operation.phase ?? '') ? 700 : false
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const pending = useRef(false);
  const receipt = useRef<{ operation: string; key: string } | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const result = state.data;
  const current = result?.installation ?? installation;
  const enabled = current.desiredState === 'enabled';
  const stable = ['ready', 'disabled', 'failed'].includes(current.realizationState);
  async function perform(action: 'enable' | 'disable' | 'retry' | 'use') {
    if (pending.current || !result || state.isError) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (action === 'use') {
        const selection = await pluginResourcesApi.sessionSelection(current.id, capacity);
        if (!live.current) return;
        if (
          detail.item.kind === 'agent' &&
          selection.agentId &&
          selection.agentInstallationId === current.id
        ) {
          navigate('/session', {
            state: agentMentionNavigationState({
              id: selection.agentId,
              name: detail.item.name,
              installationId: current.id,
              ...(selection.agentInstallationRevisionId
                ? { installationRevisionId: selection.agentInstallationRevisionId }
                : {})
            })
          });
        } else if (
          detail.item.kind === 'skill' &&
          selection.skills.length &&
          selection.skills.every((pin) => pin.storeInstallationId === current.id)
        ) {
          navigate('/session', {
            state: {
              launchSkills: selection.skills.map((pin) => ({ ...pin, name: detail.item.name }))
            }
          });
        } else throw Error(copy('安装绑定已变化，请刷新后重试。'));
        return;
      }
      if (action === 'retry') await pluginResourcesApi.retry(current.operationId);
      else {
        const operation = [current.id, current.controlRevision, action].join('/');
        if (receipt.current?.operation !== operation)
          receipt.current = {
            operation,
            key: createClientIdempotencyKey('plugin-resource-control')
          };
        await pluginResourcesApi.control(current.id, {
          action,
          expectedRevision: current.controlRevision,
          idempotencyKey: receipt.current.key
        });
        receipt.current = null;
      }
    } catch (cause) {
      if (live.current)
        setError(cause instanceof Error ? cause.message : copy('操作失败，请重试。'));
    } finally {
      if (action !== 'use')
        await Promise.all([
          client.invalidateQueries({ queryKey: scope }),
          client.invalidateQueries({ queryKey: ['session-skills'] }),
          client.invalidateQueries({ queryKey: ['session-installed-agents'] })
        ]);
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }
  return (
    <section className="plugin-setting-section">
      <h2>{copy('安装状态')}</h2>
      <p>
        {copy(installationStatus(current))} {result?.effective?.version?.label}
      </p>
      {state.isError && (
        <ContentState
          tone="error"
          title={copy('暂时无法读取安装状态。')}
          actions={<Button onClick={() => void state.refetch()}>{copy('重试')}</Button>}
        />
      )}
      {result && !state.isError && (
        <>
          {result.actions?.useInSessionAvailable && (
            <Button type="primary" disabled={busy} onClick={() => void perform('use')}>
              {copy('在会话中使用')}
            </Button>
          )}
          {management && stable && (
            <Button disabled={busy} onClick={() => void perform(enabled ? 'disable' : 'enable')}>
              {copy(enabled ? '停用' : '启用')}
            </Button>
          )}
          {management && result.operation.phase === 'failed' && (
            <Button disabled={busy} onClick={() => void perform('retry')}>
              {copy('重试')}
            </Button>
          )}
        </>
      )}
      {management && (
        <AppStoreInstallActions
          detail={detail}
          installations={[current]}
          queryScope={scope}
          unavailable={state.isError || busy}
        />
      )}
      {management &&
        result?.effective?.plan.graph.some((node) => node.manifest.configuration?.length) && (
          <AppStoreInstallationSettings
            installation={result}
            queryScope={scope}
            unavailable={busy || state.isError}
          />
        )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
