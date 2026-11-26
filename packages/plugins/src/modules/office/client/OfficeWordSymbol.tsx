import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useMemo, useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import type { DocxBlock, OfficeCommand } from '@keeco/shared/api/types/office';
import type { OfficeSession } from './useOfficeSession';
import { wordDraftBlock, wordStructuralDraft } from './officeWordEditing';
import type { WordTextRange } from './OfficeWordText';

/** Curated symbol groups Word users insert most often. Each glyph is a plain
 * Unicode scalar so it round-trips through replaceTextRange without a font
 * dependency; the picker never writes a private-use or surrogate code point. */
const SYMBOL_GROUPS = [
  {
    label: '常用符号',
    symbols: ['©', '®', '™', '°', '±', '×', '÷', '≈', '≠', '≤', '≥', '∞', 'µ', 'π', '√', '∑']
  },
  {
    label: '标点与货币',
    symbols: ['—', '–', '…', '·', '§', '¶', '†', '‡', '€', '£', '¥', '¢', '‰', '′', '″', '¿']
  },
  {
    label: '箭头与几何',
    symbols: ['←', '→', '↑', '↓', '↔', '↕', '⇒', '⇐', '■', '□', '▲', '△', '●', '○', '◆', '◇']
  },
  {
    label: '希腊字母',
    symbols: ['α', 'β', 'γ', 'δ', 'ε', 'θ', 'λ', 'µ', 'π', 'σ', 'φ', 'ω', 'Ω', 'Δ', 'Σ', 'Φ']
  }
] as const;

export interface WordSymbolSelection extends WordTextRange {
  blockId: string;
  paragraphText: string;
}

/** A single Unicode scalar (a full code point, not a UTF-16 half). Rejects
 * control characters and anything longer than one visible glyph. */
export function validSymbolGlyph(value: string): boolean {
  if (!value) return false;
  const scalars = [...value];
  if (scalars.length !== 1) return false;
  const code = scalars[0]!.codePointAt(0)!;
  if (code <= 0x1f || code === 0x7f) return false;
  // A blank "symbol" inserts nothing visible; require a non-whitespace scalar.
  return !/\s/u.test(scalars[0]!);
}

export function OfficeWordSymbolDialog({
  session,
  selection,
  locked,
  onClose
}: {
  session: OfficeSession;
  selection: WordSymbolSelection;
  locked: boolean;
  onClose: (range?: WordTextRange) => void;
}) {
  useInterfaceLanguage();
  const [glyph, setGlyph] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const trimmed = useMemo(() => glyph.trim(), [glyph]);
  const save = async (value = trimmed) => {
    if (locked || saving) return;
    if (!validSymbolGlyph(value)) {
      setError(interfaceCopy('请选择一个符号，或输入单个字符。'));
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
      setError(interfaceCopy('这段文字已发生变化，请关闭窗口并重新选择插入位置。'));
      return;
    }
    setSaving(true);
    setError('');
    const commands: OfficeCommand[] = [
      {
        type: 'replaceTextRange',
        blockId: selection.blockId,
        start: selection.start,
        count: selection.count,
        text: value
      }
    ];
    const success = await session.run('transact', { commands });
    setSaving(false);
    if (success) onClose({ start: selection.start, count: [...value].length });
    else setError(interfaceCopy('符号未插入，请检查文档状态后重试。'));
  };
  return (
    <Modal
      open
      title={interfaceCopy('插入符号')}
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
      <div className="office-word-symbol-fields">
        {SYMBOL_GROUPS.map((group) => (
          <fieldset key={group.label} className="office-word-symbol-group">
            <legend>{interfaceCopy(group.label)}</legend>
            <div className="office-word-symbol-grid">
              {group.symbols.map((symbol, index) => (
                <Button
                  key={`${group.label}-${index}-${symbol}`}
                  type="text"
                  aria-label={interfaceCopy('插入符号 {{v0}}', { v0: symbol })}
                  aria-pressed={trimmed === symbol}
                  disabled={locked || saving}
                  onClick={() => {
                    setGlyph(symbol);
                    setError('');
                    void save(symbol);
                  }}
                >
                  <span className="office-word-symbol-glyph" aria-hidden>
                    {symbol}
                  </span>
                </Button>
              ))}
            </div>
          </fieldset>
        ))}
        <label className="office-word-symbol-custom">
          {interfaceCopy('自定义字符')}
          <TextInput
            ref={input}
            aria-label={interfaceCopy('自定义符号')}
            placeholder={interfaceCopy('输入单个字符')}
            value={glyph}
            maxLength={8}
            disabled={locked || saving}
            onChange={(event) => {
              setGlyph(event.target.value);
              setError('');
            }}
            onPressEnter={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              void save();
            }}
          />
        </label>
        {error ? (
          <p className="office-word-symbol-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
