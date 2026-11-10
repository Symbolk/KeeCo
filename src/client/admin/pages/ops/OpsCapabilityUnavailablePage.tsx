/**
 * 运维域暂不可用页（设计 58:1956/2346/2736/3126）：
 * 当前能力未接通时保留菜单入口与返回上下文；无历史时返回平台首页。
 */
import { rebaseAdminHref } from '../../routing';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, ContentState } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { restoredManagementCapabilities } from '../../../shared/menu/restoredCapabilities';

export default function OpsCapabilityUnavailablePage({ path }: { path: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const hasPreviousPage = window.history.state?.idx > 0;
  const home = rebaseAdminHref('/center', location.pathname);
  const capability = restoredManagementCapabilities.find(
    (item) => item.scope === 'platform' && item.path === path
  );
  if (!capability) throw new Error(`Unknown operations capability: ${path}`);
  return (
    <ProPageContainer surface="admin">
      <ContentState
        layout="fill"
        title="暂不可用"
        description={capability.status}
        actions={
          <>
            {hasPreviousPage ? (
              <Button type="text" onClick={() => navigate(-1)}>
                返回上一页
              </Button>
            ) : (
              <Link to={home}>返回首页</Link>
            )}
            <Link to={rebaseAdminHref('/center/instances', location.pathname)}>
              查看实例与运行时
            </Link>
          </>
        }
      />
    </ProPageContainer>
  );
}
