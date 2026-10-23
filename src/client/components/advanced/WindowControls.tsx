import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Copy, Minus, Square, X } from 'lucide-react';
import './WindowControls.css';

interface WindowControlsProps {
  closeLabel: string;
  minimizeLabel: string;
  maximizeLabel?: string;
  maximized?: boolean;
  collapsed?: boolean;
  onClose: () => void;
  onMinimize: () => void;
  onMaximize?: () => void;
}

export function WindowControls({
  closeLabel,
  minimizeLabel,
  maximizeLabel = interfaceCopy('最大化窗口'),
  maximized = false,
  collapsed = false,
  onClose,
  onMinimize,
  onMaximize
}: WindowControlsProps) {
  useInterfaceLanguage();
  return (
    <div className="system-window-controls" role="group" aria-label={interfaceCopy('窗口操作')}>
      <button
        type="button"
        className="system-window-minimize"
        aria-label={minimizeLabel}
        title={minimizeLabel}
        aria-pressed={collapsed || undefined}
        onClick={onMinimize}
      >
        <Minus size={14} />
      </button>
      {onMaximize && (
        <button
          type="button"
          className="system-window-maximize"
          aria-label={maximizeLabel}
          title={maximizeLabel}
          onClick={onMaximize}
        >
          {maximized ? <Copy size={13} /> : <Square size={13} />}
        </button>
      )}
      <button
        type="button"
        className="system-window-close"
        aria-label={closeLabel}
        title={closeLabel}
        onClick={onClose}
      >
        <X size={14} />
      </button>
    </div>
  );
}
