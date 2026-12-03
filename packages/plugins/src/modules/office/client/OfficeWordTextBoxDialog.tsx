import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import type { OfficeSession } from './useOfficeSession';

/** The text box body is stored verbatim, so it shares the 1024-character command cap. */
export const WORD_TEXT_BOX_MAX = 1024;

export function OfficeWordTextBoxDialog({
  session,
  afterBlockId,
  locked,
  onClose
}: {
  session: OfficeSession;
  /** The box is inserted right after this paragraph; omit to append to the body. */
  afterBlockId?: string;
  locked: boolean;
  onClose: () => void;
}) {
  useInterfaceLanguage();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const trimmed = text.trim();
  const save = async () => {
    if (locked || saving) return;
    if (!trimmed) {
      setError(interfaceCopy('请输入文本框内容。'));
      return;
    }
    setSaving(true);
    setError('');
    const success = await session.run('transact', {
      commands: [
        {
          type: 'insertTextBox',
          ...(afterBlockId ? { afterBlockId } : {}),
          widthPt: 144,
          heightPt: 108,
          text: trimmed
        }
      ] as never
    });
    setSaving(false);
    if (success) onClose();
    else setError(interfaceCopy('文本框未插入，请检查文档状态后重试。'));
  };
  return (
    <Modal
      open
      title={interfaceCopy('插入文本框')}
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
          {interfaceCopy('文本框内容')}
          <TextInput
            ref={input}
            aria-label={interfaceCopy('文本框内容')}
            placeholder={interfaceCopy('例如 重点提示')}
            value={text}
            maxLength={WORD_TEXT_BOX_MAX}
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
          {interfaceCopy('文本框将作为独立对象插入到所选段落之后，内容只读显示。')}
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
