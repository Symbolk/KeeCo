import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Popconfirm as AntPopconfirm, type PopconfirmProps } from 'antd';
import { Alert } from './Alert';
import { useRef, useState } from 'react';
import { Modal } from './Overlays';

/** Compatibility API for existing trigger composition, with a real shared confirmation dialog. */
export function Popconfirm({
  children,
  open,
  defaultOpen,
  onOpenChange,
  onConfirm,
  onCancel,
  title,
  description,
  okText,
  okType,
  cancelText,
  okButtonProps,
  cancelButtonProps,
  disabled,
  ...triggerProps
}: PopconfirmProps) {
  useInterfaceLanguage();
  const [localOpen, setLocalOpen] = useState(Boolean(defaultOpen));
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const running = useRef(false);
  const change = (next: boolean) => {
    if (running.current || disabled) return;
    setFailed(false);
    setLocalOpen(next);
    onOpenChange?.(next);
  };
  const heading = typeof title === 'function' ? title() : title;
  const content = typeof description === 'function' ? description() : description;
  const danger =
    okButtonProps?.danger ??
    (okType === 'danger' ||
      (typeof heading === 'string' && /删除|移除|卸载|退出|撤销|清空|停用|重置/.test(heading)));
  return (
    <>
      <AntPopconfirm
        {...triggerProps}
        title={title}
        disabled={disabled}
        open={false}
        onOpenChange={(next) => {
          if (next) change(true);
        }}
      >
        {children}
      </AntPopconfirm>
      <Modal
        open={open ?? localOpen}
        title={heading}
        okText={okText ?? interfaceCopy('确认')}
        cancelText={cancelText ?? interfaceCopy('取消')}
        confirmLoading={pending}
        closable={!pending}
        keyboard={!pending}
        mask={{ closable: !pending }}
        okButtonProps={{ ...okButtonProps, danger, disabled: disabled || okButtonProps?.disabled }}
        cancelButtonProps={{
          ...cancelButtonProps,
          disabled: pending || cancelButtonProps?.disabled
        }}
        onCancel={(event) => {
          if (!running.current) {
            onCancel?.('button' in event ? event : undefined);
            change(false);
          }
        }}
        onOk={async (event) => {
          if (running.current || disabled) return;
          running.current = true;
          setPending(true);
          setFailed(false);
          try {
            await onConfirm?.(event);
            running.current = false;
            change(false);
          } catch {
            setFailed(true);
          } finally {
            running.current = false;
            setPending(false);
          }
        }}
      >
        {content}
        {failed && <Alert type="error" title={interfaceCopy('操作未完成，请重试。')} />}
      </Modal>
    </>
  );
}
