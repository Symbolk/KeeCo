import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import type { DocxBlock, OfficeCommand } from '@keeco/shared/api/types/office';
import type { OfficeSession } from './useOfficeSession';
import { wordDraftBlock, wordStructuralDraft } from './officeWordEditing';
import type { WordTextRange } from './OfficeWordText';

export function validOfficeWordLink(value: string): boolean {
  // eslint-disable-next-line no-control-regex -- Match the native link destination validation.
  if (!value || value.length > 2048 || /[\s\u0000-\u001f\u007f]/u.test(value)) return false;
  if (/^#[\p{L}_][\p{L}\p{N}_.-]{0,255}$/u.test(value)) return true;
  try {
    const url = new URL(value);
    return (
      ['https:', 'http:', 'mailto:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      (url.protocol === 'mailto:' ? Boolean(url.pathname) : Boolean(url.hostname))
    );
  } catch {
    return false;
  }
}

export interface WordLinkSelection extends WordTextRange {
  blockId: string;
  paragraphText: string;
  text: string;
  url: string;
}

export function wordLinkSelection(block: DocxBlock, range: WordTextRange): WordLinkSelection {
  let start = range.start,
    count = range.count,
    offset = 0;
  const spans = (block.runs ?? []).map((run) => {
    const from = offset;
    offset += [...run.text].length;
    return { start: from, end: offset, url: run.link ?? '' };
  });
  if (!count) {
    const index = spans.findIndex((span) => span.start <= start && span.end > start && span.url);
    if (index >= 0) {
      let first = index,
        last = index;
      while (first > 0 && spans[first - 1]!.url === spans[index]!.url) first--;
      while (last < spans.length - 1 && spans[last + 1]!.url === spans[index]!.url) last++;
      start = spans[first]!.start;
      count = spans[last]!.end - start;
    }
  }
  const selected = spans.filter((span) => span.start < start + count && span.end > start);
  const url =
    selected.length && selected.every((span) => span.url === selected[0]!.url)
      ? selected[0]!.url
      : '';
  return {
    blockId: block.blockId,
    start,
    count,
    paragraphText: block.text ?? '',
    text: [...(block.text ?? '')].slice(start, start + count).join(''),
    url
  };
}

export function OfficeWordLinkDialog({
  session,
  selection,
  onClose
}: {
  session: OfficeSession;
  selection: WordLinkSelection;
  onClose: (range?: WordTextRange) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [text, setText] = useState(selection.text);
  const [url, setUrl] = useState(selection.url);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const addressInput = useRef<HTMLInputElement>(null);
  const locked = Boolean(
    saving || session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  const save = async (remove = false) => {
    if (locked) return;
    const target = url.trim(),
      label = text || target;
    if (!remove && (!validOfficeWordLink(target) || !label)) {
      setError('请输入完整的 http://、https://、mailto: 地址或 #书签名称。');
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
      setError('这段文字已发生变化，请关闭窗口并重新选择链接位置。');
      return;
    }
    const commands: OfficeCommand[] = [];
    if (!remove && label !== selection.text)
      commands.push({
        type: 'replaceTextRange',
        blockId: selection.blockId,
        start: selection.start,
        count: selection.count,
        text: label
      });
    const appliedText = remove ? selection.text : label;
    commands.push({
      type: 'setHyperlink',
      blockId: selection.blockId,
      start: selection.start,
      count: [...appliedText].length,
      expectedText: appliedText,
      url: remove ? null : target
    });
    setSaving(true);
    setError('');
    const success = await session.run('transact', { commands });
    setSaving(false);
    if (success) onClose({ start: selection.start, count: [...appliedText].length });
    else setError('链接未保存，请检查文档状态后重试。');
  };
  return (
    <Modal
      open
      title={selection.url ? interfaceCopy('编辑链接') : interfaceCopy('插入链接')}
      overlaySize="compact"
      afterOpenChange={(open) => {
        if (open) addressInput.current?.focus();
      }}
      onCancel={() => onClose()}
      onOk={() => void save()}
      okText={interfaceCopy('应用')}
      cancelText={interfaceCopy('取消')}
      confirmLoading={saving}
      okButtonProps={{ disabled: locked }}
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: !saving }}
    >
      <div className="office-word-link-fields">
        <label>
          {interfaceCopy('显示文字')}
          <TextInput
            aria-label={interfaceCopy('链接显示文字')}
            value={text}
            maxLength={65536}
            disabled={locked}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <label>
          {interfaceCopy('链接地址')}
          <TextInput
            ref={addressInput}
            aria-label={interfaceCopy('链接地址')}
            placeholder="https://example.com"
            value={url}
            maxLength={2048}
            disabled={locked}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        {error ? (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        ) : null}
        <div className="office-word-link-actions">
          {validOfficeWordLink(url.trim()) && !url.trim().startsWith('#') ? (
            <a href={url.trim()} target="_blank" rel="noopener noreferrer">
              {interfaceCopy('打开链接')}
            </a>
          ) : null}
          {selection.url ? (
            <Button type="text" disabled={locked} onClick={() => void save(true)}>
              {interfaceCopy('移除链接')}
            </Button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
