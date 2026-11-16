import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Disclosure, ContentState } from '@keeco/components/basic';
import {
  PluginResourceContext,
  usePluginResourceClient
} from '@keeco/shared/api/pluginResourceContext';
import { feishuCalendarClient } from '@keeco/shared/api/pluginResources';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { AppStoreFeishuPermissions } from '@keeco/plugins/builtin/connections/client/AppStoreFeishuPermissions';
import type {
  PluginResourceDetail,
  PluginResourceInstallationDetail
} from '@keeco/shared/api/pluginResources';
import { AppStoreInstallActions } from './AppStoreInstallActions';
import { AppStoreInstallationSettings } from './AppStoreInstallationSettings';
import { installationStatus } from './appStoreNavigation';

/** Data-source records retain their original credentials, grants and encrypted containers. */
export function FeishuCalendarSources({
  itemId,
  pluginInstallationId
}: {
  itemId: string;
  pluginInstallationId: string;
}) {
  const api = useMemo(() => feishuCalendarClient(pluginInstallationId), [pluginInstallationId]);
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const queryScope = [
    'feishu-calendar-sources',
    authSubjectId(user) ?? '',
    user?.tenantId ?? '',
    pluginInstallationId,
    itemId
  ];
  const sources = useQuery<{
    detail: PluginResourceDetail;
    records: PluginResourceInstallationDetail[];
  }>({
    queryKey: [...queryScope, 'list'],
    enabled: open,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.records.some((item) =>
        ['pending', 'preparing'].includes(item.operation.phase)
      )
        ? 500
        : false,
    queryFn: async ({ signal }) => {
      const [detail, rows] = await Promise.all([
        api.detail(itemId, signal),
        api.installations(signal)
      ]);
      const existing = rows.filter(
        (row) => row.itemId === itemId && row.realizationState !== 'uninstalled'
      );
      return {
        detail,
        records: await Promise.all(existing.map((row) => api.installation(row.id, signal)))
      };
    }
  });
  return (
    <PluginResourceContext.Provider value={api}>
      <section>
        <Button type="text" aria-expanded={open} onClick={() => setOpen(!open)}>
          {copy('日历来源与授权')}
        </Button>
        {open &&
          (sources.isError ? (
            <ContentState
              title={copy('无法读取日历来源')}
              actions={<Button onClick={() => void sources.refetch()}>{copy('重试')}</Button>}
            />
          ) : !sources.data ? (
            <ContentState busy title={copy('正在读取日历来源')} />
          ) : (
            <>
              {sources.data.records.map((record) => (
                <SourceRow key={record.installation.id} record={record} queryScope={queryScope}>
                  <AppStoreInstallActions
                    detail={sources.data.detail}
                    installations={[record.installation]}
                    queryScope={queryScope}
                    onInstalled={() => void sources.refetch()}
                  />
                </SourceRow>
              ))}
              <AppStoreInstallActions
                detail={sources.data.detail}
                installations={[]}
                queryScope={queryScope}
                onInstalled={() => void sources.refetch()}
              />
            </>
          ))}
      </section>
    </PluginResourceContext.Provider>
  );
}

function SourceRow({
  record,
  queryScope,
  children
}: {
  record: PluginResourceInstallationDetail;
  queryScope: string[];
  children: React.ReactNode;
}) {
  const settings = useRef<HTMLDivElement>(null);
  const api = usePluginResourceClient();
  const queryClient = useQueryClient();
  const { installation, operation } = record;
  const control = useMutation({
    mutationFn: async (action: 'enable' | 'disable' | 'retry') => {
      if (action === 'retry') return api.retry(operation.id);
      return api.control(installation.id, {
        action,
        expectedRevision: installation.controlRevision,
        idempotencyKey: `calendar:${installation.id}:${installation.controlRevision}:${action}`
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryScope })
  });
  const toggle = installation.desiredState === 'enabled' ? 'disable' : 'enable';
  return (
    <Disclosure>
      <Disclosure.Summary>
        {copy('日历来源')} · {record.installation.id.slice(-8)}
      </Disclosure.Summary>
      <p>{copy(installationStatus(installation))}</p>
      {['ready', 'disabled', 'failed'].includes(installation.realizationState) && (
        <Button disabled={control.isPending} onClick={() => control.mutate(toggle)}>
          {copy(toggle === 'disable' ? '停用' : '启用')}
        </Button>
      )}
      {operation.phase === 'failed' && (
        <Button disabled={control.isPending} onClick={() => control.mutate('retry')}>
          {copy('重试')}
        </Button>
      )}
      {control.error && <p role="alert">{control.error.message}</p>}
      <div ref={settings} tabIndex={-1}>
        <AppStoreInstallationSettings installation={record} queryScope={queryScope} />
      </div>
      <AppStoreFeishuPermissions
        installation={record.installation}
        queryScope={queryScope}
        onConfigure={() => settings.current?.focus()}
      />
      {children}
    </Disclosure>
  );
}
