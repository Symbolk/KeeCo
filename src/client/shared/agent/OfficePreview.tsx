import type { DocumentCollaborationState } from '@keeco/contracts';
import { Button, Popover } from '@keeco/components/basic';
import { Check, ChevronLeft, ChevronRight, FileSearch, Sparkles } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import {
  sameOfficeSelection,
  type OfficeModificationAnnotation,
  type OfficeReviewScope,
  type OfficeSelection
} from '../api/office';
import { createClientCorrelationToken } from '../api/idempotency';
import {
  OfficeDocumentEditor,
  officeProposalSummary,
  type OfficeProposalReviewActions,
  type OfficeProposalReviewState
} from './OfficeDocumentEditor';
import { OfficeProposalChanges, officeProposalChanges } from './OfficeProposalChanges';
import './OfficePreview.css';

export interface PreviewFile {
  attachmentId?: string;
  documentId?: string;
  name: string;
}
export interface OfficeAgentRequest {
  id: string;
  selection: OfficeSelection;
  annotations: OfficeModificationAnnotation[];
  references: { selection: OfficeSelection; annotations: OfficeModificationAnnotation[] }[];
}
export interface OfficeFocusRequest {
  id: string;
  selection: OfficeSelection;
}
export interface OfficeReviewAnnotationReference {
  selection: OfficeSelection;
  annotations: OfficeModificationAnnotation[];
}
export interface OfficeReviewDecisionScope {
  documentId: string;
  baseVersion: number;
  reviewScopes?: OfficeReviewScope[];
}
export interface OfficeReviewDecisionResult {
  resolved: number;
  retained: number;
}
interface SubmittedAnnotationSnapshot {
  id: string;
  selection: OfficeSelection;
  updatedAt: string;
}
interface WorkspaceValue {
  openOfficePreview: (file: PreviewFile) => void;
  docFile?: PreviewFile;
  resolvedDocumentId?: string;
  setResolvedDocumentId: (id: string | undefined) => void;
  previewVisible: boolean;
  closeDoc: () => void;
  canLeave: () => boolean;
  registerCloseGuard: (guard: (() => boolean) | undefined) => void;
  setSelection: (selection?: OfficeSelection) => void;
  selection?: OfficeSelection;
  requestAgentEdit: (
    selection: OfficeSelection,
    annotations?: OfficeModificationAnnotation[]
  ) => void;
  requestAgentEdits: (selections: OfficeSelection[]) => void;
  focusSelection: (selection: OfficeSelection) => void;
  focusRequest?: OfficeFocusRequest;
  collaborationId?: string;
  setCollaborationId: (collaborationId?: string) => void;
  annotations: OfficeModificationAnnotation[];
  collaborationState: DocumentCollaborationState;
  getCollaborationState: (documentId: string) => DocumentCollaborationState;
  restoreCollaborationState: (documentId: string, state: DocumentCollaborationState) => void;
  addAnnotation: (
    selection: OfficeSelection,
    text: string
  ) => OfficeModificationAnnotation | undefined;
  updateAnnotation: (id: string, text: string) => OfficeModificationAnnotation | undefined;
  rebindAnnotation: (
    id: string,
    selection: OfficeSelection
  ) => OfficeModificationAnnotation | undefined;
  deleteAnnotation: (id: string) => void;
  resolveAnnotations: (ids: string[]) => void;
  submittedAnnotationIds: string[];
  snapshotReviewAnnotations: (references: OfficeReviewAnnotationReference[]) => void;
  rollbackReviewAnnotations: (references: OfficeReviewAnnotationReference[]) => void;
  resolveSubmittedAnnotations: (scope: OfficeReviewDecisionScope) => OfficeReviewDecisionResult;
  discardSubmittedAnnotations: (scope: OfficeReviewDecisionScope) => OfficeReviewDecisionResult;
  agentRequest?: OfficeAgentRequest;
  clearAgentRequest: () => void;
  proposalReview?: OfficeProposalReviewState;
  setProposalReview: (state?: OfficeProposalReviewState) => void;
  registerProposalReviewActions: (actions?: OfficeProposalReviewActions) => void;
  confirmOfficeProposal: (proposalId: string) => Promise<boolean>;
  rejectOfficeProposal: (proposalId: string) => Promise<boolean>;
  focusOfficeProposal: (proposalId: string) => void;
  focusOfficeProposalChange: (proposalId: string, changeKey: string) => void;
}
export interface OfficePreviewResize {
  edge?: 'left' | 'right';
  width: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
  onReset: () => void;
}
const WorkspaceContext = createContext<WorkspaceValue | null>(null);
const DocumentReferenceContext = createContext<Readonly<Record<string, string>>>({});

/** Links known exports back to their working document within one collaboration.
 * It does not create another editor session or persist authority in the browser. */
