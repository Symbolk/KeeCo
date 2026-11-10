import { Link, useLocation } from 'react-router-dom';
import { ProPageContainer } from '@keeco/components/advanced';
import { Button } from '@keeco/components/basic';
import './ConsolePolicy.css';

const related = [
  ['interaction-ops', '浏览器与桌面'],
  ['computer-use-guide', 'Computer Use 授权'],
  ['interaction-endpoints', '企业端点'],
  ['interaction-devices', '共享设备'],
  ['node-pairing', '节点配对']
];
export function UnavailableGovernancePage({
  name,
  status,
  sandbox
}: {
  name: string;
  status: string;
  sandbox: boolean;
}) {
  const { search, pathname } = useLocation();
  const base = pathname.startsWith('/tenant/') ? '/tenant' : '/console';
  const scopeQuery = new URLSearchParams(),
    tid = new URLSearchParams(search).get('tid');
  if (tid) scopeQuery.set('tid', tid);
  const query = scopeQuery.toString();
  return (
    <ProPageContainer surface="admin">
      <header className="keeco-policy-header">
        <h2>{name}</h2>
        <Button type="text" onClick={() => window.location.reload()}>
          刷新
        </Button>
      </header>
      <section className="keeco-policy-section">
        <div className="keeco-policy-unavailable" role="status">
          <h3>暂不可用</h3>
          <div>{status}</div>
        </div>
        <Link to={{ pathname: base, search: query }}>返回首页</Link>
      </section>
      {sandbox && (
        <section className="keeco-policy-section">
          <h3>相关管理</h3>
          <div className="keeco-policy-actions">
            {related.map(([path, label]) => (
              <Link key={path} to={{ pathname: base + '/' + path, search: query }}>
                {label}
              </Link>
            ))}
          </div>
        </section>
      )}
    </ProPageContainer>
  );
}
