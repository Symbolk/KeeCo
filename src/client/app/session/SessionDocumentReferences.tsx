import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Button, Popover } from '@keeco/components/basic';
import { ChevronDown, FileText, Focus, Presentation, Sheet, X } from 'lucide-react';
import type { SessionDocumentReference } from '@keeco/contracts';
import { isPdfSourceRange } from '../../shared/agent/officeAgentContext';
import { sameOfficeSelection, type OfficeSelection } from '../../shared/api/office';

const selectionNames: Record<string, string> = {
  get docx() {
    return interfaceCopy('文档选区');
  },
  get xlsx() {
    return interfaceCopy('表格选区');
  },
  get pptx() {
    return interfaceCopy('幻灯片选区');
  },
  get pdf() {
    return interfaceCopy('PDF 选区');
  }
};
const intents = {
  get suggest() {
    return interfaceCopy('先看建议');
  },
  get analyze() {
    return interfaceCopy('仅分析');
  },
  get edit() {
    return interfaceCopy('直接修改');
  }
} as const;

/** Staged document context belongs inside the message composer, beside the
 * request it qualifies. Source and permissions stay available on demand. */
export function SessionDocumentReferences({
  references,
  disabled,
  activeSelection,
  onFocus,
  onRemove,
  onIntentChange
}: {
  references: SessionDocumentReference[];
  disabled?: boolean;
  activeSelection?: OfficeSelection;
  onFocus: (selection: OfficeSelection) => void;
  onRemove: (reference: SessionDocumentReference) => void;
  onIntentChange: (
    reference: SessionDocumentReference,
    intent: NonNullable<SessionDocumentReference['intent']>
  ) => void;
}) {
  useInterfaceLanguage();
  const [expanded, setExpanded] = useState(false);
  if (!references.length) return null;
  const shown = expanded ? references : references.slice(-3);
  const groupNotes = [
    ...new Map(
      references.flatMap((reference) =>
        reference.annotations
          .filter((annotation) => annotation.selections?.length)
          .map((annotation) => [annotation.id, annotation] as const)
      )
    ).values()
  ];
  return (
    <section className="sess-document-references" aria-label={interfaceCopy('引用的文档范围')}>
      {references.length > 1 ? (
        <div className="sess-document-reference-summary">
          <span>
            {references.length} {interfaceCopy(' 个引用')}
            {references.some((entry) => entry.annotations.length)
              ? interfaceCopy(' · 批注随消息发送')
              : ''}
          </span>
          {references.length > 3 ? (
            <Button
              type="text"
              htmlType="button"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded
                ? interfaceCopy('收起')
                : interfaceCopy('展开全部 {{v0}} 项', { v0: references.length })}
              <ChevronDown size={12} aria-hidden />
            </Button>
          ) : null}
        </div>
      ) : null}
      {groupNotes.map((annotation) => (
        <div className="sess-document-reference-group-note" key={annotation.id}>
          <small>
            {
              references.filter((reference) =>
                reference.annotations.some((note) => note.id === annotation.id)
              ).length
            }{' '}
            {interfaceCopy('处引用 · 同一条批注')}
          </small>
          <p>{annotation.text}</p>
        </div>
      ))}
      <div className="sess-document-reference-rows">
        {shown.map((reference) => {
          const { selection, annotations } = reference;
          const Icon =
            selection.format === 'xlsx'
              ? Sheet
              : selection.format === 'pptx'
                ? Presentation
                : FileText;
          const active = activeSelection && sameOfficeSelection(selection, activeSelection);
          const sourceOnly = isPdfSourceRange(selection);
          const intent = sourceOnly ? 'analyze' : (reference.intent ?? 'suggest');
          return (
            <div
              className={`sess-document-reference-row${active ? ' is-active' : ''}`}
              key={JSON.stringify(selection)}
            >
              <Popover
                trigger={['hover', 'focus']}
                mouseEnterDelay={0.35}
                placement="topLeft"
                content={
                  <div className="sess-document-source-preview">
                    <strong>
                      <Icon size={14} aria-hidden />
                      {selection.name}
                    </strong>
                    <span>{selection.label}</span>
                    <small>{interfaceCopy('点击定位到文档中的引用位置')}</small>
                  </div>
                }
              >
                <Button
                  type="text"
                  htmlType="button"
                  className="sess-document-source-chip"
                  data-format={selection.format}
                  aria-label={interfaceCopy('定位引用 {{v0}} · {{v1}}', {
                    v0: selection.name,
                    v1: selection.label
                  })}
                  onClick={() => onFocus(selection)}
                >
                  <Icon size={13} aria-hidden />
                  <span>{selectionNames[selection.format] ?? interfaceCopy('文本选区')}</span>
                </Button>
              </Popover>
              <div className="sess-document-reference-idea">
                {annotations.some((annotation) => !annotation.selections?.length) ? (
                  annotations
                    .filter((annotation) => !annotation.selections?.length)
                    .map((annotation) => <p key={annotation.id}>{annotation.text}</p>)
                ) : (
                  <span title={selection.label}>{selection.label || selection.name}</span>
                )}
              </div>
              <Popover
                trigger="click"
                placement="topRight"
                content={
                  <div className="sess-document-reference-options">
                    <strong>{selection.name}</strong>
                    <span>{selection.label}</span>
                    <label>
                      {interfaceCopy('处理方式')}
                      <select
                        aria-label={interfaceCopy('处理方式 {{v0}}', { v0: selection.label })}
                        value={intent}
                        disabled={disabled || sourceOnly}
                        onChange={(event) =>
                          onIntentChange(
                            reference,
                            event.currentTarget.value as keyof typeof intents
                          )
                        }
                      >
                        {!sourceOnly && (
                          <option value="suggest">{interfaceCopy('先看建议')}</option>
                        )}
                        <option value="analyze">{interfaceCopy('仅分析')}</option>
                        {!sourceOnly && (
                          <option value="edit">{interfaceCopy('直接修改并保存')}</option>
                        )}
                      </select>
                    </label>
                    <small>
                      {intent === 'edit'
                        ? interfaceCopy('发送后，AI 可直接修改此范围并保存。')
                        : intent === 'analyze'
                          ? interfaceCopy('AI 仅分析引用内容，不修改文档。')
                          : interfaceCopy('AI 生成修改建议，由你核对后应用。')}
                    </small>
                    <Button type="text" htmlType="button" onClick={() => onFocus(selection)}>
                      <Focus size={14} aria-hidden />
                      {interfaceCopy('定位原文')}
                    </Button>
                  </div>
                }
              >
                <Button
                  type="text"
                  htmlType="button"
                  className="sess-document-reference-mode"
                  aria-label={interfaceCopy('引用设置 {{v0}}', { v0: selection.label })}
                  title={interfaceCopy('引用设置')}
                  disabled={disabled}
                >
                  {intents[intent]}
                  <ChevronDown size={11} aria-hidden />
                </Button>
              </Popover>
              <Button
                type="text"
                htmlType="button"
                className="sess-document-reference-remove"
                aria-label={interfaceCopy('移除文档引用 {{v0}}', { v0: selection.label })}
                disabled={disabled}
                onClick={() => onRemove(reference)}
              >
                <X size={13} aria-hidden />
              </Button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
