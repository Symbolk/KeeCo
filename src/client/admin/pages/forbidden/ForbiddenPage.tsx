import { useAuth } from '@keeco/shared/auth';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Button, Result } from '@keeco/components/basic';
import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';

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
            <ConfirmActionButton
              confirmTitle="退出当前账号并重新登录？"
              onConfirm={() => {
                logout();
                window.location.assign('/login');
              }}
            >
              重新登录
            </ConfirmActionButton>
          </div>
        }
      />
    </div>
  );
}
