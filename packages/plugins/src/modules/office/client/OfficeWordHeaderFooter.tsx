import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import type { OfficeSession } from './useOfficeSession';

/** Free text is appended as its own centered paragraph, so the engine caps it
 *  at the same 1024 characters the command schema accepts. */
export const WORD_HEADER_FOOTER_MAX = 1024;

export function OfficeWordHeaderFooterDialog({
  session,
  target,
  locked,
  onClose
}: {
  session: OfficeSession;
  target: 'header' | 'footer';
  locked: boolean;
  onClose: () => void;
}) {
  useInterfaceLanguage();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const trimmed = text.trim();
  const label = target === 'header' ? interfaceCopy('插入页眉') : interfaceCopy('插入页脚');
  const save = async () => {
    if (locked || saving) return;
    if (!trimmed) {
      setError(
        interfaceCopy('请输入要写入{{v0}}的文字。', {
          v0: target === 'header' ? interfaceCopy('页眉') : interfaceCopy('页脚')
        })
      );
      return;
    }
    setSaving(true);
    setError('');
    const success = await session.run('transact', {
      commands: [{ type: 'insertHeaderFooter', target, text: trimmed }]
    });
    setSaving(false);
    if (success) onClose();
    else setError(interfaceCopy('{{v0}}未写入，请检查文档状态后重试。', { v0: label }));
  };
  return (
    <Modal
      open
      title={label}
      overlaySize="compact"
      afterOpenChange={(open) => {
        if (open) input.current?.focus();
      }}
      onCancel={() => onClose()}
      onOk={() => void save()}
      okText={interfaceCopy('插入')}
      cancelText={interfaceCopy('取消')}
      confirmLoading={saving}
      okButtonProps={{ disabled: locked }}
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: !saving }}
    >
      <div className="office-word-bookmark-fields">
        <label>
          {interfaceCopy('文字内容')}
          <TextInput
            ref={input}
            aria-label={interfaceCopy('文字内容')}
            placeholder={interfaceCopy('例如 公司名称')}
            value={text}
            maxLength={WORD_HEADER_FOOTER_MAX}
            disabled={locked || saving}
            onChange={(event) => {
              setText(event.target.value);
              setError('');
            }}
            onPressEnter={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              void save();
            }}
          />
        </label>
        <p className="sess-muted">
          {interfaceCopy('文字将作为独立一行居中追加到默认{{v0}}，原有内容保留。', {
            v0: target === 'header' ? interfaceCopy('页眉') : interfaceCopy('页脚')
          })}
        </p>
        {error ? (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        ) : null}
        <div className="office-word-bookmark-actions">
          <Button type="text" disabled={locked || saving} onClick={() => onClose()}>
            {interfaceCopy('取消')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
