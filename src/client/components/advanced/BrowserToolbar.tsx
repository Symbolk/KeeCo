import './BrowserToolbar.css';
import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Globe, RotateCw } from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { TextInput } from '@keeco/components/basic/TextFields';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

/** DSH BrowserBody navigation, shared by the empty tab and its live resource. */
export function BrowserToolbar({
  address,
  onAddress,
  onNavigate,
  onBack,
  onForward,
  onReload,
  canGoBack = false,
  canGoForward = false,
  disabled = false,
  readOnly = false,
  autoFocus = false,
  onEditing,
  children
}: {
  address: string;
  onAddress: (value: string) => void;
  onNavigate: () => void;
  onBack?: () => void;
  onForward?: () => void;
  onReload?: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  onEditing?: (editing: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <form
      className="workspace-browser-toolbar"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && !readOnly && address.trim()) onNavigate();
      }}
    >
      <nav className="workspace-browser-navigation" aria-label={interfaceCopy('浏览器导航')}>
        <Button
          variant="text"
          size="small"
          aria-label={interfaceCopy('后退')}
          title={interfaceCopy('后退')}
          disabled={disabled || readOnly || !canGoBack}
          onClick={onBack}
        >
          <ArrowLeft size={18} />
        </Button>
        <Button
          variant="text"
          size="small"
          aria-label={interfaceCopy('前进')}
          title={interfaceCopy('前进')}
          disabled={disabled || readOnly || !canGoForward}
          onClick={onForward}
        >
          <ArrowRight size={18} />
        </Button>
        <Button
          variant="text"
          size="small"
          aria-label={interfaceCopy('刷新')}
          title={interfaceCopy('刷新')}
          disabled={disabled || readOnly || !onReload}
          onClick={onReload}
        >
          <RotateCw size={17} />
        </Button>
      </nav>
      <div className="workspace-browser-location">
        <Globe size={15} aria-hidden />
        <TextInput
          aria-label={interfaceCopy('浏览器地址')}
          placeholder={interfaceCopy('输入网址')}
          value={address}
          onChange={(event) => onAddress(event.target.value)}
          onFocus={() => onEditing?.(true)}
          onBlur={() => onEditing?.(false)}
          spellCheck={false}
          autoFocus={autoFocus}
          disabled={disabled}
          readOnly={readOnly}
        />
        <Button
          htmlType="submit"
          variant="text"
          size="small"
          aria-label={interfaceCopy('打开网页')}
          title={interfaceCopy('打开网页')}
          disabled={disabled || readOnly || !address.trim()}
        >
          <ArrowRight size={16} />
        </Button>
      </div>
      {children}
    </form>
  );
}
