import { MultilineInput } from '@keeco/components/basic/TextFields';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Popover, Button as TextButton } from '@keeco/components/basic';
import { MessageSquareText, Pencil, Plus, Sparkles, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  sameOfficeSelection,
  sameOfficeSelectionLocation,
  type OfficeModificationAnnotation,
  type OfficeReviewScope,
  type OfficeSelection
} from '../api/office';

type Mode = 'list' | 'compose';

export type OfficeCollaborationProps = {
  annotations?: OfficeModificationAnnotation[];
  submittedAnnotationIds?: string[];
  proposalReviewScopes?: OfficeReviewScope[];
  proposalKeys?: string[];
  selectionForTarget?: (value: Partial<OfficeSelection>) => OfficeSelection | undefined;
  onAddAnnotation?: (
    selection: OfficeSelection,
    text: string
  ) => OfficeModificationAnnotation | undefined;
  onUpdateAnnotation?: (id: string, text: string) => OfficeModificationAnnotation | undefined;
  onRebindAnnotation?: (
    id: string,
    selection: OfficeSelection
  ) => OfficeModificationAnnotation | undefined;
  onDeleteAnnotation?: (id: string) => void;
  onReferenceSelection?: (
    selection: OfficeSelection,
    annotations?: OfficeModificationAnnotation[]
  ) => void;
  onReferenceSelections?: (selections: OfficeSelection[]) => void;
  focus?: Partial<OfficeSelection>;
};

