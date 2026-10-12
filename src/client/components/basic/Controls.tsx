import { Button as AntButton, Input, type ButtonProps } from 'antd';
import { Check, Copy, Save } from 'lucide-react';
import { forwardRef, useRef, useState, type ReactNode } from 'react';
import { copyTextToClipboard } from './copyText';
import { UnifiedSearchInput } from './UnifiedSearchInput';

/** Secondary actions are text buttons; primary/color/variant remain explicit theme APIs. */
export const Button = forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps>(
  function Button({ type, color, variant, autoInsertSpace = false, ...props }, ref) {
    return (
      <AntButton
        {...props}
        ref={ref}
        autoInsertSpace={autoInsertSpace}
        type={type ?? (color || variant ? undefined : 'text')}
        color={color}
        variant={variant}
      />
    );
  }
);

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'icon'> {
  label: string;
  icon: ReactNode;
}
export function IconButton({ label, ...props }: IconButtonProps) {
  return <Button aria-label={label} title={label} {...props} />;
}

export interface CopyButtonProps extends Omit<ButtonProps, 'onClick'> {
  value: string;
  onCopied?: () => void;
  onCopyError?: () => void;
}
export function CopyButton({
  value,
  onCopied,
  onCopyError,
  children = '复制',
  ...props
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  return (
    <Button
      {...props}
      icon={copied ? <Check size={16} /> : <Copy size={16} />}
      loading={pending || props.loading}
      disabled={props.disabled || !value.trim()}
      onClick={async () => {
        if (running.current) return;
        running.current = true;
        setPending(true);
        try {
          const success = await copyTextToClipboard(value);
          setCopied(success);
          if (success) onCopied?.();
          else onCopyError?.();
        } catch {
          setCopied(false);
          onCopyError?.();
        } finally {
          running.current = false;
          setPending(false);
        }
      }}
    >
      {copied ? '已复制' : children}
    </Button>
  );
}

export interface SaveButtonProps extends ButtonProps {
  primary?: boolean;
}
export function SaveButton({ primary = true, type, children = '保存', ...props }: SaveButtonProps) {
  return (
    <Button icon={<Save size={16} />} {...props} type={type ?? (primary ? 'primary' : 'text')}>
      {children}
    </Button>
  );
}

export const TextArea = Input.TextArea;
export const SearchInput = UnifiedSearchInput;
