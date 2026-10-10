import { PersonalSpaceEntry } from './PersonalSpaceEntry';
import { useQuery } from '@tanstack/react-query';
import { authApi } from '../api/endpoints';
import { useAuth } from './useCurrentUser';

const kindLabels = { personal: '个人', organization: '企业', team: '团队', platform: '平台' };
const stateLabels = { active: '已加入', invited: '待加入', suspended: '已暂停', left: '已退出' };

/** Display only memberships owned by the authenticated account. */
export function AccountWorkContexts() {
  const { user } = useAuth();
  const contexts = useQuery({
    queryKey: ['auth', 'workContexts', user?.id],
    queryFn: authApi.workContexts,
    enabled: Boolean(user),
    retry: false
  });
  return (
    <section className="settings-detail-section" aria-label="工作身份">
      <div className="settings-detail-heading">
        <h3>工作身份</h3>
      </div>
      <p className="settings-detail-help">查看当前账号关联的个人空间及组织身份。</p>
      {user &&
      contexts.data &&
      !contexts.data.contexts.some(
        (context) => context.id === user.id && context.kind === 'personal'
      ) ? (
        <PersonalSpaceEntry />
      ) : null}
      {contexts.isLoading ? (
        <p className="settings-detail-help" role="status">
          正在读取工作身份…
        </p>
      ) : null}
      {contexts.isError ? (
        <p className="settings-detail-help" role="alert">
          工作身份读取失败，请稍后重试。
        </p>
      ) : null}
      {contexts.data?.contexts.map((context) => (
        <div className="app-settings-row" key={context.id}>
          <div className="app-settings-row-title">
            <strong>{context.name}</strong>
            <small>{kindLabels[context.kind]}</small>
          </div>
          <span className="settings-status">
            {context.id === user?.id ? '当前身份' : stateLabels[context.state]}
          </span>
        </div>
      ))}
      {contexts.data?.contexts.length === 0 ? <p>当前账号没有已关联的工作身份。</p> : null}
    </section>
  );
}
