import { useId, useRef, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppInstallation, AppVersion } from '@keeco/contracts';
import { Alert, Button, ConfirmActionButton, ContentState, Form } from '@keeco/components/basic';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { applicationError, hostNames, installationLabel } from './presentation';
import { ApplicationConfiguration, configurationFields } from './ApplicationConfiguration';

export function ApplicationInstall({
  appId,
  version,
  scope,
  onInstalled,
  renderHeader
}: {
  appId: string;
  version: AppVersion;
  scope: readonly string[];
  onInstalled(row: AppInstallation): void;
  renderHeader?: (actions: ReactNode) => ReactNode;
}) {
  const formId = useId();
  const fields = configurationFields(version.definition.requirements.configurationSchema);
  const showConfiguration = !renderHeader || !fields.supported || fields.entries.length > 0;
  const client = useQueryClient();
  // A transport retry must reuse the intent; this is not an entity ID.
  const intent = useRef<{ configuration: string; requestKey: string } | null>(null);
  const submitting = useRef(false);
  const install = useMutation({
    mutationFn: (configuration: Record<string, unknown>) => {
      const serialized = JSON.stringify(configuration);
      if (!intent.current || intent.current.configuration !== serialized)
        intent.current = {
          configuration: serialized,
          requestKey: `install-${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
        };
      return applicationsApi.install({
        requestKey: intent.current.requestKey,
        appId,
        versionId: version.id,
        configuration: configuration as AppInstallation['configuration']
      });
    },
    onSuccess: async (row) => {
      onInstalled(row);
      await client.invalidateQueries({ queryKey: scope });
    }
  });
  const installButton = (
    <Button
      type="primary"
      htmlType="submit"
      form={formId}
      loading={install.isPending}
      disabled={!fields.supported}
    >
      {copy('安装')}
    </Button>
  );
  return (
    <>
      {renderHeader?.(installButton)}
      <section className={showConfiguration || install.isError ? 'application-section' : undefined}>
        {showConfiguration && (
          <>
            <h2>{copy('安装应用')}</h2>
            <p>{copy('安装到当前宿主。连接和访问权限将在使用前单独检查。')}</p>
          </>
        )}
        <Form
          id={formId}
          className="application-form"
          layout="vertical"
          onFinish={async (values) => {
            if (submitting.current) return;
            submitting.current = true;
            try {
              await install.mutateAsync(values);
            } catch {
              /* Visible mutation state preserves input. */
            } finally {
              submitting.current = false;
            }
          }}
        >
          <ApplicationConfiguration schema={version.definition.requirements.configurationSchema} />
          {!renderHeader && installButton}
        </Form>
        {install.isError && <ContentState tone="error" title={applicationError(install.error)} />}
      </section>
    </>
  );
}
export function ApplicationInstallation({
  installation,
  scope,
  onConnect,
  onUse,
  showCapabilities = true,
  showStatus = true,
  canActivate = true,
  renderHeader
}: {
  installation: AppInstallation;
  scope: readonly string[];
  showCapabilities?: boolean;
  showStatus?: boolean;
  canActivate?: boolean;
  renderHeader?: (actions: ReactNode) => ReactNode;
  onConnect?: (() => void) | undefined;
  onUse?: (() => void) | undefined;
}) {
  const client = useQueryClient();
  const current = installation;
  const active = current.desiredState === 'enabled' && current.observedState === 'ready';
  const capabilities = useQuery({
    queryKey: [
      ...scope,
      'capabilities',
      current.id,
      current.controlRevision,
      current.effective?.revisionId
    ],
    queryFn: ({ signal }) => applicationsApi.capabilities(current.id, signal),
    enabled: active && showCapabilities
  });
  const update = useMutation({
    mutationFn: (action: 'enable' | 'disable' | 'uninstall' | 'retry') =>
      action === 'retry'
        ? applicationsApi.retry(current.id, current.controlRevision)
        : applicationsApi.control(current.id, {
            action,
            expectedRevision: current.controlRevision
          }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: scope });
    }
  });
  const stopped = current.desiredState === 'disabled';
  const removed = ['uninstalling', 'uninstalled'].includes(current.desiredState);
  const actions = (
    <>
      {!showStatus && (current.observedState === 'pending' || removed) && (
        <span className="application-action-status" role="status">
          {installationLabel(current)}
        </span>
      )}
      {active && onUse && (
        <Button type="primary" onClick={onUse}>
          {copy('在会话中使用')}
        </Button>
      )}
      {!removed && onConnect && (
        <Button type="primary" disabled={update.isPending} onClick={onConnect}>
          {copy('连接设置')}
        </Button>
      )}
      {!removed && (
        <Button
          loading={update.isPending}
          disabled={stopped && !canActivate}
          onClick={() => update.mutate(stopped ? 'enable' : 'disable')}
        >
          {copy(stopped ? '启用' : '停用')}
        </Button>
      )}
      {canActivate &&
        current.desiredState === 'enabled' &&
        ['failed', 'pending'].includes(current.observedState) && (
          <Button disabled={update.isPending} onClick={() => update.mutate('retry')}>
            {copy('重试准备')}
          </Button>
        )}
      {!removed && (
        <ConfirmActionButton
          disabled={update.isPending}
          confirmTitle={copy('卸载此应用？')}
          confirmContent={copy('移除此安装及其能力绑定。共享连接和原有业务内容不会在这里删除。')}
          describeError={applicationError}
          onConfirm={() => update.mutateAsync('uninstall')}
        >
          {copy('卸载')}
        </ConfirmActionButton>
      )}
    </>
  );
  return (
    <>
      {renderHeader?.(actions)}
      {(showStatus ||
        current.failure ||
        !renderHeader ||
        update.isError ||
        (active && showCapabilities)) && (
        <section className="application-section" aria-label={copy('安装管理')}>
          {showStatus && (
            <>
              <div className="application-section-heading">
                <h2>{copy('安装状态')}</h2>
                <span role="status">{installationLabel(current)}</span>
              </div>
              <p>{copy(hostNames[current.target.host])}</p>
            </>
          )}
          {current.failure && (
            <Alert
              type={
                ['connection-required', 'authorization-required'].includes(current.failure.code)
                  ? 'info'
                  : 'error'
              }
              title={current.failure.message}
              showIcon
            />
          )}
          {!renderHeader && <div className="application-actions">{actions}</div>}
          {update.isError && (
            <ContentState
              tone="error"
              title={applicationError(update.error)}
              actions={
                <Button onClick={() => void client.invalidateQueries({ queryKey: scope })}>
                  {copy('刷新状态')}
                </Button>
              }
            />
          )}
          {active && showCapabilities && (
            <>
              <h2>{copy('可用能力')}</h2>
              {capabilities.isPending ? (
                <ContentState title={copy('检查应用能力')} busy />
              ) : capabilities.isError ? (
                <ContentState
                  title={copy('能力暂不可用')}
                  description={applicationError(capabilities.error)}
                  tone="error"
                  actions={
                    <Button onClick={() => void capabilities.refetch()}>{copy('重试')}</Button>
                  }
                />
              ) : !capabilities.data.length ? (
                <ContentState title={copy('此安装尚未提供可用能力')} />
              ) : (
                <ul className="application-records">
                  {capabilities.data.map((capability) => (
                    <li key={capability.id}>
                      <strong>{capability.title}</strong>
                      <p>{capability.description}</p>
                      {capability.availability.state !== 'available' && (
                        <p className="application-secondary">{capability.availability.reason}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