export function OfficeDocumentReferenceProvider({
  documentsByAttachment,
  children
}: {
  documentsByAttachment: Readonly<Record<string, string>>;
  children: ReactNode;
}) {
  return (
    <DocumentReferenceContext.Provider value={documentsByAttachment}>
      {children}
    </DocumentReferenceContext.Provider>
  );
}
const annotationStoragePrefix = 'tlaic.office-modification-annotations.v1:';
const previewStoragePrefix = 'tlaic.office-preview.v1:';
const maxAnnotations = 100;
const maxAnnotationLength = 1000;
const emptyOfficeAnnotations: OfficeModificationAnnotation[] = [];
const noopOfficePreview = () => undefined;
const noopOfficeCollaborationId = () => undefined;
const noopOfficeClearAgentRequest = () => undefined;
const noopOfficeResolveAnnotations = () => undefined;
const noopOfficeSnapshotAnnotations = () => undefined;
const noopOfficeUpdateAnnotation = () => undefined;
const noopOfficeFocusSelection = () => undefined;

function annotationStorageKey(collaborationId: string): string {
  return `${annotationStoragePrefix}${collaborationId}`;
}

function previewStorageKey(collaborationId: string): string {
  return `${previewStoragePrefix}${collaborationId}`;
}

function validPreviewIdentity(value: string | undefined): value is string {
  return (
    typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 128
  );
}

function previewIdentity(file?: Pick<PreviewFile, 'attachmentId' | 'documentId'>): string {
  return file?.documentId?.trim() || file?.attachmentId?.trim() || '';
}

function validPreviewFile(value: unknown): value is PreviewFile {
  if (!value || typeof value !== 'object') return false;
  const file = value as Partial<PreviewFile>;
  return (
    (validPreviewIdentity(file.attachmentId) || validPreviewIdentity(file.documentId)) &&
    typeof file.name === 'string' &&
    file.name.trim() === file.name &&
    file.name.length > 0 &&
    file.name.length <= 1024
  );
}

