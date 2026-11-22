import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { MultilineInput } from '@keeco/components/basic/TextFields';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Popover, Button as TextButton } from '@keeco/components/basic';
import { ArrowLeft, MessageSquareText, Pencil, Plus, Quote, Sparkles, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  sameOfficeSelection,
  sameOfficeSelections,
  officeAnnotationSelections
} from '@keeco/plugins/documents/client/api/office';
import {
  type OfficeAnnotationSaveResult,
  type OfficeModificationAnnotation,
  type OfficeReviewScope,
  type OfficeSelection
} from '@keeco/shared/api/types/office';

type Mode = 'list' | 'compose';
type AnnotationPanel = {
  target: OfficeSelection;
  targets: OfficeSelection[];
  mode: Mode;
  text: string;
  editingId?: string;
  notice?: string;
};

export type OfficeCollaborationProps = {
  annotations?: OfficeModificationAnnotation[];
  submittedAnnotationIds?: string[];
  proposalReviewScopes?: OfficeReviewScope[];
  proposalKeys?: string[];
  selectionForTarget?: (value: Partial<OfficeSelection>) => OfficeSelection | undefined;
  onAddAnnotation?: (
    selection: OfficeSelection,
    text: string,
    selections?: OfficeSelection[]
  ) => OfficeAnnotationSaveResult;
  onUpdateAnnotation?: (id: string, text: string) => OfficeModificationAnnotation | undefined;
  onRebindAnnotation?: (
    id: string,
    selection: OfficeSelection,
    selections?: OfficeSelection[]
  ) => OfficeModificationAnnotation | undefined;
  onDeleteAnnotation?: (id: string) => void;
  onReferenceSelection?: (
    selection: OfficeSelection,
    annotations?: OfficeModificationAnnotation[]
  ) => void;
  onReferenceSelections?: (
    selections: OfficeSelection[],
    annotations?: OfficeModificationAnnotation[]
  ) => void;
  focus?: Partial<OfficeSelection>;
  focusRequest?: { id: string; selection: OfficeSelection; preview?: boolean };
};

