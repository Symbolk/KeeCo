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
    <section className="tlaic-appearance-row-panel" aria-label="工作身份">
      <div className="app-settings-row">
        <div className="app-settings-row-title">
          <strong>工作身份</strong>
          <small>当前账号已关联的个人、企业、团队与平台身份</small>
        </div>
      </div>
      {user && contexts.data && !contexts.data.contexts.some((context) => context.id === user.id && context.kind === 'personal') ? <PersonalSpaceEntry /> : null}
      {contexts.isLoading ? <p role="status">正在读取工作身份…</p> : null}
      {contexts.isError ? <p role="alert">工作身份读取失败，请稍后重试。</p> : null}
      {contexts.data?.contexts.map((context) => (
        <div className="app-settings-row" key={context.id}>
          <div className="app-settings-row-title">
            <strong>{context.name}</strong>
            <small>
              {kindLabels[context.kind]} · {context.tenantId}
            </small>
          </div>
          <span className="app-settings-row-value">
            {context.id === user?.id ? '当前身份' : stateLabels[context.state]}
          </span>
        </div>
      ))}
      {contexts.data?.contexts.length === 0 ? <p>当前账号没有已关联的工作身份。</p> : null}
    </section>
  );
}
