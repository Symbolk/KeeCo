import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { IconButton } from '../basic';
import { Check, RefreshCw } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import type {
  RuntimeModeCatalog,
  RuntimeModeItem,
  RuntimeModeView
} from '../../shared/api/runtimeModes';
import './RuntimeModeMenu.css';

export interface RuntimeModeControl {
  catalog?: RuntimeModeCatalog;
  selected?: RuntimeModeView;
  active?: RuntimeModeView;
  loading?: boolean;
  error?: string;
  onSelect: (mode: RuntimeModeItem) => void;
  onReset?: () => void;
  onReload: () => void;
}

export function RuntimeModeMenu({
  control,
  query = '',
  onClose,
  autoFocus = false
}: {
  control: RuntimeModeControl;
  query?: string;
  onClose: () => void;
  autoFocus?: boolean;
}) {
  useInterfaceLanguage();
  const root = useRef<HTMLDivElement>(null);
  const refreshedOnOpen = useRef(false);
  useEffect(() => {
    if (!refreshedOnOpen.current) {
      refreshedOnOpen.current = true;
      if (!control.loading) control.onReload();
    }
  }, [control.loading, control.onReload]);
  const items = (control.catalog?.items ?? []).filter((item) =>
    interfaceCopy('{{v0}} {{v1}} {{v2}} {{v3}} 执行机制 模式', {
      v0: item.name,
      v1: item.summary,
      v2: item.mechanism.name,
      v3: item.mechanism.idea
    })
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase())
  );
  const defaultMode = control.catalog?.items.find(
    (item) => item.id === control.catalog?.defaultId && item.available
  );
  useEffect(() => {
    if (autoFocus) {
      const selected = root.current?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"][aria-checked="true"]'
      );
      (
        selected ?? root.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')
      )?.focus();
    }
  }, [autoFocus]);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])
    ];
    if (!buttons.length) return;
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
  return (
    <div className="runtime-mode-menu" ref={root} onKeyDown={onKeyDown}>
      <div className="runtime-mode-heading">
        <b>{interfaceCopy('执行机制')}</b>
        <IconButton
          label={interfaceCopy('刷新执行机制')}
          icon={<RefreshCw size={14} />}
          onClick={control.onReload}
          loading={control.loading}
        />
      </div>
      <p className="runtime-mode-hint">
        {control.selected
          ? interfaceCopy('已选 {{v0}} · ', { v0: control.selected.name })
          : defaultMode
            ? interfaceCopy('默认 {{v0}} · ', { v0: defaultMode.name })
            : ''}
        {interfaceCopy('下次发送生效')}
        {control.active ? interfaceCopy(' · 当前运行：{{v0}}', { v0: control.active.name }) : ''}
      </p>
      {control.loading && !control.catalog ? (
        <ContentState busy title={interfaceCopy('正在加载执行机制…')} />
      ) : null}
      {control.error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {control.error}
        </StatusNotice>
      ) : null}
      <div role="menu" aria-label={interfaceCopy('执行机制')} className="runtime-mode-options">
        {items.map((item) => {
          const selected = item.id === (control.selected?.id ?? defaultMode?.id);
          return (
            <button
              key={item.id}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              aria-disabled={!item.available}
              className="runtime-mode-option"
              title={item.summary}
              onClick={() => {
                if (item.available) {
                  control.onSelect(item);
                  onClose();
                }
              }}
            >
              <span className="runtime-mode-option-top">
                <span className="runtime-mode-option-label">
                  <b>{item.name}</b>
                  {item.mechanism.name !== item.name ? <small>{item.mechanism.name}</small> : null}
                </span>
                {selected ? <Check size={15} aria-hidden /> : null}
              </span>
              <span className="runtime-mode-idea">{item.mechanism.idea}</span>
              {!item.available ? (
                <span className="runtime-mode-unavailable">{item.reason}</span>
              ) : null}
            </button>
          );
        })}
        {!items.length && control.catalog ? <p>{interfaceCopy('没有匹配的执行机制')}</p> : null}
      </div>
    </div>
  );
}
