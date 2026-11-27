import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import type { DocxBlock, OfficeCommand } from '@keeco/shared/api/types/office';
import type { OfficeSession } from './useOfficeSession';
import { wordDraftBlock, wordStructuralDraft } from './officeWordEditing';
import type { WordTextRange } from './OfficeWordText';

/** Mirrors the engine's validWordBookmarkName so the dialog rejects a bad name
 * before a round-trip: a letter/underscore, then letters/digits/underscore,
 * at most 40 characters. */
export function validWordBookmarkName(value: string): boolean {
  return /^[\p{L}_][\p{L}\p{N}_]{0,39}$/u.test(value);
}

export interface WordBookmarkSelection extends WordTextRange {
  blockId: string;
  paragraphText: string;
}

export function OfficeWordBookmarkDialog({
  session,
  selection,
  locked,
  onClose
}: {
  session: OfficeSession;
  selection: WordBookmarkSelection;
  locked: boolean;
  onClose: (range?: WordTextRange) => void;
}) {
  useInterfaceLanguage();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const trimmed = name.trim();
  const save = async () => {
    if (locked || saving) return;
    if (!validWordBookmarkName(trimmed)) {
      setError(
        interfaceCopy('书签名需以字母或下划线开头，只含字母、数字和下划线，最多 40 个字符。')
      );
      return;
    }
    const draft = wordStructuralDraft(
      session.document?.result?.inspect?.blocks ?? [],
      session.staged
    );
    const baseline = draft.blocks.find((block) => block.blockId === selection.blockId);
    if (
      !baseline ||
      baseline.editable === false ||
      baseline.truncated ||
      wordDraftBlock(baseline, draft.staged).text !== selection.paragraphText
    ) {
      setError(interfaceCopy('这段文字已发生变化，请关闭窗口并重新选择书签位置。'));
      return;
    }
    setSaving(true);
    setError('');
    const commands: OfficeCommand[] = [
      {
        type: 'setBookmark',
        blockId: selection.blockId,
        start: selection.start,
        count: selection.count,
        expectedText: [...selection.paragraphText]
          .slice(selection.start, selection.start + selection.count)
          .join(''),
        name: trimmed
      }
    ];
    const success = await session.run('transact', { commands });
    setSaving(false);
    if (success) onClose({ start: selection.start, count: selection.count });
    else setError(interfaceCopy('书签未插入，请检查文档状态后重试。'));
  };
  return (
    <Modal
      open
      title={interfaceCopy('插入书签')}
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
          {interfaceCopy('书签名称')}
          <TextInput
            ref={input}
            aria-label={interfaceCopy('书签名称')}
            placeholder={interfaceCopy('例如 Section1')}
            value={name}
            maxLength={40}
            disabled={locked || saving}
            onChange={(event) => {
              setName(event.target.value);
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
          {selection.count
            ? interfaceCopy('书签将覆盖选中的 {{count}} 个字。', { count: selection.count })
            : interfaceCopy('书签将插入到光标位置。')}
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
