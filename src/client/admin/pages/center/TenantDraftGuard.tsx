import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import { useEffect } from 'react';
import { useBlocker } from 'react-router-dom';
import { Modal } from '@keeco/components/basic';

/** Mounted only while a tenant form has unsaved changes. */
export function TenantDraftGuard({
  closing,
  saving,
  onStay,
  onDiscard
}: {
  closing: boolean;
  saving: boolean;
  onStay: () => void;
  onDiscard: () => void;
}) {
  const drafts = useManagementDraft(true, saving, true);
  const blocker = useBlocker(() => !drafts?.approved());
  useEffect(() => {
    const confirmUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', confirmUnload);
    return () => window.removeEventListener('beforeunload', confirmUnload);
  }, []);
  return (
    <Modal
      open={closing || blocker.state === 'blocked'}
      title={saving ? '正在保存更改' : '放弃未保存的更改？'}
      okText="放弃更改"
      cancelText={saving ? '继续等待' : '继续编辑'}
      okButtonProps={{ danger: true, disabled: saving }}
      onOk={() => {
        onDiscard();
        if (blocker.state === 'blocked') blocker.proceed();
      }}
      onCancel={() => {
        onStay();
        if (blocker.state === 'blocked') blocker.reset();
      }}
    />
  );
}
