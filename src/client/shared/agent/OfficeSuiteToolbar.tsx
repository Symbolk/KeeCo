import { useEffect, useState, type ReactNode } from 'react';
import { CloudCheck, CloudUpload, Redo2, Undo2 } from 'lucide-react';
import type { OfficeSession } from './useOfficeSession';

export function OfficeSuiteToolbar({
  session,
  zoom,
  onZoom,
  fitWidth = false,
  onFitWidth,
  zoomable = true,
  presentation = false,
  children
}: {
  session: OfficeSession;
  zoom: number;
  onZoom: (zoom: number) => void;
  fitWidth?: boolean;
  onFitWidth?: () => void;
  zoomable?: boolean;
  presentation?: boolean;
  children?: ReactNode;
}) {
  const [autoSave, setAutoSave] = useState(true);
  const locked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  useEffect(() => {
    if (!autoSave || !session.dirty || locked || session.error) return;
    const timer = window.setTimeout(() => void session.save(), 1200);
    return () => window.clearTimeout(timer);
  }, [autoSave, session.staged, session.dirty, locked, session.error]);
  return (
    <div
      className={`office-suite-toolbar${presentation ? ' is-presentation' : ''}`}
      aria-label="办公文档快捷工具"
    >
      {children}
      <button
        type="button"
        aria-label="撤销"
        title="撤销 · Ctrl/⌘ Z"
        disabled={locked || !session.canUndo}
        onClick={() => void session.undo()}
      >
        <Undo2 size={15} />
      </button>
      <button
        type="button"
        aria-label="重做"
        title="重做 · Ctrl/⌘ Shift Z"
        disabled={locked || !session.canRedo}
        onClick={() => void session.redo()}
      >
        <Redo2 size={15} />
      </button>
      <label className="office-autosave">
        <input
          type="checkbox"
          checked={autoSave}
          onChange={(event) => setAutoSave(event.target.checked)}
        />
        自动保存
      </label>
      <span className="office-save-status" role="status">
        {session.dirty || session.busy ? (
          <CloudUpload size={14} aria-hidden />
        ) : (
          <CloudCheck size={14} aria-hidden />
        )}
        {session.uncertain
          ? '待确认保存结果'
          : session.conflict
            ? '存在冲突，草稿已保留'
            : session.awaitingRefresh
              ? '已保存，正在刷新'
              : session.busy === 'transact'
                ? '正在保存…'
                : session.dirty
                  ? autoSave
                    ? '等待保存…'
                    : '有未保存的更改'
                  : '已保存'}
      </span>
      {zoomable ? (
        <select
          aria-label="文档缩放"
          value={fitWidth ? 'fit' : zoom}
          onChange={(event) => {
            if (event.target.value === 'fit') onFitWidth?.();
            else onZoom(Number(event.target.value));
          }}
        >
          {onFitWidth ? <option value="fit">适应宽度</option> : null}
          {[60, 75, 90, 100, 110, 125, 150].map((value) => (
            <option key={value} value={value}>
              {presentation && value === 100 ? '适应页面' : `${value}%`}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}
