import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { rebaseAdminHref, tenantRoute, useAdminRouteQuery } from '../../routing';
import './cost/CostGovernance.css';

export default function QuotasPage() {
  const { tid } = useAdminRouteQuery();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <ProPageContainer surface="admin">
      <div className="keeco-cost-stack">
        <header className="keeco-cost-header">
          <h1>预算与配额</h1>
          <Button color="primary" type="text" onClick={() => window.location.reload()}>
            刷新
          </Button>
        </header>
        <div className="keeco-cost-notice">
          <div>
            <strong>预算与配额暂不可用</strong>
            <p>当前无法在此管理企业预算与配额。</p>
          </div>
        </div>
        <p>已有企业配额可在有权限的平台企业管理中查看；团队与成员额度可在团队管理中查看。</p>
        <Button
          color="primary"
          type="text"
          onClick={() => navigate(rebaseAdminHref(tenantRoute(tid), pathname))}
        >
          返回首页
        </Button>
        <Button
          color="primary"
          type="text"
          onClick={() => navigate(rebaseAdminHref(tenantRoute(tid, 'teams'), pathname))}
        >
          团队与成员
        </Button>
      </div>
    </ProPageContainer>
  );
}
