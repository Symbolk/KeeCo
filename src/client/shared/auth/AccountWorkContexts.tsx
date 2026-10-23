import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useQuery } from '@tanstack/react-query';
import { authApi } from '../api/endpoints';
import { useAuth } from './useCurrentUser';

const kindLabels = { personal: '个人', organization: '企业', team: '团队', platform: '平台' };
const stateLabels = { active: '已加入', invited: '待加入', suspended: '已暂停', left: '已退出' };

/** Display only memberships owned by the authenticated account. */
export function AccountWorkContexts() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user } = useAuth();
  const contexts = useQuery({
    queryKey: ['auth', 'workContexts', user?.id],
    queryFn: authApi.workContexts,
    enabled: Boolean(user),
    retry: false
  });
  return (
    <section className="settings-detail-section" aria-label={interfaceCopy('企业与团队')}>
      <div className="settings-detail-heading">
        <h3>{interfaceCopy('企业与团队')}</h3>
      </div>
      <p className="settings-detail-help">
        {interfaceCopy('已加入的企业与团队为你提供更多资源与权限。')}
      </p>
      {contexts.isLoading ? (
        <p className="settings-detail-help" role="status">
          {interfaceCopy('正在读取企业与团队…')}
        </p>
      ) : null}
      {contexts.isError ? (
        <p className="settings-detail-help" role="alert">
          {interfaceCopy('企业与团队读取失败，请稍后重试。')}
        </p>
      ) : null}
      {contexts.data?.contexts
        .filter((context) => context.kind === 'organization' || context.kind === 'team')
        .map((context) => (
          <div className="app-settings-row" key={context.id}>
            <div className="app-settings-row-title">
              <strong>{context.name}</strong>
              <small>{kindLabels[context.kind]}</small>
              {context.teams?.length ? (
                <small>{context.teams.map((team) => team.name).join('、')}</small>
              ) : null}
            </div>
            <span className="settings-status">{stateLabels[context.state]}</span>
          </div>
        ))}
      {contexts.data &&
      !contexts.data.contexts.some(
        (context) => context.kind === 'organization' || context.kind === 'team'
      ) ? (
        <p>{interfaceCopy('尚未加入企业或团队。')}</p>
      ) : null}
    </section>
  );
}