export function OfficeAnnotationChrome({
  target,
  targets,
  annotations = [],
  submittedAnnotationIds = [],
  proposalReviewScopes = [],
  locked,
  blockedReason,
  disabled,
  onAdd,
  onUpdate,
  onRebind,
  onDelete,
  onReference,
  onReferenceSelections,
  onPanelChange,
  openRequest,
  onReturnFocus,
  keyShortcuts,
  active = true,
  contextKey,
  children
}: {
  target?: OfficeSelection;
  targets?: OfficeSelection[];
  annotations?: OfficeModificationAnnotation[];
  submittedAnnotationIds?: string[];
  proposalReviewScopes?: OfficeReviewScope[];
  locked?: boolean;
  blockedReason?: string;
  disabled?: boolean;
  onAdd?: (
    selection: OfficeSelection,
    text: string,
    selections?: OfficeSelection[]
  ) => OfficeAnnotationSaveResult;
  onUpdate?: (id: string, text: string) => OfficeModificationAnnotation | undefined;
  onRebind?: (
    id: string,
    selection: OfficeSelection,
    selections?: OfficeSelection[]
  ) => OfficeModificationAnnotation | undefined;
  onDelete?: (id: string) => void;
  onReference?: (selection: OfficeSelection, annotations?: OfficeModificationAnnotation[]) => void;
  onReferenceSelections?: (
    selections: OfficeSelection[],
    annotations?: OfficeModificationAnnotation[]
  ) => void;
  onPanelChange?: (open: boolean) => void;
  openRequest?: object;
  onReturnFocus?: () => void;
  keyShortcuts?: string;
  active?: boolean;
  /** Close and retain the draft when a canvas changes its selected object or page. */
  contextKey?: string;
  children?: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<AnnotationPanel>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const panelVersion = useRef(0);
  // Ephemeral composer drafts are local UI state, never a document entity.
  const drafts = useRef<AnnotationPanel[]>([]);
  const returnFocus = useRef<HTMLElement | null>(null);
  const composer = useRef<HTMLTextAreaElement | null>(null);
  const panelNode = useRef<HTMLElement | null>(null);
  const scopeId = useId();
  const activeTarget = panel?.target ?? target;
  const targetGroup = targets?.length ? targets : target ? [target] : [];
  const activeTargets = panel?.targets ?? targetGroup;
  const canReference =
    activeTargets.length > 1 ? Boolean(onReferenceSelections) : Boolean(onReference);
  const referenceNotes = (notes: OfficeModificationAnnotation[]) => {
    if (activeTargets.length > 1) onReferenceSelections?.(activeTargets, notes);
    else if (activeTarget) onReference?.(activeTarget, notes);
  };
  const mode = panel?.mode ?? 'list';
  const text = panel?.text ?? '';
  const editingId = panel?.editingId;
  useEffect(() => {
    if (open) (mode === 'compose' ? composer.current : panelNode.current)?.focus();
  }, [open, mode]);
  const notesAt = (ranges: OfficeSelection[]) =>
    annotations.filter(
      (item) =>
        item.status === 'open' &&
        sameOfficeSelections(officeAnnotationSelections(item), ranges, true)
    );
  const located = notesAt(activeTargets);
  const current = located.filter((item) =>
    sameOfficeSelections(officeAnnotationSelections(item), activeTargets)
  );
  const triggerNotes = notesAt(targetGroup);
  const currentTriggerNotes = triggerNotes.filter((item) =>
    sameOfficeSelections(officeAnnotationSelections(item), targetGroup)
  );
  const underReview = currentTriggerNotes.some(
    (item) =>
      submittedAnnotationIds.includes(item.id) &&
      proposalReviewScopes.some((scope) =>
        officeAnnotationSelections(item).some((selection) => sameOfficeSelection(selection, scope))
      )
  );
  const processing = currentTriggerNotes.some((item) => submittedAnnotationIds.includes(item.id));
  const changed = Boolean(
    open && activeTarget && (!target || !sameOfficeSelections(activeTargets, targetGroup))
  );
  useEffect(() => {
    // A delayed save can preserve its old-version note, but must not hand that
    // obsolete selection to the conversation after the source changed.
    if (changed) panelVersion.current++;
  }, [changed]);
  const blocked = Boolean(locked || disabled || changed || saving);
  const editingAnnotation = editingId ? current.find((item) => item.id === editingId) : undefined;
  const canSave = Boolean(
    text.trim() && !blocked && (editingId ? onUpdate && editingAnnotation : onAdd)
  );
  const updatePanel = (value: Partial<AnnotationPanel>) => {
    setPanel((previous) => (previous ? { ...previous, ...value } : previous));
    setError('');
  };
  const forgetDraft = () => {
    if (activeTarget)
      drafts.current = drafts.current.filter(
        (draft) => !sameOfficeSelections(draft.targets, activeTargets, true)
      );
  };
  const close = (restoreFocus = false, discard = false) => {
    if (savingRef.current && active && !discard) return;
    panelVersion.current++;
    forgetDraft();
    if (!discard && panel?.mode === 'compose' && panel.text.trim())
      drafts.current = [...drafts.current, panel].slice(-16);
    setOpen(false);
    onPanelChange?.(false);
    if (restoreFocus) {
      if (onReturnFocus) onReturnFocus();
      else if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
    }
  };
  const previousContext = useRef(contextKey);
  useEffect(() => {
    if ((!active || previousContext.current !== contextKey) && open) close();
    previousContext.current = contextKey;
  }, [active, contextKey]);
  const start = () => {
    if (!target || disabled || savingRef.current) return;
    panelVersion.current++;
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const draft = drafts.current.find((item) =>
      sameOfficeSelections(item.targets, targetGroup, true)
    );
    const existing = draft?.editingId
      ? annotations.find((item) => item.id === draft.editingId && item.status === 'open')
      : undefined;
    setPanel({
      target: { ...target, ...(target.region ? { region: { ...target.region } } : {}) },
      targets: targetGroup.map((item) => ({ ...item })),
      mode: draft ? 'compose' : notesAt(targetGroup).length ? 'list' : 'compose',
      text: draft?.text ?? '',
      ...(existing ? { editingId: existing.id } : {}),
      ...(draft
        ? {
            notice: sameOfficeSelections(draft.targets, targetGroup)
              ? '已恢复未保存的批注。'
              : '已恢复批注草稿，文档已更新，请核对对象后保存。'
          }
        : {})
    });
    setError('');
    setOpen(true);
    onPanelChange?.(true);
  };
  const consumedOpenRequest = useRef<object | undefined>(undefined);
  useEffect(() => {
    if (!openRequest || consumedOpenRequest.current === openRequest) return;
    consumedOpenRequest.current = openRequest;
    if (active) start();
  }, [openRequest, active]);
  const save = async (reference = false) => {
    if (!canSave || !activeTarget || savingRef.current || (reference && !canReference)) return;
    const generation = panelVersion.current;
    savingRef.current = true;
    setSaving(true);
    try {
      const result = editingId
        ? onUpdate?.(editingId, text.trim())
        : activeTargets.length > 1
          ? onAdd?.(activeTarget, text.trim(), activeTargets)
          : onAdd?.(activeTarget, text.trim());
      const saved = result instanceof Promise ? await result : result;
      if (!saved) {
        setError('批注未保存，内容仍保留在这里，请重试。');
        return;
      }
      forgetDraft();
      if (generation !== panelVersion.current) return;
      updatePanel({
        mode: 'list',
        text: '',
        editingId: undefined,
        notice: '批注已保存，尚未添加到对话。'
      });
      if (reference) {
        referenceNotes([...current.filter((item) => item.id !== saved.id), saved]);
        close(false, true);
      }
    } catch {
      setError('操作未完成，请检查批注后重试。');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  if ((!target || disabled) && !open) return children ?? null;
  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      destroyOnHidden
      fresh
      afterOpenChange={(visible) => {
        if (visible) (mode === 'compose' ? composer.current : panelNode.current)?.focus();
      }}
      open={open && active}
      onOpenChange={(value) => (value ? start() : close())}
      classNames={{ root: 'office-float-overlay office-annotation-popover-overlay' }}
      content={
        <section
          ref={panelNode}
          tabIndex={-1}
          className="office-annotation-popover"
          aria-label={interfaceCopy('文档批注')}
          aria-hidden={!open}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              close(true);
            } else if (event.target !== composer.current) {
              // Enter on a focused action belongs to that button. Composer
              // shortcuts must never turn Cancel or Save into a chat reference.
              return;
            } else if (
              mode === 'compose' &&
              (event.metaKey || event.ctrlKey) &&
              event.key === 'Enter'
            ) {
              event.preventDefault();
              event.stopPropagation();
              save();
            } else if (
              mode === 'compose' &&
              event.key === 'Enter' &&
              !event.shiftKey &&
              canReference
            ) {
              event.preventDefault();
              event.stopPropagation();
              save(true);
            }
          }}
        >
          <header>
            <span>
              <MessageSquareText size={15} aria-hidden />
              <strong>
                {mode === 'compose' && panel?.target.format !== 'pdf'
                  ? interfaceCopy('修改想法')
                  : interfaceCopy('批注')}
              </strong>
              {mode === 'list' ? (
                <small>
                  {located.length}
                  {interfaceCopy(' 条')}
                </small>
              ) : null}
            </span>
            <TextButton
              htmlType="button"
              aria-label={interfaceCopy('关闭批注')}
              title={interfaceCopy('关闭并保留草稿 · Esc')}
              onClick={() => close(true)}
              type="text"
            >
              <X size={16} aria-hidden />
            </TextButton>
          </header>
          <div className="office-annotation-target" id={scopeId}>
            <Quote size={13} aria-hidden />
            <strong title={`${activeTarget?.name} · ${activeTarget?.label}`}>
              {activeTargets.length > 1
                ? interfaceCopy('所选 {{v0}} 段 · {{v1}}', {
                    v0: activeTargets.length,
                    v1: activeTargets.map((item) => item.label).join('；')
                  })
                : activeTarget?.label}
            </strong>
          </div>
          {changed ? (
            <StatusNotice
              as="p"
              tone="info"
              className="office-annotation-feedback is-warning"
              role="status"
            >
              {interfaceCopy('文档版本或选中对象已变化。请关闭后重新打开批注，草稿会保留。')}
            </StatusNotice>
          ) : locked ? (
            <StatusNotice
              as="p"
              tone={blockedReason != null ? 'info' : 'warning'}
              className="office-annotation-feedback"
              role="status"
            >
              {blockedReason ?? interfaceCopy('文档暂时无法修改，批注草稿可以继续编辑。')}
            </StatusNotice>
          ) : panel?.notice ? (
            <StatusNotice as="p" tone="info" className="office-annotation-feedback" role="status">
              {panel.notice}
            </StatusNotice>
          ) : null}
          {error ? (
            <StatusNotice
              as="p"
              tone="error"
              className="office-annotation-feedback is-error"
              role="alert"
            >
              {error}
            </StatusNotice>
          ) : null}
          {mode === 'compose' ? (
            <div className="office-annotation-composer">
              <label>
                <span className="sr-only">{interfaceCopy('批注内容')}</span>
                <MultilineInput
                  ref={composer}
                  autoFocus
                  aria-label={interfaceCopy('批注内容')}
                  readOnly={saving}
                  aria-describedby={scopeId}
                  maxLength={1000}
                  rows={2}
                  placeholder={interfaceCopy('说说你想怎么修改…')}
                  value={text}
                  onChange={(event) => updatePanel({ text: event.currentTarget.value })}
                />
              </label>
              <div className="office-annotation-composer-meta">
                <span>
                  {canReference
                    ? interfaceCopy('Enter 加入对话 · Shift + Enter 换行')
                    : interfaceCopy('⌘ / Ctrl + Enter 保存')}
                </span>
                <span>{text.length}/1000</span>
              </div>
              <div className="office-annotation-composer-actions">
                {!text.trim() && canReference ? (
                  <TextButton
                    type="text"
                    htmlType="button"
                    className="office-annotation-quote"
                    disabled={blocked}
                    onClick={() => {
                      if (blocked || !activeTarget) return;
                      try {
                        referenceNotes([]);
                        close(false, true);
                      } catch {
                        setError('未能添加到对话，请重试。');
                      }
                    }}
                  >
                    <Quote size={13} aria-hidden />
                    {interfaceCopy('仅引用选区')}
                  </TextButton>
                ) : null}
                {editingId && onDelete ? (
                  <ConfirmActionButton
                    htmlType="button"
                    className="is-delete"
                    aria-label={interfaceCopy('删除批注')}
                    disabled={blocked}
                    onConfirm={() => {
                      if (blocked) return;
                      onDelete(editingId);
                      forgetDraft();
                      updatePanel({
                        mode: 'list',
                        text: '',
                        editingId: undefined,
                        notice: undefined
                      });
                    }}
                    type="text"
                  >
                    {interfaceCopy('删除')}
                  </ConfirmActionButton>
                ) : null}
                <TextButton
                  htmlType="button"
                  type="text"
                  onClick={() => {
                    forgetDraft();
                    updatePanel({
                      mode: located.length ? 'list' : 'compose',
                      text: '',
                      editingId: undefined,
                      notice: undefined
                    });
                    if (!located.length) close(true, true);
                  }}
                >
                  {interfaceCopy('取消')}
                </TextButton>
                {text.trim() || editingId ? (
                  <TextButton
                    htmlType="button"
                    disabled={!canSave}
                    onClick={() => save()}
                    type="text"
                  >
                    {interfaceCopy('保存批注')}
                  </TextButton>
                ) : null}
                {canReference && text.trim() ? (
                  <TextButton
                    htmlType="button"
                    className="is-primary"
                    disabled={!canSave}
                    onClick={() => save(true)}
                    type="text"
                    color="primary"
                  >
                    <ArrowLeft size={13} aria-hidden />
                    {interfaceCopy('添加到对话')}
                  </TextButton>
                ) : null}
              </div>
            </div>
          ) : (
            <>
              <ul>
                {located.map((annotation) => {
                  const stale = !sameOfficeSelections(
                    officeAnnotationSelections(annotation),
                    activeTargets
                  );
                  const submitted = submittedAnnotationIds.includes(annotation.id);
                  const reviewing =
                    submitted &&
                    proposalReviewScopes.some((scope) =>
                      officeAnnotationSelections(annotation).some((selection) =>
                        sameOfficeSelection(selection, scope)
                      )
                    );
                  return (
                    <li key={annotation.id} className={stale ? 'is-stale' : ''}>
                      <p>{annotation.text}</p>
                      {stale ? (
                        <small>{interfaceCopy('文档已更新，可重新关联后继续使用')}</small>
                      ) : null}
                      {!stale && submitted ? (
                        <small
                          className={`office-annotation-state${reviewing ? ' is-review' : ''}`}
                        >
                          {reviewing
                            ? interfaceCopy('AI 修改待核对')
                            : interfaceCopy('已提交，AI 正在处理')}
                        </small>
                      ) : null}
                      <span>
                        {stale ? (
                          <TextButton
                            autoInsertSpace={false}
                            htmlType="button"
                            className="is-rebind"
                            disabled={blocked || !onRebind}
                            onClick={() => {
                              if (blocked || !activeTarget) return;
                              try {
                                if (
                                  !onRebind?.(
                                    annotation.id,
                                    activeTarget,
                                    activeTargets.length > 1 ? activeTargets : undefined
                                  )
                                )
                                  setError('批注未重新关联，请重试。');
                              } catch {
                                setError('批注未重新关联，请重试。');
                              }
                            }}
                            type="text"
                          >
                            {interfaceCopy('重新关联')}
                          </TextButton>
                        ) : (
                          <TextButton
                            autoInsertSpace={false}
                            htmlType="button"
                            aria-label={interfaceCopy('编辑批注：{{v0}}', {
                              v0: annotation.text.slice(0, 24)
                            })}
                            disabled={blocked || !onUpdate}
                            onClick={() =>
                              updatePanel({
                                mode: 'compose',
                                editingId: annotation.id,
                                text: annotation.text,
                                notice: undefined
                              })
                            }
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
                  disabled={blocked || !onAdd}
                  onClick={() =>
                    updatePanel({
                      mode: 'compose',
                      editingId: undefined,
                      text: '',
                      notice: undefined
                    })
                  }
                  type="text"
                >
                  <Plus size={13} aria-hidden />
                  {interfaceCopy('添加批注')}
                </TextButton>
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  className="office-annotation-ai-action"
                  disabled={blocked || current.length === 0 || !canReference}
                  onClick={() => {
                    if (blocked || !activeTarget || !canReference) return;
                    try {
                      referenceNotes(current);
                      close(false, true);
                    } catch {
                      setError('未能添加到对话，请重试。');
                    }
                  }}
                  type="text"
                >
                  <Sparkles size={13} aria-hidden />
                  {interfaceCopy('添加到对话')}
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
          aria-keyshortcuts={keyShortcuts}
          title={keyShortcuts ? interfaceCopy('添加批注 · Ctrl+Alt+M / ⌘+Option+A') : undefined}
          className={`office-inline-annotation${triggerNotes.length ? ' has-notes' : ''}${
            processing ? ' is-processing' : ''
          }${underReview ? ' is-review' : ''}`}
          aria-label={
            triggerNotes.length
              ? interfaceCopy('批注 {{v0}} {{v1}} 条{{v2}}', {
                  v0: target?.label,
                  v1: triggerNotes.length,
                  v2: underReview
                    ? interfaceCopy('，AI 修改待核对')
                    : processing
                      ? interfaceCopy('，AI 正在处理')
                      : ''
                })
              : targetGroup.length > 1
                ? interfaceCopy('给所选 {{v0}} 段添加批注', { v0: targetGroup.length })
                : interfaceCopy('给 {{v0}} 添加批注', { v0: target?.label })
          }
          type="text"
        >
          <MessageSquareText size={13} aria-hidden />
          <span>{triggerNotes.length || interfaceCopy('批注')}</span>
        </TextButton>
      )}
    </Popover>
  );
}
