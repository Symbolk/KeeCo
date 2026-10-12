import { Copy, Maximize2, Minus, Square, X } from 'lucide-react';
import type { OsStyle } from '../../shared/systemAppearance/preferences';
import './WindowControls.css';

interface WindowControlsProps {
  style: OsStyle;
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
  style,
  closeLabel,
  minimizeLabel,
  maximizeLabel = '最大化窗口',
  maximized = false,
  collapsed = false,
  onClose,
  onMinimize,
  onMaximize
}: WindowControlsProps) {
  return (
    <div className={`system-window-controls controls-${style}`} role="group" aria-label="窗口操作">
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
          {style === 'macos' ? (
            <Maximize2 size={10} />
          ) : maximized ? (
            <Copy size={13} />
          ) : (
            <Square size={13} />
          )}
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