export function OfficeAnnotationChrome({
  target,
  annotations = [],
  submittedAnnotationIds = [],
  proposalReviewScopes = [],
  locked,
  disabled,
  onAdd,
  onUpdate,
  onRebind,
  onDelete,
  onReference,
  children
}: {
  target?: OfficeSelection;
  annotations?: OfficeModificationAnnotation[];
  submittedAnnotationIds?: string[];
  proposalReviewScopes?: OfficeReviewScope[];
  locked?: boolean;
  disabled?: boolean;
  onAdd?: (selection: OfficeSelection, text: string) => OfficeModificationAnnotation | undefined;
  onUpdate?: (id: string, text: string) => OfficeModificationAnnotation | undefined;
  onRebind?: (id: string, selection: OfficeSelection) => OfficeModificationAnnotation | undefined;
  onDelete?: (id: string) => void;
  onReference?: (selection: OfficeSelection, annotations?: OfficeModificationAnnotation[]) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('list');
  const [text, setText] = useState('');
  const [editingId, setEditingId] = useState<string>();
  const located = target
    ? annotations.filter(
        (item) => item.status === 'open' && sameOfficeSelectionLocation(item.selection, target)
      )
    : [];
  const underReview = located.some(
    (item) =>
      submittedAnnotationIds.includes(item.id) &&
      proposalReviewScopes.some((scope) => sameOfficeSelection(item.selection, scope))
  );
  const processing = located.some((item) => submittedAnnotationIds.includes(item.id));
  if (!target || disabled) return children ?? null;
  return (
    <Popover
      trigger="click"
      placement="rightTop"
      destroyOnHidden
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          setMode(located.length ? 'list' : 'compose');
          setText('');
          setEditingId(undefined);
        }
      }}
      classNames={{ root: 'office-float-overlay office-annotation-popover-overlay' }}
      content={
        <section className="office-annotation-popover" aria-label="文档批注">
          <header>
            <span>
              <MessageSquareText size={14} aria-hidden />
              <strong>{target.label} · 修改批注</strong>
            </span>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="关闭批注"
              onClick={() => setOpen(false)}
              type="text"
            >
              <X size={14} aria-hidden />
            </TextButton>
          </header>
          <small className="office-annotation-scope">AI 只会收到你明确提交的当前对象与批注</small>
          {mode === 'compose' ? (
            <div className="office-annotation-composer">
              <label>
                <span className="sr-only">批注内容</span>
                <MultilineInput
                  autoFocus
                  aria-label="批注内容"
                  maxLength={1000}
                  rows={3}
                  placeholder="描述希望 AI 如何调整，例如：这段更简洁，保留现有数据…"
                  value={text}
                  onChange={(event) => setText(event.currentTarget.value)}
                />
              </label>
              <small>{text.length}/1000</small>
              <div className="office-annotation-composer-actions">
                {editingId ? (
                  <ConfirmActionButton
                    htmlType="button"
                    className="is-delete"
                    aria-label="删除批注"
                    onConfirm={() => {
                      onDelete?.(editingId);
                      setEditingId(undefined);
                      setText('');
                      setMode('list');
                    }}
                    type="text"
                  >
                    删除
                  </ConfirmActionButton>
                ) : null}
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  onClick={() => {
                    setMode(located.length ? 'list' : 'compose');
                    setOpen(Boolean(located.length));
                    setText('');
                    setEditingId(undefined);
                  }}
                  type="text"
                >
                  取消
                </TextButton>
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  disabled={!text.trim() || locked}
                  onClick={() => {
                    const saved = editingId ? onUpdate?.(editingId, text) : onAdd?.(target, text);
                    if (!saved) return;
                    setMode('list');
                    setText('');
                    setEditingId(undefined);
                  }}
                  type="primary"
                >
                  保存
                </TextButton>
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  className="is-primary"
                  disabled={!text.trim() || locked}
                  onClick={() => {
                    const saved = editingId ? onUpdate?.(editingId, text) : onAdd?.(target, text);
                    if (!saved) return;
                    const next = [...located.filter((item) => item.id !== saved.id), saved];
                    onReference?.(target, next);
                    setOpen(false);
                  }}
                  type="primary"
                >
                  <Sparkles size={12} aria-hidden />
                  保存并交给 AI
                </TextButton>
              </div>
            </div>
          ) : (
            <>
              <ul>
                {located.map((annotation) => {
                  const stale = !sameOfficeSelection(annotation.selection, target);
                  const submitted = submittedAnnotationIds.includes(annotation.id);
                  const reviewing =
                    submitted &&
                    proposalReviewScopes.some((scope) =>
                      sameOfficeSelection(annotation.selection, scope)
                    );
                  return (
                    <li key={annotation.id} className={stale ? 'is-stale' : ''}>
                      <p>{annotation.text}</p>
                      {stale ? <small>文档已更新，可重新关联后继续使用</small> : null}
                      {!stale && submitted ? (
                        <small
                          className={`office-annotation-state${reviewing ? ' is-review' : ''}`}
                        >
                          {reviewing ? 'AI 修改待核对' : '已提交，AI 正在处理'}
                        </small>
                      ) : null}
                      <span>
                        {stale ? (
                          <TextButton
                            autoInsertSpace={false}
                            htmlType="button"
                            className="is-rebind"
                            onClick={() => onRebind?.(annotation.id, target)}
                            type="text"
                          >
                            重新关联
                          </TextButton>
                        ) : (
                          <TextButton
                            autoInsertSpace={false}
                            htmlType="button"
                            aria-label={`编辑批注：${annotation.text.slice(0, 24)}`}
                            onClick={() => {
                              setMode('compose');
                              setEditingId(annotation.id);
                              setText(annotation.text);
                            }}
                            type="text"
                          >
                            <Pencil size={13} aria-hidden />
                          </TextButton>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="office-annotation-popover-actions">
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  className="office-annotation-popover-add"
                  disabled={locked}
                  onClick={() => {
                    setMode('compose');
                    setEditingId(undefined);
                    setText('');
                  }}
                  type="text"
                >
                  <Plus size={13} aria-hidden />
                  添加批注
                </TextButton>
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  className="office-annotation-ai-action"
                  disabled={locked || located.length === 0}
                  onClick={() => {
                    onReference?.(target, located);
                    setOpen(false);
                  }}
                  type="text"
                >
                  <Sparkles size={13} aria-hidden />
                  交给 AI 修改
                </TextButton>
              </div>
            </>
          )}
        </section>
      }
    >
      {children ?? (
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          className={`office-inline-annotation${located.length ? ' has-notes' : ''}${
            processing ? ' is-processing' : ''
          }${underReview ? ' is-review' : ''}`}
          aria-label={
            located.length
              ? `批注 ${target.label} ${located.length} 条${
                  underReview ? '，AI 修改待核对' : processing ? '，AI 正在处理' : ''
                }`
              : `给 ${target.label} 添加批注`
          }
          type="text"
        >
          <MessageSquareText size={13} aria-hidden />
          <span>{located.length || '批注'}</span>
        </TextButton>
      )}
    </Popover>
  );
}
