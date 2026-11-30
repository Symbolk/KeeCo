import type { PluginServicePanel, PluginServiceView } from '@keeco/contracts';
import { useQuery } from '@tanstack/react-query';
import { Server } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api/client';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  ConnectAccountRow,
  PluginAccountRow,
  PluginConnectionSection
} from '@keeco/components/advanced/market/PluginAccountRow';
import { localText } from './pluginLibraryPresentation';

export function ManagedPluginServicePanel({
  builtin,
  panel,
  installed,
  busy,
  start
}: {
  builtin: string;
  panel: PluginServicePanel;
  installed: boolean;
  busy: boolean;
  start(): void;
}) {
  const language = useInterfaceLanguage();
  const { user } = useAuth();
  const owner = authSubjectId(user);
  const server = useQuery({
    queryKey: ['managed-plugin-service', builtin, user?.tenantId, owner, installed],
    queryFn: ({ signal }) =>
      apiGet<{ view: PluginServiceView }>(
        `/api/v1/standard-plugins/builtins/${encodeURIComponent(builtin)}/server`,
        {
          signal
        }
      ),
    enabled: !!owner,
    retry: false,
    refetchInterval: (query) => (query.state.data?.view?.pending ? 3000 : false)
  });
  const view = server.isError ? undefined : server.data?.view;
  return (
    <section aria-label={localText(panel.label, language)}>
      <PluginConnectionSection title={localText(panel.heading, language)}>
        {!installed ? (
          <ConnectAccountRow
            centered
            hint={localText(panel.installHint, language)}
            label={copy('安装并启动服务')}
            disabled={busy}
            onConnect={start}
          />
        ) : (
          <PluginAccountRow
            heading
            icon={<Server size={18} />}
            name={
              view
                ? localText(view.title, language)
                : copy(server.isPending ? '正在读取插件状态' : '插件状态读取失败')
            }
            status={localText(view?.detail, language)}
          >
            {view?.action === 'start' ? (
              <Button type="primary" disabled={busy} onClick={start}>
                {copy('重试启动')}
              </Button>
            ) : !server.isPending ? (
              <Button
                variant="outlined"
                disabled={server.isFetching}
                onClick={() => void server.refetch()}
              >
                {copy(server.isError || !view ? '重试' : '刷新状态')}
              </Button>
            ) : null}
          </PluginAccountRow>
        )}
        {!!view?.items.length && (
          <dl
            className="plugin-service-status-list"
            aria-label={localText(panel.heading, language)}
          >
            {view.items.map(({ id, label, value }) => (
              <div key={id}>
                <dt>{localText(label, language)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </PluginConnectionSection>
    </section>
  );
}
