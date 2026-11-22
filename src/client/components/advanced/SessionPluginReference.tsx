import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Button, Modal, PickerPopover } from '@keeco/components/basic';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ArrowUpRight, Check, X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import './SessionPluginReference.css';

export interface SessionPluginReferenceInfo {
  name: string;
  mark?: ReactNode;
  summary?: string;
  version?: string;
  publisher?: string;
  capabilities: readonly { id: string; name: string; selected?: boolean }[];
}

/** Read-only presentation shared by catalogue-backed drafts and sealed message snapshots. */
export function SessionPluginReference({
  info,
  history = false,
  label = info.name,
  onRemove
}: {
  info: SessionPluginReferenceInfo;
  history?: boolean;
  label?: string;
  onRemove?: () => void;
}) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const detailAction = useRef<HTMLButtonElement>(null);
  const keyboard = useRef(false);
  const meta = [info.publisher, info.version && copy('版本 {{v0}}', { v0: info.version })]
    .filter(Boolean)
    .join(' · ');
  const heading = history ? copy('本轮所选能力') : copy('能力列表');
  const identity = (
    <div className="session-plugin-reference__identity">
      <span className="session-plugin-reference__mark">
        {info.mark ?? <CapabilityCatalogMark category="plugins" size={20} />}
      </span>
      <div>
        <strong>{info.name}</strong>
        {meta && <small>{meta}</small>}
      </div>
    </div>
  );
  return (
    <>
      <PickerPopover
        open={open && !details}
        onOpenChange={setOpen}
        placement={history ? 'bottomRight' : 'topLeft'}
        trigger={['hover', 'click']}
        mouseEnterDelay={0.15}
        mouseLeaveDelay={0.2}
        destroyOnHidden
        afterOpenChange={(visible) => {
          if (visible && keyboard.current) detailAction.current?.focus();
          keyboard.current = false;
        }}
        content={
          <div
            role="dialog"
            aria-label={info.name}
            className="session-plugin-reference__preview"
            onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
                setOpen(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setOpen(false);
                trigger.current?.focus();
              }
            }}
          >
            {identity}
            {info.summary && <p>{info.summary}</p>}
            <div className="session-plugin-reference__actions">
              <Button
                ref={detailAction}
                type="text"
                onClick={() => {
                  setOpen(false);
                  setDetails(true);
                }}
              >
                {copy('查看详情')} <ArrowUpRight size={14} aria-hidden />
              </Button>
              {onRemove && (
                <Button type="text" icon={<X size={14} aria-hidden />} onClick={onRemove}>
                  {copy('移除引用')}
                </Button>
              )}
            </div>
          </div>
        }
      >
        <button
          type="button"
          ref={trigger}
          className="session-plugin-reference"
          data-history={history || undefined}
          aria-label={copy('插件：{{v0}}', { v0: info.name })}
          aria-haspopup="dialog"
          aria-expanded={open && !details}
          onKeyDown={(event) => {
            if (['Enter', ' ', 'ArrowDown'].includes(event.key)) {
              event.preventDefault();
              if (open) detailAction.current?.focus();
              else {
                keyboard.current = true;
                setOpen(true);
              }
            } else if (event.key === 'Escape') setOpen(false);
          }}
        >
          <span className="session-plugin-reference__mini" aria-hidden>
            {info.mark ?? <CapabilityCatalogMark category="plugins" size={16} />}
          </span>
          <span>{label}</span>
        </button>
      </PickerPopover>
      {details && (
        <Modal
          open
          title={copy('插件详情')}
          overlaySize="standard"
          footer={null}
          onCancel={() => {
            setDetails(false);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
        >
          <div className="session-plugin-reference__detail">
            {identity}
            {info.summary && <p>{info.summary}</p>}
            <h3>{heading}</h3>
            {info.capabilities.length ? (
              <ul aria-label={heading}>
                {info.capabilities.map((ability) => (
                  <li key={ability.id}>
                    <span>{ability.name}</span>
                    {ability.selected && (
                      <small>
                        <Check size={14} aria-hidden />
                        {copy('已选')}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <StatusNotice as="p" tone={history ? 'info' : 'neutral'}>
                {copy(history ? '发送时未记录具体能力。' : '暂无可展示的能力。')}
              </StatusNotice>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
