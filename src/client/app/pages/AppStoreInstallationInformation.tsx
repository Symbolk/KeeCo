import { useQueries, type Query } from '@tanstack/react-query';
import type { AppStoreInstallation } from '@keeco/contracts';
import { Button, ContentState } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import {
  appStoreApi,
  type AppStoreDetail,
  type AppStoreInstallationDetail
} from '@keeco/shared/api/appStore';
import { installationStatus } from './appStoreNavigation';
import { AppStoreInstallationSettings } from './AppStoreInstallationSettings';
import { AppStoreUsage } from './AppStoreUsage';

const copy = (value: string) => interfaceCopy(value);

/** Installation facts remain readable independently of current catalog publication. */
export function AppStoreInstallationInformation({
  installations,
  queryScope,
  version,
  unavailable = false
}: {
  installations: AppStoreInstallation[];
  queryScope: string[];
  version?: AppStoreDetail['version'];
  unavailable?: boolean;
}) {
  const instances = useQueries({
    queries: installations.map((installation) => ({
      queryKey: [...queryScope, 'installation', installation.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        appStoreApi.installation(installation.id, signal),
      retry: false,
      refetchInterval: (query: Query<AppStoreInstallationDetail, Error>) =>
        ['pending', 'preparing'].includes(query.state.data?.operation.phase ?? '') ? 500 : false
    }))
  });
  return (
    <>
      {installations.map((installation, index) => {
        const state = instances[index]!;
        const effective = state.data?.effective?.plan.graph.find(
          (node) => node.itemId === installation.itemId
        );
        const effectiveLabel = state.isPending
          ? '读取中'
          : state.error || !state.data
            ? '未知'
            : state.data.effective === null
              ? '尚未生效'
              : effective
                ? state.data.effective?.version?.id === effective.versionId
                  ? state.data.effective.version.label
                  : effective.versionId === version?.id
                    ? version.label
                    : '其他已生效版本'
                : '未知';
        return (
          <div key={installation.id} className="app-store-installation">
            <h2>
              {copy(
                installation.owner.kind === 'enterprise'
                  ? '企业提供'
                  : installation.owner.kind === 'local-owner'
                    ? '本机安装'
                    : '个人安装'
              )}
            </h2>
            <dl className="app-store-facts">
              <div>
                <dt>{copy('状态')}</dt>
                <dd>{copy(installationStatus(installation))}</dd>
              </div>
              <div>
                <dt>{copy('版本策略')}</dt>
                <dd>
                  {copy(installation.versionPolicy === 'fixed' ? '固定版本' : '跟随最新生效版本')}
                </dd>
              </div>
              <div>
                <dt>{copy('生效版本')}</dt>
                <dd>{copy(effectiveLabel)}</dd>
              </div>
            </dl>
            {state.error && (
              <ContentState
                title={copy('安装详情读取失败')}
                description={state.error.message}
                tone="error"
                actions={<Button onClick={() => void state.refetch()}>{copy('重试')}</Button>}
              />
            )}
            {installations.length === 1 && state.data && (
              <AppStoreInstallationSettings
                installation={state.data}
                queryScope={queryScope}
                unavailable={unavailable || !!state.error}
              />
            )}
            <AppStoreUsage
              installationId={installation.id}
              queryScope={queryScope}
              version={version}
              unavailable={unavailable}
            />
          </div>
        );
      })}
    </>
  );
}
