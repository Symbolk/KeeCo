import { Select as AntSelect, Button as TextButton } from '@keeco/components/basic';
import { CircleAlert, CloudCheck, CloudOff, CloudUpload, Redo2, Undo2, ZoomIn } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { OfficeSession } from './useOfficeSession';

export function OfficeSuiteToolbar({
  session,
  zoom,
  onZoom,
  fitWidth = false,
  onFitWidth,
  zoomable = true,
  presentation = false,
  compact = false,
  section = 'all',
  children
}: {
  session: OfficeSession;
  zoom: number;
  onZoom: (zoom: number) => void;
  fitWidth?: boolean;
  onFitWidth?: () => void;
  zoomable?: boolean;
  presentation?: boolean;
  compact?: boolean;
  section?: 'all' | 'status' | 'history' | 'view';
  children?: ReactNode;
}) {
  const [autoSave, setAutoSave] = useState(true);
  const locked = Boolean(
    session.busy ||
    session.conflict ||
    session.uncertain ||
    session.awaitingRefresh ||
    session.sourceRebasePending
  );
  useEffect(() => {
    if (
      !['all', 'status'].includes(section) ||
      !autoSave ||
      !session.dirty ||
      session.recovered ||
      locked ||
      session.error
    )
      return;
    const timer = window.setTimeout(() => void session.save(), 1200);
    return () => window.clearTimeout(timer);
  }, [section, autoSave, session.staged, session.dirty, session.recovered, locked, session.error]);
  const saveStatus = session.uncertain
    ? '待确认保存结果'
    : session.conflict
      ? '存在冲突，草稿已保留'
      : session.awaitingRefresh
        ? '已保存，正在刷新'
        : session.error
          ? '文档操作失败，草稿已保留'
          : session.sourceRebasePending
            ? '正在同步本地修改…'
            : session.busy === 'transact'
              ? '正在保存…'
              : session.dirty
                ? autoSave && !session.recovered
                  ? '等待保存…'
                  : '有未保存的更改'
                : '已保存';
  return (
    <div
      className={`office-suite-toolbar${presentation ? ' is-presentation' : ''}`}
      aria-label="办公文档快捷工具"
      role="group"
      data-section={section}
    >
      {section === 'all' || section === 'history' ? (
        <>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            aria-label="撤销"
            size="small"
            icon={<Undo2 size={15} />}
            title="撤销 · Ctrl/⌘ Z"
            disabled={locked || !session.canUndo}
            onClick={() => void session.undo()}
            type="text"
          />
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            aria-label="重做"
            size="small"
            icon={<Redo2 size={15} />}
            title="重做 · Ctrl/⌘ Shift Z"
            disabled={locked || !session.canRedo}
            onClick={() => void session.redo()}
            type="text"
          />
        </>
      ) : null}
      {!compact && (section === 'all' || section === 'status') ? (
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          className={`office-save-indicator${session.dirty || session.busy ? ' is-pending' : ''}${session.error ? ' is-error' : ''}`}
          danger={Boolean(session.error)}
          color={
            session.error
              ? 'danger'
              : session.dirty || session.busy
                ? 'primary'
                : autoSave
                  ? 'green'
                  : 'default'
          }
          role="checkbox"
          aria-label="自动保存"
          aria-checked={autoSave}
          title={`${saveStatus} · 自动保存${autoSave ? '已开启' : '已关闭'}，点击${autoSave ? '关闭' : '开启'}`}
          onClick={() => setAutoSave((value) => !value)}
          type="text"
        >
          {session.error ? (
            <CircleAlert size={15} aria-hidden />
          ) : !autoSave ? (
            <CloudOff size={15} aria-hidden />
          ) : session.dirty || session.busy ? (
            <CloudUpload size={15} aria-hidden />
          ) : (
            <CloudCheck size={15} aria-hidden />
          )}
        </TextButton>
      ) : null}
      {section === 'all' || section === 'status' ? (
        <span className="office-save-status" role="status" aria-live="polite">
          {saveStatus}
        </span>
      ) : null}
      {!compact ? children : null}
      {zoomable && !compact && (section === 'all' || section === 'view') ? (
        <label
          className="office-zoom-control"
          title={`文档缩放 · ${fitWidth ? '适应宽度' : `${zoom}%`}`}
        >
          <ZoomIn size={15} aria-hidden />
          <AntSelect
            aria-label="文档缩放"
            size="small"
            variant="borderless"
            value={String(fitWidth ? 'fit' : zoom)}
            onChange={(selectedValue) => {
              if (selectedValue === 'fit') onFitWidth?.();
              else onZoom(Number(selectedValue));
            }}
            options={[
              ...[onFitWidth ? { value: 'fit', label: <>适应宽度</> } : null].filter(
                (option) => option !== null
              ),
              ...[60, 75, 90, 100, 110, 125, 150].map((value) => ({
                value: String(value),
                label: <>{presentation && value === 100 ? '适应页面' : `${value}%`}</>
              }))
            ]}
          />
        </label>
      ) : null}
    </div>
  );
}
