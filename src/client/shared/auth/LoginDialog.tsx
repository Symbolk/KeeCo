import { Modal } from '@keeco/components/basic';
import type { ResolvedThemeMode } from '../theme';
import { LoginPage } from './LoginPage';

export function LoginDialog({
  appearance = 'dark',
  open,
  onClose
}: {
  appearance?: ResolvedThemeMode;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title="登录"
      headerHidden
      footer={null}
      centered
      overlaySize="compact"
      destroyOnHidden
      className="tm-login-dialog"
      rootClassName="tm-login-dialog"
      onCancel={onClose}
    >
      <LoginPage appearance={appearance} variant="dialog" />
    </Modal>
  );
}
