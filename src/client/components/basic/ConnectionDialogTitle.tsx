import type { ReactNode } from 'react';
import { ShieldCheck, Unplug } from 'lucide-react';
import { ConfirmActionButton } from './ConfirmActionButton';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import './ConnectionDialogTitle.css';

export function ConnectionDialogTitle({
  children,
  disconnect = false
}: {
  children: ReactNode;
  disconnect?: boolean;
}) {
  const Icon = disconnect ? Unplug : ShieldCheck;
  return (
    <span className="connection-dialog-title" data-disconnect={disconnect || undefined}>
      <span className="connection-dialog-symbol">
        <Icon size={20} aria-hidden />
      </span>
      {children}
    </span>
  );
}

export function DisconnectAccountButton({
  name,
  onConfirm,
  disabled,
  detail
}: {
  name: string;
  onConfirm(): Promise<unknown>;
  disabled?: boolean;
  detail?: string;
}) {
  return (
    <ConfirmActionButton
      disabled={disabled}
      icon={<Unplug size={15} aria-hidden />}
      confirmTitle={
        <ConnectionDialogTitle disconnect>
          {copy('断开「{{name}}」的连接？', { name })}
        </ConnectionDialogTitle>
      }
      confirmContent={
        <p className="connection-dialog-impact">
          {detail ?? copy('断开后，KeeCo 将停止通过这个账号访问服务。你可以随时重新连接。')}
        </p>
      }
      confirmLabel={copy('断开连接')}
      onConfirm={onConfirm}
    >
      {copy('断开连接')}
    </ConfirmActionButton>
  );
}
