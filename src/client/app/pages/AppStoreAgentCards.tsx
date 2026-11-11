import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import type { ExternalAgentAvailability } from '@keeco/contracts';
import { useExternalAgents } from '@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents';
import { useSelfModels } from '@keeco/shared/hooks';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { externalAgentIcons } from '@keeco/shared/assets/logos/coding-agents';
import { ExternalAgentAccessDialog } from '../permissions/ExternalAgentAccessDialog';
import { externalAgentOptions } from '../permissions/externalAgentPresentation';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { AppStoreProductCard } from './AppStoreProductCard';
import { storeHref } from './appStoreNavigation';
import { agentApplicationCanLaunch } from './AppStoreAgentApplications';

const copy = (value: string) => interfaceCopy(value);
const states: Record<ExternalAgentAvailability['state'], string> = {
  'not-installed': '尚未安装',
  disabled: '已停用',
  unsupported: '暂不支持在会话中使用',
  'connection-required': '需要连接',
  'configuration-required': '需要配置',
  'login-required': '需要登录',
  'authorization-required': '需要授权',
  available: '可使用'
};
export type StoreAgentCatalog = ReturnType<typeof useExternalAgents>;

/** Provider aliases remain runtime references, never App or installation IDs. */
export function AppStoreAgentCards({
  agents,
  catalog,
  params
}: {
  agents: ExternalAgentAvailability[];
  catalog: StoreAgentCatalog;
  params: URLSearchParams;
}) {
  const navigate = useNavigate();
  const [authorization, setAuthorization] = useState<ExternalAgentAvailability['provider']>();
  const agent = catalog.data?.agents.find((entry) => entry.provider === authorization);
  const models = useSelfModels({
    enabled: !!agent && ['deepseek-harness', 'openclaw', 'hermes-agent'].includes(agent.provider)
  });
  return (
    <>
      {agents.map((entry) => {
        const href = storeHref(params, {
          section: 'agent-apps',
          agentProvider: entry.provider,
          item: null,
          installation: null,
          tab: null
        });
        const description = externalAgentOptions([entry], () => {})[0]?.description;
        const ready = agentApplicationCanLaunch(entry) && !catalog.loading && !catalog.error;
        return (
          <AppStoreProductCard
            key={entry.provider}
            name={entry.name}
            summary={description}
            href={href}
            icon={<img src={externalAgentIcons[entry.provider]} alt="" width={48} height={48} />}
            tags={
              <span className="app-store-composition-tags">
                <span>{copy('智能体')}</span>
              </span>
            }
            status={copy(catalog.loading ? '正在检查' : states[entry.state])}
            actions={
              ready ? (
                <Button
                  variant="outlined"
                  onClick={() =>
                    navigate('/session', {
                      state: agentMentionNavigationState({
                        id: `external:${entry.provider}`,
                        name: entry.name,
                        subtitle: description,
                        avatarUrl: externalAgentIcons[entry.provider]
                      })
                    })
                  }
                >
                  {copy('使用')}
                </Button>
              ) : entry.state === 'authorization-required' ||
                entry.state === 'configuration-required' ? (
                <Button
                  variant="outlined"
                  disabled={catalog.loading || !!catalog.error}
                  onClick={() => setAuthorization(entry.provider)}
                >
                  {copy(entry.state === 'authorization-required' ? '授权' : '配置')}
                </Button>
              ) : (
                <Link className="app-store-card-action-link" to={href}>
                  {copy(entry.installed ? '查看设置' : '查看详情')}
                </Link>
              )
            }
          />
        );
      })}
      {authorization && agent && (
        <ExternalAgentAccessDialog
          provider={authorization}
          agent={agent}
          loading={catalog.loading}
          error={catalog.error}
          models={models.data ?? []}
          onRefresh={catalog.refresh}
          onClose={() => setAuthorization(undefined)}
        />
      )}
    </>
  );
}
