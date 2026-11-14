import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button, ContentState } from '@keeco/components/basic';
import type { AppStoreInstallation } from '@keeco/contracts';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { pluginResourcesApi, type PluginResourceDetail } from '@keeco/shared/api/pluginResources';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { AppStoreInstallActions } from './AppStoreInstallActions';
import { AppStoreInstallationSettings } from './AppStoreInstallationSettings';
import { installationStatus } from './appStoreNavigation';

export function PublishedPluginResourceRecord({
  detail,
  installations,
  scope,
  onBack
}: {
  detail: PluginResourceDetail;
  installations: AppStoreInstallation[];
  scope: string[];
  onBack(): void;
}) {
  return (
    <div className="plugin-settings-record">
      <Button type="text" onClick={onBack}>
        {copy('返回目录')}
      </Button>
      <header className="plugin-detail-header">
        <div className="plugin-detail-identity">
          <h1>{detail.item.name}</h1>
          <p>{detail.item.summary}</p>
          <p>
            {detail.item.publisherName} · {detail.version.label}
          </p>
        </div>
      </header>
      {!installations.length && (
        <AppStoreInstallActions detail={detail} installations={[]} queryScope={scope} />
      )}
      {installations.map((installation) => (
        <PublishedInstallation
          key={installation.id}
          installation={installation}
          detail={detail}
          scope={scope}
        />
      ))}
    </div>
  );
}

function PublishedInstallation({
  installation,
  detail,
  scope
}: {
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
          {stable && (
            <Button disabled={busy} onClick={() => void perform(enabled ? 'disable' : 'enable')}>
              {copy(enabled ? '停用' : '启用')}
            </Button>
          )}
          {result.operation.phase === 'failed' && (
            <Button disabled={busy} onClick={() => void perform('retry')}>
              {copy('重试')}
            </Button>
          )}
        </>
      )}
      <AppStoreInstallActions
        detail={detail}
        installations={[current]}
        queryScope={scope}
        unavailable={state.isError || busy}
      />
      {result?.effective?.plan.graph.some((node) => node.manifest.configuration?.length) && (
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
