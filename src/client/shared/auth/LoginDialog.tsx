import { Modal } from '@keeco/components/basic';
import type { ResolvedThemeMode } from '../theme';
import { useResponsiveModalWidth } from '@keeco/components/basic/responsiveOverlay';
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
  const modalWidth = useResponsiveModalWidth();
  return (
    <Modal
      open={open}
      footer={null}
      centered
      width={modalWidth}
      destroyOnHidden
      className="tm-login-dialog"
      rootClassName="tm-login-dialog"
      onCancel={onClose}
    >
      <LoginPage appearance={appearance} variant="dialog" />
    </Modal>
  );
}