function readPreviewFile(collaborationId: string): PreviewFile | undefined {
  try {
    const value = JSON.parse(
      window.localStorage.getItem(previewStorageKey(collaborationId)) || 'null'
    );
    return validPreviewFile(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function writePreviewFile(collaborationId: string | undefined, file?: PreviewFile) {
  if (!collaborationId) return;
  try {
    if (file) window.localStorage.setItem(previewStorageKey(collaborationId), JSON.stringify(file));
    else window.localStorage.removeItem(previewStorageKey(collaborationId));
  } catch {
    // Preview continuity is an enhancement. A full or disabled browser store
    // must never block opening, editing, or closing the active document.
  }
}

function validAnnotation(value: unknown): value is OfficeModificationAnnotation {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<OfficeModificationAnnotation>;
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    item.id.length <= 128 &&
    typeof item.text === 'string' &&
    item.text.trim() === item.text &&
    item.text.length > 0 &&
    item.text.length <= maxAnnotationLength &&
    (item.status === 'open' || item.status === 'resolved') &&
    typeof item.createdAt === 'string' &&
    typeof item.updatedAt === 'string' &&
    Boolean(item.selection) &&
    typeof item.selection?.documentId === 'string' &&
    typeof item.selection?.version === 'number' &&
    typeof item.selection?.digest === 'string' &&
    typeof item.selection?.format === 'string' &&
    typeof item.selection?.name === 'string' &&
    typeof item.selection?.label === 'string'
  );
}

function readAnnotations(collaborationId: string): OfficeModificationAnnotation[] {
  try {
    const value = JSON.parse(
      window.localStorage.getItem(annotationStorageKey(collaborationId)) || '[]'
    );
    return Array.isArray(value) ? value.filter(validAnnotation).slice(0, maxAnnotations) : [];
  } catch {
    return [];
  }
}

function writeAnnotations(
  collaborationId: string | undefined,
  annotations: OfficeModificationAnnotation[]
) {
  if (!collaborationId) return;
  try {
    window.localStorage.setItem(
      annotationStorageKey(collaborationId),
      JSON.stringify(annotations.slice(0, maxAnnotations))
    );
  } catch {
    // A full or disabled browser store must not break document editing. The
    // in-memory annotation remains available for the active collaboration.
  }
}

function submittedAnnotationMatchesDecision(
  snapshot: SubmittedAnnotationSnapshot,
  scope: OfficeReviewDecisionScope
): boolean {
  if (
    snapshot.selection.documentId !== scope.documentId ||
    snapshot.selection.version !== scope.baseVersion
  )
    return false;
  if (!scope.reviewScopes?.length) return true;
  return scope.reviewScopes.some(
    (reviewScope) =>
      sameOfficeSelection(snapshot.selection, reviewScope) &&
      (reviewScope.reviewAnnotations === undefined ||
        reviewScope.reviewAnnotations.some(
          (annotation) =>
            annotation.id === snapshot.id && annotation.updatedAt === snapshot.updatedAt
        ))
  );
}

/** One document workspace for the whole conversation. Switching attachments
 * respects unsaved human edits; it never creates an independent editor state. */
export function OfficePreviewProvider({ children }: { children: ReactNode }) {
  const [file, setFile] = useState<PreviewFile>();
  const [resolvedDocumentId, setResolvedDocumentId] = useState<string>();
  const [previewVisible, setPreviewVisible] = useState(false);
  const [selection, setSelection] = useState<OfficeSelection>();
  const [agentRequest, setAgentRequest] = useState<OfficeAgentRequest>();
  const [focusRequest, setFocusRequest] = useState<OfficeFocusRequest>();
  const [collaborationId, setActiveCollaborationId] = useState<string>();
  const [annotations, setAnnotations] = useState<OfficeModificationAnnotation[]>([]);
  const [submittedAnnotationsRevision, setSubmittedAnnotationsRevision] = useState(0);
  const [proposalReview, setProposalReview] = useState<OfficeProposalReviewState>();
  const closeGuard = useRef<(() => boolean) | undefined>(undefined);
  const proposalReviewActions = useRef<OfficeProposalReviewActions | undefined>(undefined);
  const submittedAnnotations = useRef(new Map<string, SubmittedAnnotationSnapshot>());
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const fileRef = useRef(file);
  const collaborationIdRef = useRef(collaborationId);
  fileRef.current = file;
  collaborationIdRef.current = collaborationId;
  const openOfficePreview = useCallback((next: PreviewFile) => {
    if (previewIdentity(next) && previewIdentity(next) === previewIdentity(fileRef.current)) {
      setPreviewVisible(true);
      writePreviewFile(collaborationIdRef.current, next);
      return true;
    }
    if (closeGuard.current && !closeGuard.current()) return false;
    setSelection(undefined);
    setFocusRequest(undefined);
    setProposalReview(undefined);
    setResolvedDocumentId(next.documentId);
    setFile(next);
    setPreviewVisible(true);
    writePreviewFile(collaborationIdRef.current, next);
    return true;
  }, []);
  const closeDoc = useCallback(() => {
    // Keep the live document session mounted so a pending local proposal stays
    // actionable from the conversation after the document pane is closed.
    setPreviewVisible(false);
    setSelection(undefined);
    setFocusRequest(undefined);
    writePreviewFile(collaborationIdRef.current);
  }, []);
  const registerCloseGuard = useCallback((guard: (() => boolean) | undefined) => {
    closeGuard.current = guard;
  }, []);
  const setCollaborationId = useCallback((next?: string) => {
    const normalized = next?.trim();
    if (normalized === collaborationIdRef.current) return;
    collaborationIdRef.current = normalized || undefined;
    setActiveCollaborationId(normalized || undefined);
    setAnnotations(normalized ? readAnnotations(normalized) : []);
    const restoredFile = normalized ? readPreviewFile(normalized) : undefined;
    setResolvedDocumentId(restoredFile?.documentId);
    setFile(restoredFile);
    setPreviewVisible(Boolean(restoredFile));
    setProposalReview(undefined);
    proposalReviewActions.current = undefined;
    setSelection(undefined);
    setAgentRequest(undefined);
    setFocusRequest(undefined);
    submittedAnnotations.current.clear();
    setSubmittedAnnotationsRevision((value) => value + 1);
  }, []);
  const updateAnnotations = useCallback(
    (change: (current: OfficeModificationAnnotation[]) => OfficeModificationAnnotation[]) => {
      setAnnotations((current) => {
        const next = change(current).slice(0, maxAnnotations);
        writeAnnotations(collaborationId, next);
        return next;
      });
    },
    [collaborationId]
  );
  const addAnnotation = useCallback(
    (target: OfficeSelection, rawText: string) => {
      const text = rawText.trim().slice(0, maxAnnotationLength);
      if (!collaborationId || !text) return;
      const now = new Date().toISOString();
      const created: OfficeModificationAnnotation = {
        id: createClientCorrelationToken(),
        selection: target,
        text,
        status: 'open',
        createdAt: now,
        updatedAt: now
      };
      updateAnnotations((current) => [...current, created]);
      return created;
    },
    [collaborationId, updateAnnotations]
  );
  const updateAnnotation = useCallback(
    (id: string, rawText: string) => {
      const text = rawText.trim().slice(0, maxAnnotationLength);
      if (!text) return;
      const existing = annotations.find((item) => item.id === id);
      if (!existing) return;
      const updated: OfficeModificationAnnotation = {
        ...existing,
        text,
        status: 'open',
        updatedAt: new Date().toISOString()
      };
      updateAnnotations((current) => current.map((item) => (item.id === id ? updated : item)));
      return updated;
    },
    [annotations, updateAnnotations]
  );
  const rebindAnnotation = useCallback(
    (id: string, target: OfficeSelection) => {
      const existing = annotations.find((item) => item.id === id);
      if (!existing) return;
      const updated: OfficeModificationAnnotation = {
        ...existing,
        selection: target,
        status: 'open',
        updatedAt: new Date().toISOString(),
        resolvedAt: undefined
      };
      updateAnnotations((current) => current.map((item) => (item.id === id ? updated : item)));
      return updated;
    },
    [annotations, updateAnnotations]
  );
  const deleteAnnotation = useCallback(
    (id: string) => updateAnnotations((current) => current.filter((item) => item.id !== id)),
    [updateAnnotations]
  );
  const resolveAnnotations = useCallback(
    (ids: string[]) => {
      const selected = new Set(ids);
      const now = new Date().toISOString();
      updateAnnotations((current) =>
        current.map((item) =>
          selected.has(item.id)
            ? { ...item, status: 'resolved', updatedAt: now, resolvedAt: now }
            : item
        )
      );
      let changed = false;
      for (const id of selected) changed = submittedAnnotations.current.delete(id) || changed;
      if (changed) setSubmittedAnnotationsRevision((value) => value + 1);
    },
    [updateAnnotations]
  );
  const requestAgentEdit = useCallback(
    (target: OfficeSelection, explicitAnnotations?: OfficeModificationAnnotation[]) => {
      const matching = (explicitAnnotations ?? annotations).filter(
        (item) => item.status === 'open' && sameOfficeSelection(item.selection, target)
      );
      setAgentRequest({
        id: createClientCorrelationToken(),
        selection: target,
        annotations: matching,
        references: [{ selection: target, annotations: matching }]
      });
    },
    [annotations]
  );
  const requestAgentEdits = useCallback(
    (targets: OfficeSelection[]) => {
      if (!targets.length) return;
      const references = targets.map((selection) => ({
        selection,
        annotations: annotations.filter(
          (item) => item.status === 'open' && sameOfficeSelection(item.selection, selection)
        )
      }));
      setAgentRequest({
        id: createClientCorrelationToken(),
        selection: references[0]!.selection,
        annotations: references[0]!.annotations,
        references
      });
    },
    [annotations]
  );
  const focusSelection = useCallback(
    (target: OfficeSelection) => {
      const current = fileRef.current;
      const sameDocument =
        current?.documentId === target.documentId ||
        (Boolean(target.attachmentId) && current?.attachmentId === target.attachmentId);
      const source =
        sameDocument && current ? current : { documentId: target.documentId, name: target.name };
      if (openOfficePreview(source)) {
        setFocusRequest({ id: createClientCorrelationToken(), selection: target });
      }
    },
    [openOfficePreview]
  );
  const snapshotReviewAnnotations = useCallback((references: OfficeReviewAnnotationReference[]) => {
    let changed = false;
    for (const reference of references) {
      for (const item of reference.annotations) {
        if (item.status !== 'open' || !sameOfficeSelection(item.selection, reference.selection))
          continue;
        submittedAnnotations.current.set(item.id, {
          id: item.id,
          selection: item.selection,
          updatedAt: item.updatedAt
        });
        changed = true;
      }
    }
    if (changed) setSubmittedAnnotationsRevision((value) => value + 1);
  }, []);
  const rollbackReviewAnnotations = useCallback((references: OfficeReviewAnnotationReference[]) => {
    let changed = false;
    for (const reference of references) {
      for (const annotation of reference.annotations) {
        const snapshot = submittedAnnotations.current.get(annotation.id);
        if (
          snapshot?.updatedAt === annotation.updatedAt &&
          sameOfficeSelection(snapshot.selection, annotation.selection)
        )
          changed = submittedAnnotations.current.delete(annotation.id) || changed;
      }
    }
    if (changed) setSubmittedAnnotationsRevision((value) => value + 1);
  }, []);
  const resolveSubmittedAnnotations = useCallback(
    (scope: OfficeReviewDecisionScope): OfficeReviewDecisionResult => {
      const matched = [...submittedAnnotations.current.values()].filter((snapshot) =>
        submittedAnnotationMatchesDecision(snapshot, scope)
      );
      const current = new Map(annotations.map((annotation) => [annotation.id, annotation]));
      // Legacy proposals have no sealed provenance. They can still be accepted,
      // but comments stay open rather than being attributed to the wrong edit.
      const resolvable = scope.reviewScopes?.length
        ? matched.filter((snapshot) => {
            const annotation = current.get(snapshot.id);
            return (
              annotation?.status === 'open' &&
              annotation.updatedAt === snapshot.updatedAt &&
              sameOfficeSelection(annotation.selection, snapshot.selection)
            );
          })
        : [];
      const resolvedIds = new Set(resolvable.map((snapshot) => snapshot.id));
      if (resolvedIds.size) {
        const now = new Date().toISOString();
        updateAnnotations((items) =>
          items.map((item) =>
            resolvedIds.has(item.id)
              ? { ...item, status: 'resolved', updatedAt: now, resolvedAt: now }
              : item
          )
        );
      }
      for (const snapshot of matched) submittedAnnotations.current.delete(snapshot.id);
      if (matched.length) setSubmittedAnnotationsRevision((value) => value + 1);
      return {
        resolved: resolvedIds.size,
        retained: matched.filter((snapshot) => {
          const annotation = current.get(snapshot.id);
          return annotation?.status === 'open' && !resolvedIds.has(snapshot.id);
        }).length
      };
    },
    [annotations, updateAnnotations]
  );
  const discardSubmittedAnnotations = useCallback(
    (scope: OfficeReviewDecisionScope): OfficeReviewDecisionResult => {
      const matched = [...submittedAnnotations.current.values()].filter((snapshot) =>
        submittedAnnotationMatchesDecision(snapshot, scope)
      );
      const current = new Map(annotations.map((annotation) => [annotation.id, annotation]));
      for (const snapshot of matched) submittedAnnotations.current.delete(snapshot.id);
      if (matched.length) setSubmittedAnnotationsRevision((value) => value + 1);
      return {
        resolved: 0,
        retained: matched.filter((snapshot) => current.get(snapshot.id)?.status === 'open').length
      };
    },
    [annotations]
  );
  const submittedAnnotationIds = useMemo(
    () =>
      [...submittedAnnotations.current.values()].flatMap((snapshot) => {
        const annotation = annotations.find((item) => item.id === snapshot.id);
        return annotation?.status === 'open' &&
          annotation.updatedAt === snapshot.updatedAt &&
          sameOfficeSelection(annotation.selection, snapshot.selection)
          ? [snapshot.id]
          : [];
      }),
    [annotations, submittedAnnotationsRevision]
  );
  const clearAgentRequest = useCallback(() => setAgentRequest(undefined), []);
  const registerProposalReviewActions = useCallback((actions?: OfficeProposalReviewActions) => {
    proposalReviewActions.current = actions;
  }, []);
  const confirmOfficeProposal = useCallback(
    (proposalId: string) =>
      proposalReviewActions.current?.confirm(proposalId) ?? Promise.resolve(false),
    []
  );
  const rejectOfficeProposal = useCallback(
    (proposalId: string) =>
      proposalReviewActions.current?.reject(proposalId) ?? Promise.resolve(false),
    []
  );
  const focusOfficeProposal = useCallback((proposalId: string) => {
    const currentFile = fileRef.current;
    if (currentFile) {
      setPreviewVisible(true);
      writePreviewFile(collaborationIdRef.current, currentFile);
    }
    proposalReviewActions.current?.focus(proposalId);
  }, []);
  const focusOfficeProposalChange = useCallback((proposalId: string, changeKey: string) => {
    const currentFile = fileRef.current;
    if (currentFile) {
      setPreviewVisible(true);
      writePreviewFile(collaborationIdRef.current, currentFile);
    }
    proposalReviewActions.current?.navigate(proposalId, changeKey);
  }, []);
  const getCollaborationState = useCallback(
    (documentId: string): DocumentCollaborationState => ({
      annotations: annotationsRef.current.filter(
        (annotation) => annotation.selection.documentId === documentId
      ),
      submitted: [...submittedAnnotations.current.values()].filter(
        (snapshot) => snapshot.selection.documentId === documentId
      )
    }),
    []
  );
  const restoreCollaborationState = useCallback(
    (documentId: string, state: DocumentCollaborationState) => {
      updateAnnotations((current) => [
        ...current.filter((annotation) => annotation.selection.documentId !== documentId),
        ...state.annotations
      ]);
      for (const [id, snapshot] of submittedAnnotations.current) {
        if (snapshot.selection.documentId === documentId) submittedAnnotations.current.delete(id);
      }
      for (const snapshot of state.submitted)
        submittedAnnotations.current.set(snapshot.id, snapshot);
      setSubmittedAnnotationsRevision((value) => value + 1);
    },
    [updateAnnotations]
  );
  const collaborationState = useMemo(
    (): DocumentCollaborationState => ({
      annotations,
      submitted: [...submittedAnnotations.current.values()]
    }),
    [annotations, submittedAnnotationsRevision]
  );
  const canLeave = useCallback(() => closeGuard.current?.() ?? true, []);
  const value = useMemo<WorkspaceValue>(
    () => ({
      openOfficePreview,
      docFile: file,
      resolvedDocumentId,
      setResolvedDocumentId,
      previewVisible,
      closeDoc,
      canLeave,
      registerCloseGuard,
      setSelection,
      selection,
      requestAgentEdit,
      requestAgentEdits,
      focusSelection,
      focusRequest,
      collaborationId,
      setCollaborationId,
      annotations,
      collaborationState,
      getCollaborationState,
      restoreCollaborationState,
      addAnnotation,
      updateAnnotation,
      rebindAnnotation,
      deleteAnnotation,
      resolveAnnotations,
      submittedAnnotationIds,
      snapshotReviewAnnotations,
      rollbackReviewAnnotations,
      resolveSubmittedAnnotations,
      discardSubmittedAnnotations,
      agentRequest,
      clearAgentRequest,
      proposalReview,
      setProposalReview,
      registerProposalReviewActions,
      confirmOfficeProposal,
      rejectOfficeProposal,
      focusOfficeProposal,
      focusOfficeProposalChange
    }),
    [
      openOfficePreview,
      file,
      resolvedDocumentId,
      previewVisible,
      closeDoc,
      canLeave,
      registerCloseGuard,
      selection,
      requestAgentEdit,
      requestAgentEdits,
      focusSelection,
      focusRequest,
      collaborationId,
      setCollaborationId,
      annotations,
      collaborationState,
      getCollaborationState,
      restoreCollaborationState,
      addAnnotation,
      updateAnnotation,
      rebindAnnotation,
      deleteAnnotation,
      resolveAnnotations,
      submittedAnnotationIds,
      snapshotReviewAnnotations,
      rollbackReviewAnnotations,
      resolveSubmittedAnnotations,
      discardSubmittedAnnotations,
      agentRequest,
      clearAgentRequest,
      proposalReview,
      registerProposalReviewActions,
      confirmOfficeProposal,
      rejectOfficeProposal,
      focusOfficeProposal,
      focusOfficeProposalChange
    ]
  );
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/** The parent grid owns the split. No component floats over the conversation. */
export function OfficePreviewDock({
  resize,
  agentEditing = true
}: {
  resize?: OfficePreviewResize;
  agentEditing?: boolean;
}) {
  const workspace = useContext(WorkspaceContext);
  const drag = useRef<{ x: number; width: number } | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  if (!workspace?.docFile) return null;
  return (
    <aside
      className={`office-preview-dock${dragging ? ' is-resizing' : ''}`}
      aria-label="文档工作区"
      hidden={!workspace.previewVisible}
    >
      {resize ? (
        <div
          className="office-preview-resizer"
          data-edge={resize.edge}
          role="separator"
          tabIndex={0}
          aria-label="调整文档预览宽度"
          aria-orientation="vertical"
          aria-valuenow={resize.width}
          aria-valuemin={resize.min}
          aria-valuemax={resize.max}
          title="拖动调整宽度；双击恢复默认布局"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            drag.current = { x: event.clientX, width: resize.width };
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
          }}
          onPointerMove={(event) => {
            if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
            resize.onResize(
              Math.max(
                resize.min,
                Math.min(
                  resize.max,
                  drag.current.width +
                    (event.clientX - drag.current.x) * (resize.edge === 'left' ? -1 : 1)
                )
              )
            );
          }}
          onPointerUp={(event) => {
            drag.current = undefined;
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
            setDragging(false);
          }}
          onLostPointerCapture={() => {
            drag.current = undefined;
            setDragging(false);
          }}
          onPointerCancel={() => {
            drag.current = undefined;
            setDragging(false);
          }}
          onDoubleClick={resize.onReset}
          onKeyDown={(event) => {
            const step = (event.shiftKey ? 80 : 24) * (resize.edge === 'left' ? -1 : 1);
            const next =
              event.key === 'ArrowRight'
                ? resize.width + step
                : event.key === 'ArrowLeft'
                  ? resize.width - step
                  : event.key === 'Home'
                    ? resize.min
                    : event.key === 'End'
                      ? resize.max
                      : undefined;
            if (next === undefined) return;
            event.preventDefault();
            resize.onResize(Math.max(resize.min, Math.min(resize.max, next)));
          }}
        />
      ) : null}
      <OfficePreviewSurface
        key={previewIdentity(workspace.docFile)}
        {...workspace.docFile}
        agentEditing={agentEditing}
        onClose={workspace.closeDoc}
        docked
      />
    </aside>
  );
}

export function useOfficePreview() {
  const workspace = useContext(WorkspaceContext);
  const documentReferences = useContext(DocumentReferenceContext);
  const open = workspace?.openOfficePreview ?? noopOfficePreview;
  const openOfficePreview = useCallback(
    (source: PreviewFile) => {
      const documentId =
        source.documentId ||
        (source.attachmentId && Object.hasOwn(documentReferences, source.attachmentId)
          ? documentReferences[source.attachmentId]
          : undefined);
      open(documentId ? { ...source, documentId, attachmentId: undefined } : source);
    },
    [documentReferences, open]
  );
  return {
    openOfficePreview,
    closeOfficePreview: workspace?.closeDoc ?? noopOfficePreview,
    officePreviewOpen: Boolean(workspace?.docFile && workspace.previewVisible),
    officeSelection: workspace?.selection,
    officeFile: workspace?.docFile,
    officeDocumentId: workspace?.resolvedDocumentId,
    officeWorkspaceAvailable: Boolean(workspace),
    canLeaveOfficeDocument: workspace?.canLeave,
    officeCollaborationKey: workspace?.collaborationId,
    officeCollaborationState: workspace?.collaborationState,
    getOfficeCollaborationState: workspace?.getCollaborationState,
    restoreOfficeCollaborationState: workspace?.restoreCollaborationState,
    officeAgentRequest: workspace?.agentRequest,
    clearOfficeAgentRequest: workspace?.clearAgentRequest ?? noopOfficeClearAgentRequest,
    officeModificationAnnotations: workspace?.annotations ?? emptyOfficeAnnotations,
    setOfficeCollaborationId: workspace?.setCollaborationId ?? noopOfficeCollaborationId,
    resolveOfficeModificationAnnotations:
      workspace?.resolveAnnotations ?? noopOfficeResolveAnnotations,
    snapshotOfficeReviewAnnotations:
      workspace?.snapshotReviewAnnotations ?? noopOfficeSnapshotAnnotations,
    rollbackOfficeReviewAnnotations:
      workspace?.rollbackReviewAnnotations ?? noopOfficeSnapshotAnnotations,
    updateOfficeModificationAnnotation: workspace?.updateAnnotation ?? noopOfficeUpdateAnnotation,
    focusOfficeSelection: workspace?.focusSelection ?? noopOfficeFocusSelection,
    officeProposalReview: workspace?.proposalReview
  };
}

/** Conversation-owned decision surface for sealed, local AI proposals. The
 * document canvas remains the locator; accepting and rejecting never depends
 * on that pane being open. */
export function useOfficeProposalReviewIndex(review?: OfficeProposalReviewState, scopeKey = '') {
  const proposals = review?.proposals ?? [];
  const [active, setActive] = useState<{
    scopeKey: string;
    documentId: string;
    proposalId: string;
    index: number;
  }>();
  const sameDocument = Boolean(
    active && review && active.scopeKey === scopeKey && active.documentId === review.documentId
  );
  const activeIndex = sameDocument
    ? proposals.findIndex((item) => item.proposalId === active?.proposalId)
    : -1;
  useEffect(() => {
    if (sameDocument && active && activeIndex >= 0 && active.index !== activeIndex) {
      setActive({ ...active, index: activeIndex });
    }
  }, [active, activeIndex, sameDocument]);
  const index =
    activeIndex >= 0
      ? activeIndex
      : Math.min(sameDocument ? (active?.index ?? 0) : 0, Math.max(0, proposals.length - 1));
  const selectProposal = (nextIndex: number) => {
    const next = proposals[nextIndex];
    if (review && next) {
      setActive({
        scopeKey,
        documentId: review.documentId,
        proposalId: next.proposalId,
        index: nextIndex
      });
    }
  };
  return { index, selectProposal };
}

export function OfficeConversationReview() {
  const workspace = useContext(WorkspaceContext);
  const review = workspace?.proposalReview;
  const proposals = review?.proposals ?? [];
  const { index, selectProposal } = useOfficeProposalReviewIndex(
    review,
    workspace?.collaborationId
  );
  if (!workspace || !review || (!proposals.length && !review.decision)) return null;
  const proposal = proposals[index];
  if (!proposal) {
    return (
      <section className="office-conversation-review is-decision" aria-label="AI 修改核对">
        <Check size={15} aria-hidden />
        <span role="status" aria-label="提案处理结果">
          {review.decision}
        </span>
      </section>
    );
  }
  const stale = proposal.baseVersion !== review.version;
  const changeCount =
    !stale && proposal.candidate
      ? officeProposalChanges(review.before, proposal.candidate).length
      : 0;
  const disabled = review.dirty || review.locked;
  return (
    <section
      className={`office-conversation-review${stale ? ' is-stale' : ''}`}
      aria-label="AI 修改核对"
      aria-live="polite"
    >
      <span className="office-conversation-review-icon" aria-hidden>
        <Sparkles size={15} />
      </span>
      <span className="office-conversation-review-copy">
        <strong>{stale ? 'AI 修改已过期' : '局部修改待核对'}</strong>
        <small title={officeProposalSummary(proposal)}>
          {workspace.docFile?.name} · {officeProposalSummary(proposal)}
        </small>
      </span>
      {proposals.length > 1 ? (
        <span
          className="office-conversation-review-pagination"
          aria-label={`第 ${index + 1} 个，共 ${proposals.length} 个提案`}
        >
          <Button
            type="text"
            size="small"
            aria-label="上一个待核对修改"
            disabled={index === 0 || Boolean(review.busy)}
            onClick={() => selectProposal(Math.max(0, index - 1))}
            icon={<ChevronLeft size={14} />}
          />
          <small>
            {index + 1}/{proposals.length}
          </small>
          <Button
            type="text"
            size="small"
            aria-label="下一个待核对修改"
            disabled={index === proposals.length - 1 || Boolean(review.busy)}
            onClick={() => selectProposal(Math.min(proposals.length - 1, index + 1))}
            icon={<ChevronRight size={14} />}
          />
        </span>
      ) : null}
      <span className="office-conversation-review-tools">
        <Button
          type="text"
          size="small"
          onClick={() => workspace.focusOfficeProposal(proposal.proposalId)}
          icon={<FileSearch size={14} />}
        >
          在文档中查看
        </Button>
        <Popover
          trigger="click"
          placement="top"
          destroyOnHidden
          classNames={{ root: 'office-float-overlay office-ppt-proposal-popover' }}
          title="修改详情"
          content={
            <section aria-label="提案修改详情">
              <OfficeProposalChanges
                before={review.before}
                after={proposal.candidate}
                stale={stale}
                onNavigate={(key) => workspace.focusOfficeProposalChange(proposal.proposalId, key)}
              />
            </section>
          }
        >
          <Button type="text" size="small">
            {stale ? '查看候选内容' : changeCount ? `${changeCount} 处改动` : '查看改动'}
          </Button>
        </Popover>
      </span>
      <span className="office-conversation-review-actions">
        <Button
          size="small"
          disabled={disabled}
          loading={review.busy === 'reject'}
          onClick={() => void workspace.rejectOfficeProposal(proposal.proposalId)}
        >
          {stale ? '移除' : '不采用'}
        </Button>
        {!stale ? (
          <Button
            size="small"
            type="primary"
            disabled={disabled}
            loading={review.busy === 'confirm'}
            onClick={() => void workspace.confirmOfficeProposal(proposal.proposalId)}
            icon={<Check size={14} />}
          >
            采纳
          </Button>
        ) : null}
      </span>
      {review.decision ? (
        <span
          className="office-conversation-review-decision"
          role="status"
          aria-label="提案处理结果"
        >
          {review.decision}
        </span>
      ) : null}
    </section>
  );
}

export function OfficePreviewSurface({
  agentEditing = true,
  registerCloseGuard,
  ...props
}: PreviewFile & {
  onLoadFailure?: (message: string) => void;
  onClose: () => void;
  docked?: boolean;
  agentEditing?: boolean;
  registerCloseGuard?: (guard: (() => boolean) | undefined) => void;
}) {
  const workspace = useContext(WorkspaceContext);
  return (
    <OfficeDocumentEditor
      {...props}
      hideVersionInfo={Boolean(workspace)}
      onDocumentReady={workspace?.setResolvedDocumentId}
      onSelection={workspace?.setSelection}
      onRequestAgentEdit={agentEditing ? workspace?.requestAgentEdit : undefined}
      onRequestAgentEdits={agentEditing ? workspace?.requestAgentEdits : undefined}
      focusRequest={workspace?.focusRequest}
      collaborationId={workspace?.collaborationId}
      annotations={workspace?.annotations}
      submittedAnnotationIds={workspace?.submittedAnnotationIds}
      onAddModificationAnnotation={agentEditing ? workspace?.addAnnotation : undefined}
      onUpdateModificationAnnotation={agentEditing ? workspace?.updateAnnotation : undefined}
      onRebindModificationAnnotation={agentEditing ? workspace?.rebindAnnotation : undefined}
      onDeleteModificationAnnotation={agentEditing ? workspace?.deleteAnnotation : undefined}
      onConfirmModificationAnnotations={workspace?.resolveSubmittedAnnotations}
      onRejectModificationAnnotations={workspace?.discardSubmittedAnnotations}
      externalProposalReview={agentEditing && Boolean(workspace)}
      onProposalReviewStateChange={workspace?.setProposalReview}
      registerProposalReviewActions={workspace?.registerProposalReviewActions}
      registerCloseGuard={registerCloseGuard ?? workspace?.registerCloseGuard}
    />
  );
}
