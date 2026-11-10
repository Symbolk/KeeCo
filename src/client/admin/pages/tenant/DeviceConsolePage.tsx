import { useContext, useEffect, useRef, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, InlineTabs } from '@keeco/components/basic';
import { PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { AuthContext } from '../../../shared/auth/AuthContext';
import { hasPermission } from '../../../shared/auth/rbac';
import { rebaseAdminHref, tenantRoute, useAdminRouteQuery } from '../../routing';
import './DeviceConsolePage.css';

const pages = [
  { key: 'ops', label: '浏览器与桌面', route: 'interaction-ops', protected: true },
  { key: 'computer', label: '电脑操作权限', route: 'computer-use-guide', protected: true },
  { key: 'endpoints', label: '企业浏览器端点', route: 'interaction-endpoints' },
  { key: 'devices', label: '企业共享设备', route: 'interaction-devices' },
  { key: 'pairing', label: '节点配对', route: 'node-pairing' }
] as const;

export function DeviceConsolePage({
  title,
  active,
  onRefresh,
  loading,
  actions,
  children
}: {
  title: string;
  active: (typeof pages)[number]['key'];
  onRefresh: () => void;
  loading: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const auth = useContext(AuthContext);
  const { tid } = useAdminRouteQuery();
  const location = useLocation();
  const navigate = useNavigate();
  const nav = useRef<HTMLDivElement>(null);
  const canInspect = hasPermission(auth?.user?.roles ?? [], 'sandbox.read');
  useEffect(() => {
    if (location.state?.focusDeviceTab) {
      nav.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    }
  }, [location.key, location.state]);

  return (
    <div className="device-console-page">
      <PageHeader
        title={title}
        actions={
          <>
            <Button type="link" loading={loading} onClick={onRefresh}>
              刷新
            </Button>
            {actions}
          </>
        }
      />
      <div ref={nav} className="device-console-tabs">
        <InlineTabs
          aria-label="设备与交互"
          activeKey={active}
          items={pages
            .filter((page) => !('protected' in page) || canInspect || page.key === active)
            .map(({ key, label }) => ({ key, label }))}
          onChange={(key) => {
            const target = pages.find((page) => page.key === key);
            if (target)
              navigate(rebaseAdminHref(tenantRoute(tid, target.route), location.pathname), {
                state: { focusDeviceTab: true }
              });
          }}
        />
      </div>
      <div className="device-console-content">{children}</div>
    </div>
  );
}
export default DeviceConsolePage;
