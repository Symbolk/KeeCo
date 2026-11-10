import { InlineTabs } from '@keeco/components/basic';
import { PageHeader } from '@keeco/components/advanced';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';

export function useIntegrationNavigation() {
  const [params, setParams] = useSearchParams();
  function navigate(values: Record<string, string | null>, replace = false) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace });
  }
  return { params, navigate };
}

export function IntegrationView({
  title,
  actions,
  tab,
  children
}: {
  title: string;
  actions?: ReactNode;
  tab?: 'access' | 'identity';
  children: ReactNode;
}) {
  const { navigate } = useIntegrationNavigation();
  return (
    <section className="enterprise-integration-page">
      <PageHeader title={title} actions={actions} />
      {tab ? (
        <InlineTabs
          activeKey={tab}
          onChange={(key) => navigate({ section: key === 'identity' ? key : null })}
          items={[
            { key: 'access', label: '成员与权限', children: tab === 'access' && children },
            { key: 'identity', label: '登录与企业绑定', children: tab === 'identity' && children }
          ]}
        />
      ) : (
        children
      )}
    </section>
  );
}
