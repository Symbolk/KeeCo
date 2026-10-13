import { Alert, type ButtonProps } from 'antd';
import { Button } from './Controls';
import { useRef, useState, type ReactNode } from 'react';
import { Modal } from './Overlays';

export interface ConfirmActionButtonProps extends Omit<ButtonProps, 'onClick' | 'danger'> {
  onConfirm: () => void | Promise<unknown>;
  confirmTitle?: ReactNode;
  confirmContent?: ReactNode;
}

/** Destructive actions only execute from the modal's explicit confirmation. */
export function ConfirmActionButton({
  onConfirm,
  confirmTitle,
  confirmContent = '请确认后继续。',
  children,
  type = 'text',
  disabled,
  loading,
  ...props
}: ConfirmActionButtonProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const running = useRef(false);
  return (
    <>
      <Button
        autoInsertSpace={false}
        {...props}
        type={type}
        danger
        disabled={disabled}
        loading={loading || pending}
        onClick={(event) => {
          event.stopPropagation();
          setFailed(false);
          setOpen(true);
        }}
      >
        {children}
      </Button>
      <Modal
        open={open}
        title={confirmTitle ?? <>确认{props['aria-label'] ?? children ?? '删除'}？</>}
        okText="确认"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        cancelButtonProps={{ type: 'text', disabled: pending }}
        confirmLoading={pending}
        closable={!pending}
        keyboard={!pending}
        mask={{ closable: !pending }}
        onCancel={() => {
          if (!running.current) setOpen(false);
        }}
        onOk={async () => {
          if (running.current || disabled || loading) return;
          running.current = true;
          setPending(true);
          setFailed(false);
          try {
            await onConfirm();
            setOpen(false);
          } catch {
            setFailed(true);
          } finally {
            running.current = false;
            setPending(false);
          }
        }}
      >
        {confirmContent}
        {failed ? <Alert type="error" showIcon title="操作未完成，请重试。" /> : null}
      </Modal>
    </>
  );
}
