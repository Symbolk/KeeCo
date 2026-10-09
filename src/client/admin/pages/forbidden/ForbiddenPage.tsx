import { Button, Result } from 'antd';
import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '@tlaic/shared/auth';

export default function ForbiddenPage() {
  const { logout } = useAuth();
  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', padding: 24 }}>
      <Result
        status="403"
        icon={
          <ShieldAlert
            size={32}
            aria-hidden
            style={{ color: 'var(--tlaic-color-text-secondary)' }}
          />
        }
        title="无权访问"
        subTitle="当前账号没有此页面的访问权限。"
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
