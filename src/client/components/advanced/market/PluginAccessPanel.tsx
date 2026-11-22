import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import './PluginConnectionSection.css';
import { useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Modal } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

export function PluginAccessPanel({
  title,
  action,
  children,
  open: controlledOpen,
  onOpenChange
}: {
  title: string;
  action: string;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const open = controlledOpen ?? internalOpen;
  function change(next: boolean) {
    if (controlledOpen === undefined) setOpen(next);
    onOpenChange?.(next);
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        className="plugin-access-link"
        onClick={() => change(true)}
      >
        <strong>{title}</strong>
        <span>
          {action}
          <ChevronRight size={16} aria-hidden />
        </span>
      </button>
      {open && (
        <Modal
          open
          overlaySize="standard"
          mobileFullscreen
          title={title}
          footer={null}
          onCancel={() => {
            change(false);
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
          }}
        >
          {children}
        </Modal>
      )}
    </>
  );
}

export function PluginOperationList({
  operations
}: {
  operations: { id: string; title: string }[];
}) {
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLocaleLowerCase();
  const matches = query
    ? operations.filter(({ title, id }) => (title + ' ' + id).toLocaleLowerCase().includes(query))
    : operations;
  return (
    <>
      {operations.length >= 8 && (
        <div className="plugin-operation-search">
          <UnifiedSearchInput
            value={filter}
            onChange={setFilter}
            allowClear
            showSearchButton={false}
            aria-label={copy('搜索权限')}
            placeholder={copy('搜索权限')}
          />
          <small aria-live="polite">{copy('{{count}} 项操作', { count: matches.length })}</small>
        </div>
      )}
      {matches.length ? (
        <ul className="plugin-personal-permissions">
          {matches.map((op) => (
            <li key={op.id}>{op.title}</li>
          ))}
        </ul>
      ) : (
        <StatusNotice as="p" tone={query ? 'warning' : 'info'} role="status">
          {copy(query ? '没有匹配的权限。' : '此服务未声明可授权的操作。')}
        </StatusNotice>
      )}
    </>
  );
}
