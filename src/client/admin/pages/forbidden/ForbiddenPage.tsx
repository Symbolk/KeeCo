import { Button, Result } from 'antd';
import { Link } from 'react-router-dom';
import { useAuth } from '@tlaic/shared/auth';

export default function ForbiddenPage() {
  const { logout } = useAuth();
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <Result
        status="403"
        title="403"
        subTitle="您当前的角色不能访问该页面"
        extra={
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
            <Link to="/">
              <Button type="primary">返回主入口</Button>
            </Link>
            <Button
              onClick={() => {
                logout();
                window.location.assign('/login');
              }}
            >
              重新登录
            </Button>
          </div>
        }
      />
    </div>
  );
}
