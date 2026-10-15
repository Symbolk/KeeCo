import { Disclosure } from '@keeco/components/basic/Disclosure';
import type { SessionDocumentReference } from '@keeco/contracts';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import {
  Alert,
  App,
  Button,
  Dropdown,
  Input,
  Modal,
  Popover,
  Select as AntSelect,
  Space,
  Spin
} from '@keeco/components/basic';
import {
  Check,
  ChevronDown,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileDown,
  FileSpreadsheet,
  FileText,
  History,
  ListTree,
  MessageSquarePlus,
  PanelLeft,
  Pencil,
  Play,
  Presentation,
  RefreshCw,
  Save,
  Sparkles,
  X
} from 'lucide-react';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties
} from 'react';
import { FileTabActions } from './FileTabActions';
import { useFileEditingState } from './FileEditingState';
import { createClientCorrelationToken } from '../api/idempotency';
import {
  downloadOfficeAttachment,
  isSourceDocumentFormat,
  resolveOfficeDocumentFormat,
  sameOfficeSelection,
  type DocumentFormat,
  type OfficeElement,
  type OfficeInspectResult,
  type OfficeModificationAnnotation,
  type OfficePdfExportOptions,
  type OfficeProposalSummary,
  type OfficeReviewScope,
  type OfficeSelection
} from '../api/office';
import { OfficeDocumentHistory } from './OfficeDocumentHistory';
import './OfficeEditor.css';
import { officeLatestGenerationPage, officeVisibleSlides } from './officeGeneration';
import { fontSubstitutionCommands } from './officeFontSubstitution';
import { OfficeGenerationProgress } from './OfficeGenerationProgress';
import type { OfficeInlineProposal } from './OfficeInlineProposalReview';
import { OfficeOutlineEditor } from './OfficeOutlineEditor';
import { OfficePptEditor } from './OfficePptEditor';
import {
  OfficeProposalChanges,
  officeProposalChanges,
  officeProposalChangeTarget,
  sourceProposalPatches
} from './OfficeProposalChanges';
import { SlideShow as OfficeSlideShow } from '@keeco/components/advanced/SlideShow';
import { createOfficeSlideRenderer, OfficeSlideThumbnails } from './OfficeSlideThumbnails';
import { OfficeSourceEditor } from './OfficeSourceEditor';
import { OfficeSheetEditor, OfficeTextEditor } from './OfficeStructuredEditors';
import './OfficeSuite.css';
import { OfficeSuiteToolbar } from './OfficeSuiteToolbar';
import { wordParagraphLabel } from '@keeco/components/advanced/OfficeWordText';
import { useOfficeSession, type OfficeSource } from './useOfficeSession';
import type { OfficeRequestPreparer } from './officeRequestPreparation';

const OfficePdfEditor = lazy(() => import('./OfficePdfEditor'));

function officeElementLabel(element: OfficeElement): string {
  if (/title/i.test(element.name)) return '标题';
  if (/(body|content|text)/i.test(element.name)) return '正文';
  if (element.kind === 'picture') return '图片';
  if (element.kind === 'table') return '表格';
  if (element.kind === 'chart') return '图表';
  return element.name;
}

export function officeProposalSummary(proposal: OfficeProposalSummary): string {
  if (proposal.candidate?.summary?.trim()) return proposal.candidate.summary.trim();
  const sourceCount = sourceProposalPatches(proposal.candidate).length;
  if (sourceCount) return `${sourceCount} 处原文修改`;
  const slideCount = proposal.candidate?.slides?.length ?? 0;
  return slideCount ? `${slideCount} 页候选内容` : '修改内容待核对';
}

function OfficePptProposalReview({
  proposal,
  before,
  currentVersion,
  index,
  total,
  dirty,
  locked,
  busy,
  changeCount,
  expanded,
  onExpandedChange,
  onPrevious,
  onNext,
  onNavigateChange,
  onConfirm,
  onReject
}: {
  proposal: OfficeProposalSummary;
  before?: OfficeInspectResult;
  currentVersion: number;
  index: number;
  total: number;
  dirty: boolean;
  locked: boolean;
  busy: string;
  changeCount: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onPrevious: () => void;
  onNext: () => void;
  onNavigateChange: (key: string) => void;
  onConfirm: () => void;
  onReject: () => void;
}) {
  const stale = proposal.baseVersion !== currentVersion;
  return (
    <section
      className={`office-ppt-proposal-review${expanded ? ' is-expanded' : ''}${stale ? ' is-stale' : ''}`}
      aria-label="待确认提案"
      aria-live="polite"
    >
      {!expanded ? (
        <ControlButton
          htmlType="button"
          className="office-ppt-proposal-peek"
          aria-label="核对 AI 修改"
          onClick={() => onExpandedChange(true)}
        >
          <span className="office-ppt-proposal-icon" aria-hidden>
            <Sparkles size={15} />
          </span>
          <span className="office-ppt-proposal-copy">
            <strong>{stale ? 'AI 修改已过期' : 'AI 修改待确认'}</strong>
            <small>
              {dirty
                ? '先保存或撤销当前修改'
                : stale
                  ? '查看候选内容'
                  : changeCount
                    ? `${changeCount} 处变化`
                    : '点击核对修改'}
            </small>
          </span>
          <ChevronUp size={14} aria-hidden />
        </ControlButton>
      ) : (
        <>
          <ControlButton
            htmlType="button"
            className="office-ppt-proposal-collapse"
            aria-label="收起 AI 修改核对"
            onClick={() => onExpandedChange(false)}
          >
            <span className="office-ppt-proposal-icon" aria-hidden>
              <Sparkles size={15} />
            </span>
            <ChevronDown size={13} aria-hidden />
          </ControlButton>
          <span className="office-ppt-proposal-copy">
            <strong>{stale ? '提案已过期' : 'AI 修改待确认'}</strong>
            <small title={dirty ? '先保存或撤销当前修改' : officeProposalSummary(proposal)}>
              {dirty ? '先保存或撤销当前修改' : officeProposalSummary(proposal)}
            </small>
          </span>
        </>
      )}
      {expanded && total > 1 ? (
        <span
          className="office-ppt-proposal-pagination"
          aria-label={`第 ${index + 1} 个，共 ${total} 个提案`}
        >
          <Button
            type="text"
            size="small"
            aria-label="上一个待确认提案"
            disabled={index === 0 || Boolean(busy)}
            onClick={onPrevious}
            icon={<ChevronLeft size={14} />}
          />
          <small>
            {index + 1}/{total}
          </small>
          <Button
            type="text"
            size="small"
            aria-label="下一个待确认提案"
            disabled={index === total - 1 || Boolean(busy)}
            onClick={onNext}
            icon={<ChevronRight size={14} />}
          />
        </span>
      ) : null}
      {expanded ? (
        <Popover
          trigger="click"
          placement="top"
          destroyOnHidden
          classNames={{ root: 'office-float-overlay office-ppt-proposal-popover' }}
          title="修改详情"
          content={
            <section aria-label="提案修改详情">
              <OfficeProposalChanges
                before={before}
                after={proposal.candidate}
                stale={stale}
                onNavigate={onNavigateChange}
              />
            </section>
          }
        >
          <Button type="text" size="small" className="office-ppt-proposal-detail">
            {stale ? '查看候选内容' : changeCount ? `查看 ${changeCount} 处修改` : '查看修改'}
          </Button>
        </Popover>
      ) : null}
      {expanded ? (
        <span className="office-ppt-proposal-actions">
          <Button
            size="small"
            disabled={locked || dirty}
            loading={busy === 'reject'}
            danger={stale}
            onClick={onReject}
          >
            {stale ? '移除' : '不采用'}
          </Button>
          {!stale ? (
            <Button
              size="small"
              type="primary"
              disabled={locked || dirty}
              loading={busy === 'confirm'}
              onClick={onConfirm}
              icon={<Check size={14} />}
            >
              采纳
            </Button>
          ) : null}
        </span>
      ) : null}
    </section>
  );
}

function OfficePptProposalDecisionNotice({
  message,
  elevated
}: {
  message: string;
  elevated?: boolean;
}) {
  return (
    <div
      className={`office-ppt-proposal-decision${elevated ? ' is-elevated' : ''}`}
      role="status"
      aria-label="提案处理结果"
      aria-live="polite"
    >
      <Check size={14} aria-hidden />
      <span>{message}</span>
    </div>
  );
}

interface Props extends OfficeSource {
  registerRequestPreparer?: (documentId: string, preparer: OfficeRequestPreparer) => () => void;
  onLoadFailure?: (message: string) => void;
  onDocumentReady?: (documentId: string) => void;
  onClose: () => void;
  docked?: boolean;
  hideVersionInfo?: boolean;
  /** A tab host owns the title and close action; null means its toolbar is mounting. */
  actionsContainer?: HTMLElement | null;
  onSelection?: (selection?: OfficeSelection) => void;
  onRequestAgentEdit?: (
    selection: OfficeSelection,
    annotations?: OfficeModificationAnnotation[],
    intent?: SessionDocumentReference['intent'],
    draftSequence?: number
  ) => void;
  onRequestAgentEdits?: (selections: OfficeSelection[], draftSequence?: number) => void;
  focusRequest?: { id: string; selection: OfficeSelection };
  collaborationId?: string;
  annotations?: OfficeModificationAnnotation[];
  submittedAnnotationIds?: string[];
  onAddModificationAnnotation?: (
    selection: OfficeSelection,
    text: string
  ) => OfficeModificationAnnotation | undefined;
  onUpdateModificationAnnotation?: (
    id: string,
    text: string
  ) => OfficeModificationAnnotation | undefined;
  onRebindModificationAnnotation?: (
    id: string,
    selection: OfficeSelection
  ) => OfficeModificationAnnotation | undefined;
  onDeleteModificationAnnotation?: (id: string) => void;
  onConfirmModificationAnnotations?: (scope: {
    documentId: string;
    baseVersion: number;
    reviewScopes?: OfficeReviewScope[];
  }) => { resolved: number; retained: number };
  onRejectModificationAnnotations?: (scope: {
    documentId: string;
    baseVersion: number;
    reviewScopes?: OfficeReviewScope[];
  }) => { resolved: number; retained: number };
  externalProposalReview?: boolean;
  onProposalReviewStateChange?: (state?: OfficeProposalReviewState) => void;
  registerProposalReviewActions?: (actions?: OfficeProposalReviewActions) => void;
  registerCloseGuard?: (guard: (() => boolean | Promise<boolean>) | undefined) => void;
}

export interface OfficeProposalReviewState {
  draftSequence?: number;
  documentId: string;
  version: number;
  digest: string;
  format: DocumentFormat;
  before?: OfficeInspectResult;
  proposals: OfficeProposalSummary[];
  dirty: boolean;
  locked: boolean;
  busy: string;
  decision: string;
}

export interface OfficeProposalReviewActions {
  confirm: (proposalId: string) => Promise<boolean>;
  reject: (proposalId: string) => Promise<boolean>;
  focus: (proposalId: string) => void;
  navigate: (proposalId: string, changeKey: string) => void;
}

export function officeProposalDraftCompatible(
  proposal: OfficeProposalSummary,
  current: {
    dirty: boolean;
    digest?: string;
    draftSequence?: number;
  }
): boolean {
  return proposal.draftSnapshot
    ? proposal.draftSnapshot.draftSequence === current.draftSequence &&
        proposal.draftSnapshot.savedDigest === current.digest
    : !current.dirty;
}

export function OfficeDocumentEditor({
  registerRequestPreparer,
  onLoadFailure,
  onDocumentReady,
  onClose,
  docked,
  hideVersionInfo = false,
  actionsContainer,
  onSelection,
  onRequestAgentEdit: emitAgentRequest,
  onRequestAgentEdits: emitAgentRequests,
  focusRequest,
  collaborationId,
  annotations = [],
  submittedAnnotationIds = [],
  onAddModificationAnnotation,
  onUpdateModificationAnnotation,
  onRebindModificationAnnotation,
  onDeleteModificationAnnotation,
  onConfirmModificationAnnotations,
  onRejectModificationAnnotations,
  externalProposalReview = false,
  onProposalReviewStateChange,
  registerProposalReviewActions,
  registerCloseGuard,
  ...source
}: Props) {
  const { modal } = App.useApp();
  const confirmingRemoval = useRef(false);
  const session = useOfficeSession(source);
  // A citation targets the saved version while no local draft exists: the
  // consumer then receives exactly the arguments its call site provided
  // (selection, optionally its annotations/intent). The draft pin
  // (draftSequence) is only meaningful against staged commands — the same
  // condition captureRequest guards on — so it is appended only then.
  const hasStagedDraft = Object.values(session.staged).some((commands) => commands.length > 0);
  const requestAgentEdit = useCallback(
    (
      selection: OfficeSelection,
      annotations?: OfficeModificationAnnotation[],
      intent?: SessionDocumentReference['intent']
    ) => {
      if (intent !== undefined) {
        emitAgentRequest?.(
          selection,
          annotations,
          intent,
          hasStagedDraft ? session.draftSequence : undefined
        );
      } else if (hasStagedDraft) {
        emitAgentRequest?.(selection, annotations, undefined, session.draftSequence);
      } else if (annotations !== undefined) {
        emitAgentRequest?.(selection, annotations);
      } else {
        emitAgentRequest?.(selection);
      }
    },
    [emitAgentRequest, session.draftSequence, hasStagedDraft]
  );
  const requestAgentEdits = useCallback(
    (selections: OfficeSelection[]) => {
      if (hasStagedDraft) emitAgentRequests?.(selections, session.draftSequence);
      else emitAgentRequests?.(selections);
    },
    [emitAgentRequests, session.draftSequence, hasStagedDraft]
  );
  const onRequestAgentEdit = emitAgentRequest ? requestAgentEdit : undefined;
  const onRequestAgentEdits = emitAgentRequests ? requestAgentEdits : undefined;
  const captureRequestRef = useRef(session.captureRequest);
  captureRequestRef.current = session.captureRequest;
  const {
    document,
    loading,
    busy,
    error,
    dirty,
    conflict,
    uncertain,
    awaitingRefresh,
    sourceRebasePending
  } = session;
  useFileEditingState(dirty || Boolean(busy) || Boolean(uncertain));
  useEffect(() => {
    if (document?.documentId && registerRequestPreparer)
      return registerRequestPreparer(document.documentId, (references) =>
        captureRequestRef.current(references)
      );
  }, [document?.documentId, registerRequestPreparer]);
  useEffect(() => {
    if (document?.documentId) onDocumentReady?.(document.documentId);
  }, [document?.documentId, onDocumentReady]);
  useEffect(() => {
    if (error && !loading && !document) onLoadFailure?.(error);
  }, [error, loading, document, onLoadFailure]);
  const [slideCursor, setSlideCursor] = useState({ index: 0, id: '' });
  const [zoom, setZoom] = useState(100);
  const [thumbnailsVisible, setThumbnailsVisible] = useState(true);
  const [manualWordZoomDocumentId, setManualWordZoomDocumentId] = useState<string>();
  // Reading is the safe default for a freshly opened document; a staged draft
  // forces edit mode so it stays visible and writable. Reset per document.
  const [wordMode, setWordMode] = useState<'read' | 'edit'>('read');
  const wordModeDocumentId = useRef('');
  if (document?.documentId && document.documentId !== wordModeDocumentId.current) {
    wordModeDocumentId.current = document.documentId;
    setWordMode(session.dirty ? 'edit' : 'read');
  }
  const [presenting, setPresenting] = useState(false);
  const [editingOutline, setEditingOutline] = useState(false);
  const generationProgress = useRef('');
  const [preview, setPreview] = useState<{ slideId: string; svg: string }>();
  const [renderError, setRenderError] = useState('');
  const [renderRetry, setRenderRetry] = useState(0);
  const [proposalIndex, setProposalIndex] = useState(0);
  // Per-family replacement choices for the export receipt's substituted
  // fonts (batch 32); reset whenever a fresh export receipt arrives.
  const [fontChoices, setFontChoices] = useState<Record<string, string>>({});
  const exportNoticeAt = session.exportNotice?.at;
  useEffect(() => {
    setFontChoices({});
  }, [exportNoticeAt]);
  // D-05 选范围和页面设置: export options dialog state. Empty fields mean
  // "not set" — the export falls back to the document's own geometry and every
  // page/sheet, exactly like the option-free path.
  const [pdfExportOpen, setPdfExportOpen] = useState(false);
  const [pdfRange, setPdfRange] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [pdfSheetIds, setPdfSheetIds] = useState<string[]>([]);
  const [pdfOrientation, setPdfOrientation] = useState<'default' | 'portrait' | 'landscape'>(
    'default'
  );
  const [pdfMargins, setPdfMargins] = useState<{
    top: string;
    right: string;
    bottom: string;
    left: string;
  }>({ top: '', right: '', bottom: '', left: '' });
  const openPdfExportDialog = () => {
    setPdfRange({ from: '', to: '' });
    setPdfSheetIds([]);
    setPdfOrientation('default');
    setPdfMargins({ top: '', right: '', bottom: '', left: '' });
    setPdfExportOpen(true);
  };
  const [proposalReviewExpanded, setProposalReviewExpanded] = useState(false);
  const [proposalDecision, setProposalDecision] = useState('');
  const [historyDocumentId, setHistoryDocumentId] = useState<string>();
  const historyButton = useRef<HTMLButtonElement>(null);
  const historyVisible = Boolean(document && historyDocumentId === document.documentId);
  const [annotationEditor, setAnnotationEditor] = useState<{
    id?: string;
    selection: OfficeSelection;
    text: string;
  }>();
  const [selectedTarget, setSelectedTarget] = useState<{
    version?: number;
    value: Partial<OfficeSelection>;
  }>({ value: {} });
  // Stable object IDs survive other edits in the document.
  const selection = selectedTarget.value;
  const setSelection = (value: Partial<OfficeSelection>) =>
    setSelectedTarget({ version: document?.version, value });
  const requestedSelection = focusRequest?.selection;
  const staleFocusedSelection =
    document &&
    requestedSelection?.documentId === document.documentId &&
    (requestedSelection.version !== document.version ||
      requestedSelection.digest !== document.digest)
      ? requestedSelection
      : undefined;
  const inspect = document?.result?.inspect;
  const format: DocumentFormat =
    resolveOfficeDocumentFormat(document?.format, inspect?.kind, source.name) ?? 'pptx';
  const sourceFormat = isSourceDocumentFormat(format);
  const fitWordWidth = format === 'docx' && manualWordZoomDocumentId !== document?.documentId;
  const slides = officeVisibleSlides(document);
  const selectedIndex = slides.findIndex((item) => item.slideId === slideCursor.id);
  const index =
    selectedIndex >= 0
      ? selectedIndex
      : Math.min(slideCursor.index, Math.max(0, slides.length - 1));
  const slide = slides[index];
  const setSlideIndex = (next: number) => {
    const id = slides[next]?.slideId ?? '';
    setSlideCursor((current) =>
      current.index === next && current.id === id ? current : { index: next, id }
    );
  };
  const svg = preview?.slideId === slide?.slideId ? (preview?.svg ?? '') : '';
  const renderSlide = useMemo(() => createOfficeSlideRenderer(document), [document]);
  useEffect(() => {
    if (slide && (slideCursor.id !== slide.slideId || slideCursor.index !== index)) {
      setSlideCursor({ id: slide.slideId, index });
    }
  }, [slide?.slideId, index]);
  useEffect(() => {
    const generation = document?.generation;
    if (!generation?.completedPages) return;
    const latest = officeLatestGenerationPage(generation)?.page;
    if (!latest) return;
    const key = `${generation.id}:${generation.completedPages}:${latest.version ?? ''}`;
    if (generationProgress.current === key) return;
    if (dirty || busy) return;
    generationProgress.current = key;
    const page = latest;
    if (page.slideId) {
      const next = slides.findIndex((slide) => slide.slideId === page.slideId);
      if (next >= 0) setSlideIndex(next);
    }
    setSelection({
      slideId: page.slideId,
      blockId: page.blockId,
      sheetId: page.sheetId,
      label: page.title
    });
  }, [document?.generation, dirty, busy]);
  const locked = Boolean(busy || conflict || uncertain || awaitingRefresh || sourceRebasePending);
  const exportPdfNotice =
    document && ['docx', 'xlsx', 'pptx'].includes(format) ? session.exportNotice?.pdf : undefined;
  /** Build the export options from the dialog fields, or an error when a field
   *  is malformed — the client mirrors the server's shape rules so a typo is
   *  caught before the request; the server remains the authority. */
  const pdfExportRequest = (): { options?: OfficePdfExportOptions; error?: string } => {
    const options: OfficePdfExportOptions = {};
    if (pdfRange.from.trim() !== '' || pdfRange.to.trim() !== '') {
      const from = Number(pdfRange.from.trim());
      const to = Number(pdfRange.to.trim());
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from)
        return { error: '页码范围需为从 1 起的整数，且起点页 ≤ 终点页。' };
      options.pageRange = { from, to };
    }
    if (format === 'xlsx' && pdfSheetIds.length > 0) options.sheetIds = [...pdfSheetIds];
    if (pdfOrientation !== 'default') options.orientation = pdfOrientation;
    const sides = (['top', 'right', 'bottom', 'left'] as const).filter(
      (side) => pdfMargins[side].trim() !== ''
    );
    if (sides.length > 0) {
      if (sides.length !== 4)
        return { error: '页边距需四边同时填写（5–50 毫米），或全部留空沿用文档设置。' };
      const margins = {
        top: Number(pdfMargins.top.trim()),
        right: Number(pdfMargins.right.trim()),
        bottom: Number(pdfMargins.bottom.trim()),
        left: Number(pdfMargins.left.trim())
      };
      if (
        !Object.values(margins).every(
          (value) => Number.isFinite(value) && value >= 5 && value <= 50
        )
      )
        return { error: '页边距每边需在 5–50 毫米之间。' };
      options.margins = margins;
    }
    return { options: Object.keys(options).length > 0 ? options : undefined };
  };
  const pdfExportRequestResult = pdfExportRequest();
  /** Human summary of the receipt's options echo — sheet names, not ids, and
   *  points back to millimeters so the user reads what they typed. */
  const pdfOptionsSummary = (() => {
    const echo = exportPdfNotice?.pdfOptions;
    if (!echo) return '';
    const parts: string[] = [];
    if (echo.pageRange)
      parts.push(
        format === 'pptx'
          ? `第 ${echo.pageRange.from}–${echo.pageRange.to} 张（共 ${echo.pageRange.total} 张可见幻灯片）`
          : `第 ${echo.pageRange.from}–${echo.pageRange.to} 页（文档共 ${echo.pageRange.total} 页）`
      );
    if (echo.sheetIds?.length)
      parts.push(
        `工作表 ${echo.sheetIds
          .map((id) => inspect?.sheets?.find((sheet) => sheet.sheetId === id)?.name ?? id)
          .join('、')}`
      );
    if (echo.orientation) parts.push(echo.orientation === 'landscape' ? '横向纸张' : '纵向纸张');
    if (echo.marginsPt) {
      const mm = (pt: number): number => Math.round(((pt * 25.4) / 72) * 10) / 10;
      parts.push(
        `边距 上${mm(echo.marginsPt.top)}/右${mm(echo.marginsPt.right)}/下${mm(
          echo.marginsPt.bottom
        )}/左${mm(echo.marginsPt.left)} 毫米`
      );
    }
    return parts.join('；');
  })();
  // Act on the export receipt's degradation report: move every run that
  // carries a substituted family onto the user's chosen replacement, save,
  // then re-export so the downloaded PDF uses real fonts.
  const applyExportFontSubstitutions = async () => {
    const notice = session.exportNotice?.pdf;
    if (!notice || !document) return;
    const commands = fontSubstitutionCommands(
      inspect?.blocks,
      notice.substitutedFonts.map((from) => ({ from, to: fontChoices[from] ?? '' }))
    );
    if (!commands.length) return;
    session.stage('run:export-font-substitution', commands);
    if (await session.save()) await session.run('export', { targetFormat: 'pdf' });
  };
  const label = `第 ${index + 1} 页：${slide?.elements.find((item) => item.text)?.text || '幻灯片'}`;
  const completeTarget = (
    value: Partial<OfficeSelection>,
    fallbackLabel = label
  ): OfficeSelection | undefined =>
    document
      ? {
          ...value,
          documentId: document.documentId,
          version: document.version,
          digest: document.digest,
          format,
          name: source.name,
          attachmentId: source.attachmentId,
          label: value.label || (format === 'pptx' ? fallbackLabel : source.name),
          ...(format === 'pptx' && !value.slideId ? { slideId: slide?.slideId } : {})
        }
      : undefined;
  const sourceSelectionReady =
    !sourceFormat ||
    (selectedTarget.version === document?.version &&
      typeof selection.startCharacter === 'number' &&
      typeof selection.endCharacter === 'number' &&
      selection.endCharacter > selection.startCharacter);
  const target = sourceSelectionReady ? completeTarget(selection) : undefined;
  const pdfSourceReference =
    format === 'pdf' && (Boolean(selection.region) || inspect?.editable === false);
  const documentAnnotations = document
    ? annotations.filter((item) => item.selection.documentId === document.documentId)
    : [];
  const targetAnnotations = target
    ? documentAnnotations.filter(
        (item) => item.status === 'open' && sameOfficeSelection(item.selection, target)
      )
    : [];
  const pendingProposals = useMemo(
    () => session.proposals.filter((item) => item.status === 'pending'),
    [session.proposals]
  );
  const activeProposalIndex = Math.min(proposalIndex, Math.max(0, pendingProposals.length - 1));
  const activeProposal = pendingProposals[activeProposalIndex];
  const activeProposalChanges = useMemo(
    () =>
      activeProposal?.candidate && activeProposal.baseVersion === document?.version
        ? officeProposalChanges(inspect, activeProposal.candidate)
        : [],
    [
      activeProposal?.proposalId,
      activeProposal?.candidate,
      activeProposal?.baseVersion,
      document?.version,
      inspect
    ]
  );
  const pendingProposalReviewScopes = useMemo(
    () =>
      pendingProposals.flatMap((proposal) =>
        proposal.baseVersion === document?.version ? (proposal.reviewScopes ?? []) : []
      ),
    [pendingProposals, document?.version]
  );
  const activeProposalElementIds = useMemo(
    () =>
      activeProposal && document && activeProposal.baseVersion === document.version
        ? [
            ...new Set([
              ...(activeProposal.reviewScopes?.flatMap((scope) =>
                scope.elementId ? [scope.elementId] : []
              ) ?? []),
              ...activeProposalChanges.flatMap((change) =>
                change.key.startsWith('element:') ? [change.key.slice('element:'.length)] : []
              )
            ])
          ]
        : [],
    [
      activeProposal?.baseVersion,
      activeProposal?.reviewScopes,
      activeProposalChanges,
      document?.version
    ]
  );
  const activeProposalKeys = useMemo(() => {
    if (!activeProposal || !document || activeProposal.baseVersion !== document.version) return [];
    return [
      ...new Set([
        ...(activeProposal.reviewScopes ?? []).flatMap((scope) => [
          ...(scope.blockId ? [`word:${scope.blockId}`] : []),
          ...(scope.sheetId && scope.cell ? [`cell:${scope.sheetId}:${scope.cell}`] : []),
          ...(scope.sheetId && scope.range ? [`range:${scope.sheetId}:${scope.range}`] : []),
          ...(scope.sheetId && !scope.cell ? [`sheet:${scope.sheetId}`] : []),
          ...(scope.page ? [`pdf-page:${scope.page}`] : [])
        ]),
        ...activeProposalChanges.map((change) => change.key)
      ])
    ];
  }, [
    activeProposal?.baseVersion,
    activeProposal?.reviewScopes,
    activeProposalChanges,
    document?.version
  ]);
  const collaboration = {
    annotations: documentAnnotations,
    submittedAnnotationIds,
    proposalReviewScopes: pendingProposalReviewScopes,
    proposalKeys: activeProposalKeys,
    selectionForTarget: (value: Partial<OfficeSelection>) => completeTarget(value),
    onAddAnnotation: onAddModificationAnnotation,
    onUpdateAnnotation: onUpdateModificationAnnotation,
    onRebindAnnotation: onRebindModificationAnnotation,
    onDeleteAnnotation: onDeleteModificationAnnotation,
    onReferenceSelection: onRequestAgentEdit,
    onReferenceSelections: onRequestAgentEdits,
    focus: selection
  };
  const proposalNeedsFallbackRail =
    (!sourceFormat && format !== 'pptx') ||
    (Boolean(document) && format === 'pptx' && (!slide || Boolean(renderError)));

  useEffect(() => {
    registerCloseGuard?.(session.canLeave);
    return () => registerCloseGuard?.(undefined);
  }, [registerCloseGuard, session.canLeave]);
  useEffect(() => {
    onSelection?.(locked ? undefined : target);
  }, [document?.version, document?.documentId, selectedTarget, dirty, locked, slide?.slideId]);
  useEffect(() => () => onSelection?.(undefined), [onSelection]);
  useEffect(() => {
    const requested = focusRequest?.selection;
    if (!requested || !document || requested.documentId !== document.documentId) return;
    if (requested.version !== document.version || requested.digest !== document.digest) {
      setSelectedTarget({ version: document.version, value: {} });
      return;
    }
    if (requested.slideId) {
      const requestedIndex = slides.findIndex((item) => item.slideId === requested.slideId);
      if (requestedIndex >= 0) setSlideIndex(requestedIndex);
    }
    setSelectedTarget({
      version: document.version,
      value: {
        slideId: requested.slideId,
        elementId: requested.elementId,
        blockId: requested.blockId,
        sheetId: requested.sheetId,
        cell: requested.cell,
        range: requested.range,
        startCharacter: requested.startCharacter,
        endCharacter: requested.endCharacter,
        page: requested.page,
        region: requested.region,
        annotationId: requested.annotationId,
        label: requested.label
      }
    });
  }, [focusRequest?.id, document?.documentId, document?.version, document?.digest]);
  useEffect(() => {
    let active = true;
    setRenderError('');
    if (format !== 'pptx' || !slide) {
      setPreview(undefined);
      return;
    }
    // A new revision of the same slide can take seconds to render. Keep the
    // previous SVG mounted so the editable canvas and any local text overlay
    // stay visible until the replacement arrives. A different slide never
    // uses this preview because `svg` is selected by slide ID above.
    void renderSlide(slide.slideId)
      .then((view) => {
        if (active) setPreview({ slideId: slide.slideId, svg: view });
      })
      .catch(() => {
        if (active) setRenderError('这一页暂时无法预览，请重试或载入最新版。');
      });
    return () => {
      active = false;
    };
  }, [renderSlide, slide?.slideId, format, renderRetry]);
  useEffect(() => {
    setProposalIndex((value) => Math.min(value, Math.max(0, pendingProposals.length - 1)));
  }, [pendingProposals.length]);
  useEffect(() => {
    if (!activeProposal) setProposalReviewExpanded(false);
  }, [activeProposal]);
  useEffect(() => {
    if (
      !proposalReviewExpanded ||
      !activeProposal ||
      !document ||
      activeProposal.baseVersion !== document.version
    )
      return;
    const reviewScope = activeProposal.reviewScopes?.find(
      (scope) =>
        (scope.format === 'pptx' && Boolean(scope.slideId)) ||
        Boolean(scope.blockId || scope.sheetId || scope.page)
    );
    if (!reviewScope) return;
    if (reviewScope.blockId) {
      setSelectedTarget({
        version: document.version,
        value: {
          blockId: reviewScope.blockId,
          label: wordParagraphLabel(reviewScope.blockId, inspect?.blocks ?? [])
        }
      });
      return;
    }
    if (reviewScope.sheetId) {
      setSelectedTarget({
        version: document.version,
        value: {
          sheetId: reviewScope.sheetId,
          cell: reviewScope.cell,
          label: reviewScope.cell ? `单元格 ${reviewScope.cell}` : source.name
        }
      });
      return;
    }
    if (reviewScope.page) {
      setSelectedTarget({
        version: document.version,
        value: {
          page: reviewScope.page,
          label: `PDF · 第 ${reviewScope.page} 页`
        }
      });
      return;
    }
    if (!reviewScope.slideId) return;
    const nextIndex = slides.findIndex((item) => item.slideId === reviewScope.slideId);
    if (nextIndex < 0) return;
    const nextSlide = slides[nextIndex];
    const nextElement = nextSlide?.elements.find(
      (item) => item.elementId === reviewScope.elementId
    );
    setSlideIndex(nextIndex);
    setSelectedTarget((current) => {
      if (
        current.version === document.version &&
        current.value.slideId === reviewScope.slideId &&
        current.value.elementId === reviewScope.elementId
      )
        return current;
      return {
        version: document.version,
        value: {
          slideId: reviewScope.slideId,
          elementId: reviewScope.elementId,
          label: `第 ${nextIndex + 1} 页：${nextSlide?.elements.find((item) => item.text)?.text || '幻灯片'}${nextElement ? ` · ${officeElementLabel(nextElement)}` : ''}`
        }
      };
    });
  }, [
    proposalReviewExpanded,
    activeProposal?.proposalId,
    activeProposal?.baseVersion,
    activeProposal?.reviewScopes,
    document?.version,
    slides
  ]);
  useEffect(() => {
    if (!proposalDecision) return;
    const timer = window.setTimeout(() => setProposalDecision(''), 2600);
    return () => window.clearTimeout(timer);
  }, [proposalDecision]);

  const confirmProposal = async (
    proposal: OfficeProposalSummary,
    acceptedPatchIndexes?: number[],
    acceptedCommandIndexes?: number[]
  ) => {
    if (!document || proposal.baseVersion !== document.version) {
      setProposalDecision('AI 建议基于旧版本，请重新生成后再采纳');
      return false;
    }
    if (
      session.dirty &&
      (!proposal.draftSnapshot ||
        proposal.draftSnapshot.draftSequence !== session.draftSequence ||
        proposal.draftSnapshot.savedDigest !== document.digest)
    ) {
      setProposalDecision('先保存或撤销当前修改，再处理 AI 建议');
      return false;
    }
    const decisionScope = document
      ? {
          documentId: document.documentId,
          baseVersion: proposal.baseVersion,
          reviewScopes: proposal.reviewScopes
        }
      : undefined;
    const confirmed = await session.run('confirm', {
      proposalId: proposal.proposalId,
      proposalDigest: proposal.proposalDigest,
      ...(proposal.draftSnapshot
        ? {
            snapshotId: proposal.draftSnapshot.snapshotId,
            draftSequence: proposal.draftSnapshot.draftSequence
          }
        : {}),
      ...(acceptedPatchIndexes && document
        ? {
            acceptedPatchIndexes,
            baseVersion: document.version,
            baseDigest: document.digest
          }
        : {}),
      ...(acceptedCommandIndexes && document
        ? {
            acceptedCommandIndexes,
            baseVersion: document.version,
            baseDigest: document.digest
          }
        : {})
    });
    if (confirmed) {
      const decision =
        !acceptedPatchIndexes && !acceptedCommandIndexes && decisionScope
          ? onConfirmModificationAnnotations?.(decisionScope)
          : undefined;
      setProposalDecision(
        acceptedPatchIndexes
          ? `已采纳第 ${acceptedPatchIndexes.map((index) => index + 1).join('、')} 处；其余建议已按新版本继续待审`
          : acceptedCommandIndexes
            ? `已采纳此${format === 'xlsx' ? '单元格' : '段落'}；其余建议已按新版本继续待审`
            : decision?.retained
              ? `已采纳 AI 修改；${decision.retained} 条已更新批注仍保留`
              : '已采纳 AI 修改，可从顶部撤销'
      );
    }
    return confirmed;
  };
  const rejectProposal = async (proposal: OfficeProposalSummary) => {
    if (document && proposal.baseVersion !== document.version) {
      if (confirmingRemoval.current) return false;
      confirmingRemoval.current = true;
      try {
        const confirmed = await Promise.resolve(
          modal.confirm({
            title: '移除过期的 AI 建议？',
            content: '此建议将被标记为不采用，当前文档和批注仍会保留。',
            okText: '移除建议',
            cancelText: '取消',
            okButtonProps: { danger: true }
          })
        );
        if (!confirmed) return false;
      } finally {
        confirmingRemoval.current = false;
      }
    }
    const decisionScope = document
      ? {
          documentId: document.documentId,
          baseVersion: proposal.baseVersion,
          reviewScopes: proposal.reviewScopes
        }
      : undefined;
    const rejected = await session.run('reject', {
      proposalId: proposal.proposalId,
      proposalDigest: proposal.proposalDigest
    });
    if (rejected) {
      if (decisionScope) onRejectModificationAnnotations?.(decisionScope);
      setProposalDecision('未采用，文档没有变化；批注仍然保留');
    }
    return rejected;
  };
  const focusProposal = (proposalId: string) => {
    const nextIndex = pendingProposals.findIndex((proposal) => proposal.proposalId === proposalId);
    if (nextIndex < 0) return;
    setProposalIndex(nextIndex);
    setProposalReviewExpanded(true);
  };
  const navigateProposalChange = (proposalId: string, changeKey: string) => {
    const proposal = pendingProposals.find((item) => item.proposalId === proposalId);
    if (!proposal || !document || proposal.baseVersion !== document.version) return;
    const location = officeProposalChangeTarget(changeKey, inspect);
    if (!location) return;
    focusProposal(proposalId);
    if (location.slideId) {
      const slidePosition = slides.findIndex((item) => item.slideId === location.slideId);
      if (slidePosition >= 0) setSlideIndex(slidePosition);
    }
    setSelection(location);
  };
  const inlineProposal: OfficeInlineProposal | undefined =
    activeProposal?.candidate && activeProposal.baseVersion === document?.version
      ? {
          proposalId: activeProposal.proposalId,
          before: inspect,
          after: activeProposal.candidate,
          changeCount: activeProposalChanges.length,
          decisionDisabled:
            locked ||
            !officeProposalDraftCompatible(activeProposal, {
              dirty,
              digest: document?.digest,
              draftSequence: session.draftSequence
            }),
          rejectDisabled: locked,
          onConfirm: () => void confirmProposal(activeProposal),
          onConfirmChange: (indexes) => void confirmProposal(activeProposal, undefined, indexes),
          onReject: () => void rejectProposal(activeProposal)
        }
      : undefined;

  useEffect(() => {
    if (!onProposalReviewStateChange) return;
    if (!document) {
      onProposalReviewStateChange(undefined);
      return;
    }
    onProposalReviewStateChange({
      documentId: document.documentId,
      version: document.version,
      digest: document.digest,
      draftSequence: session.draftSequence,
      format,
      before: inspect,
      proposals: pendingProposals,
      dirty,
      locked,
      busy,
      decision: proposalDecision
    });
  }, [
    onProposalReviewStateChange,
    document?.documentId,
    document?.version,
    document?.digest,
    format,
    inspect,
    pendingProposals,
    dirty,
    locked,
    busy,
    proposalDecision,
    session.draftSequence
  ]);
  useEffect(() => {
    if (!registerProposalReviewActions) return;
    registerProposalReviewActions({
      confirm: async (proposalId) => {
        const proposal = pendingProposals.find((item) => item.proposalId === proposalId);
        return proposal ? confirmProposal(proposal) : false;
      },
      reject: async (proposalId) => {
        const proposal = pendingProposals.find((item) => item.proposalId === proposalId);
        return proposal ? rejectProposal(proposal) : false;
      },
      focus: focusProposal,
      navigate: navigateProposalChange
    });
    return () => registerProposalReviewActions(undefined);
  });

  const Icon = format === 'pptx' ? Presentation : format === 'xlsx' ? FileSpreadsheet : FileText;
  const meta = `${format === 'markdown' ? 'Markdown' : format === 'text' ? '纯文本' : format === 'code' ? '代码' : format.toUpperCase()}${slides.length ? ` · ${slides.length} 页` : inspect?.pageCount ? ` · ${inspect.pageCount} 页` : ''}`;
  const tabHosted = actionsContainer !== undefined;
  const editingActions = (
    <>
      {!tabHosted && onRequestAgentEdit && target ? (
        <Button
          size="small"
          type="text"
          className="office-ai-edit-action"
          icon={<Sparkles size={14} />}
          aria-label={
            selection.region
              ? '引用 PDF 区域'
              : pdfSourceReference
                ? '引用 PDF 页面'
                : '交给 AI 修改'
          }
          title={
            selection.region
              ? '将框选区域作为只读来源交给 AI'
              : pdfSourceReference
                ? '将当前 PDF 页面作为只读来源交给 AI'
                : selection.elementId
                  ? '将选中对象交给 AI 修改'
                  : '将当前页面交给 AI 修改'
          }
          disabled={dirty || locked}
          onClick={() => onRequestAgentEdit(target, targetAnnotations)}
        />
      ) : null}
      {document && format === 'docx' && !sourceFormat ? (
        <Button
          size="small"
          type="text"
          className="office-word-mode-toggle"
          aria-label={wordMode === 'read' ? '进入编辑' : '切换为阅读'}
          title={wordMode === 'read' ? '进入编辑模式' : '切换为阅读模式'}
          aria-pressed={wordMode === 'edit'}
          onClick={() => setWordMode(wordMode === 'read' ? 'edit' : 'read')}
          icon={wordMode === 'read' ? <Pencil size={14} /> : <BookOpen size={14} />}
        />
      ) : null}
      {document && format !== 'pdf' && !sourceFormat ? (
        <OfficeSuiteToolbar
          compact={tabHosted}
          session={session}
          zoom={zoom}
          presentation={format === 'pptx'}
          fitWidth={fitWordWidth}
          onFitWidth={format === 'docx' ? () => setManualWordZoomDocumentId(undefined) : undefined}
          onZoom={(value) => {
            setZoom(value);
            if (format === 'docx') setManualWordZoomDocumentId(document.documentId);
          }}
        >
          {format === 'pptx' && slides.length > 0 ? (
            <div className="office-slide-view-controls">
              <ControlButton
                htmlType="button"
                aria-label={thumbnailsVisible ? '收起缩略图' : '展开缩略图'}
                title={thumbnailsVisible ? '收起缩略图' : '展开缩略图'}
                aria-pressed={thumbnailsVisible}
                onClick={() => setThumbnailsVisible((value) => !value)}
              >
                <PanelLeft size={15} />
              </ControlButton>
              <ControlButton
                htmlType="button"
                aria-label="上一页幻灯片"
                title="上一页幻灯片"
                disabled={index === 0}
                onClick={() => {
                  setSlideIndex(index - 1);
                  setSelection({});
                }}
              >
                <ChevronLeft size={15} />
              </ControlButton>
              <span className="office-slide-position" aria-live="polite">
                {index + 1} / {slides.length}
              </span>
              <ControlButton
                htmlType="button"
                aria-label="下一页幻灯片"
                title="下一页幻灯片"
                disabled={index === slides.length - 1}
                onClick={() => {
                  setSlideIndex(index + 1);
                  setSelection({});
                }}
              >
                <ChevronRight size={15} />
              </ControlButton>
            </div>
          ) : null}
        </OfficeSuiteToolbar>
      ) : null}
      {format === 'pptx' && slides.length ? (
        <Button
          size="small"
          type="text"
          icon={<Play size={14} />}
          aria-label="放映"
          title="放映幻灯片"
          disabled={locked || dirty}
          onClick={() => setPresenting(true)}
        />
      ) : null}
      {document &&
      inspect?.editable !== false &&
      (tabHosted || dirty || uncertain) &&
      (!tabHosted || !sourceFormat) ? (
        <Button
          size="small"
          type="text"
          className="office-save-action"
          aria-label={uncertain ? '确认保存结果' : '保存'}
          title={uncertain ? '确认保存结果' : '保存文档'}
          loading={busy === 'transact'}
          disabled={conflict || Boolean(busy) || sourceRebasePending || (!dirty && !uncertain)}
          onClick={() => void (uncertain ? session.retryPending() : session.save())}
          icon={<Save size={14} />}
        />
      ) : null}
    </>
  );
  const fileActions = (
    <>
      {tabHosted && document?.generation?.status === 'completed' ? (
        <Button
          type="text"
          size="small"
          aria-label="编辑生成大纲"
          title="编辑生成大纲"
          onClick={() => setEditingOutline(true)}
          icon={<ListTree size={14} />}
        />
      ) : null}
      {document && !externalProposalReview ? (
        <Button
          ref={historyButton}
          type="text"
          size="small"
          aria-label="查看文档版本"
          title={`查看文档版本 v${document.version}`}
          aria-expanded={historyVisible}
          onClick={() => setHistoryDocumentId(historyVisible ? undefined : document.documentId)}
          icon={<History size={14} />}
        />
      ) : null}
      {document ? (
        <Button
          type="text"
          size="small"
          aria-label="刷新文档"
          title="刷新文档"
          disabled={Boolean(busy) || uncertain}
          onClick={() => void session.discard().then(() => setRenderRetry((value) => value + 1))}
          icon={<RefreshCw size={14} />}
        />
      ) : null}
      <Button
        type="text"
        size="small"
        aria-label={`下载 ${document?.name ?? source.name}`}
        title="下载文档"
        disabled={locked || loading}
        loading={busy === 'export'}
        onClick={() => {
          if (document) void session.run('export');
          else if (source.attachmentId)
            void downloadOfficeAttachment(source.attachmentId, source.name);
        }}
        icon={<Download size={15} />}
      />
      {document && ['docx', 'xlsx', 'pptx'].includes(format) ? (
        <Button
          type="text"
          size="small"
          aria-label="下载 PDF"
          title={
            format === 'docx'
              ? '将 Word 文档排版导出为 PDF'
              : format === 'xlsx'
                ? '将表格按可见网格导出为 PDF'
                : '将幻灯片逐页导出为 PDF'
          }
          disabled={locked || loading || Boolean(busy)}
          onClick={openPdfExportDialog}
          icon={<FileDown size={15} />}
        />
      ) : null}
    </>
  );
  return (
    <section
      className={`office-preview-surface${docked ? ' is-docked' : ' is-inline'} office-document-editor`}
      aria-label={`文档预览：${document?.name ?? source.name}`}
      data-format={format}
      style={{ '--office-document-zoom': zoom / 100 } as CSSProperties}
      onKeyDownCapture={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          event.stopPropagation();
          if (dirty && !locked) void session.save();
        }
      }}
      onKeyDown={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          ['z', 'y'].includes(event.key.toLowerCase()) &&
          !(event.target as HTMLElement).closest(
            'input, textarea, .monaco-editor, [contenteditable="true"], [contenteditable="plaintext-only"]'
          )
        ) {
          event.preventDefault();
          if (!locked)
            void (event.shiftKey || event.key.toLowerCase() === 'y'
              ? session.redo()
              : session.undo());
        }
      }}
    >
      {tabHosted ? (
        <FileTabActions container={actionsContainer} more={fileActions}>
          {!sourceFormat ? editingActions : null}
        </FileTabActions>
      ) : (
        <header className="office-preview-head">
          <span className={`office-preview-badge is-${format}`}>
            <Icon size={17} aria-hidden />
          </span>
          <div className="office-preview-title">
            <strong title={document?.name ?? source.name}>{document?.name ?? source.name}</strong>
            <small>
              {meta}
              {document && !hideVersionInfo ? ` · v${document.version}` : ''}
              {dirty ? ' · 未保存' : ''}
              {awaitingRefresh ? ' · 已保存，待刷新' : ''}
            </small>
          </div>
          <div className="office-preview-actions">
            {editingActions}
            {fileActions}
            <Button
              type="text"
              size="small"
              aria-label="关闭文档预览"
              title="关闭文档预览"
              onClick={async () => {
                if (await session.canLeave()) onClose();
              }}
              icon={<X size={16} />}
            />
          </div>
        </header>
      )}
      {historyVisible && document ? (
        <OfficeDocumentHistory
          document={document}
          dirty={dirty}
          operations={session.operations}
          operationsReady={session.operationsReady}
          operationsError={session.operationsError}
          operationLocked={locked}
          onRetryOperations={session.refreshOperations}
          onReverseOperation={(operationId) =>
            session.run('undo', {
              operationId,
              baseVersion: document.version,
              baseDigest: document.digest
            })
          }
          onRestore={async (version) => {
            const base = document;
            const confirmed = await Promise.resolve(
              modal.confirm({
                title: `恢复整份文档到 v${version}？`,
                content: `这会以当前 v${base.version} 为基线生成新版本，替换整份内容；历史仍保留。这不同于撤销一条操作。`,
                okText: '恢复整份文档',
                cancelText: '取消'
              })
            );
            if (!confirmed) return false;
            return session.run('restoreversion', {
              targetVersion: version,
              baseVersion: base.version,
              baseDigest: base.digest
            });
          }}
          onClose={() => {
            setHistoryDocumentId(undefined);
            historyButton.current?.focus();
          }}
        />
      ) : null}
      {presenting ? (
        <OfficeSlideShow
          slides={slides}
          initialIndex={index}
          renderSlide={renderSlide}
          onClose={() => setPresenting(false)}
        />
      ) : null}
      {document?.generation && (!tabHosted || document.generation.status !== 'completed') ? (
        <OfficeGenerationProgress
          generation={document.generation}
          compact
          onEditOutline={() => setEditingOutline(true)}
          onOpenPage={(page) => {
            if (page.slideId) {
              const next = slides.findIndex((slide) => slide.slideId === page.slideId);
              if (next >= 0) setSlideIndex(next);
            }
            setSelection({
              slideId: page.slideId,
              blockId: page.blockId,
              sheetId: page.sheetId,
              label: page.title
            });
          }}
        />
      ) : null}
      {editingOutline && document?.generation ? (
        <OfficeOutlineEditor
          session={session}
          generation={document.generation}
          onClose={() => setEditingOutline(false)}
        />
      ) : null}
      {session.recovered && dirty && !error ? (
        <p role="status" className="office-upgrade-banner">
          已恢复未保存草稿
        </p>
      ) : null}
      {error ? (
        <Alert
          type="error"
          title={error}
          action={
            uncertain ? (
              <Button
                size="small"
                disabled={Boolean(busy)}
                onClick={() => void session.retryPending()}
              >
                重试同一操作
              </Button>
            ) : conflict ? (
              <Space>
                <Button size="small" onClick={() => void session.keepDraft()}>
                  保留修改并继续编辑
                </Button>
                <Button size="small" onClick={() => void session.discard()}>
                  放弃我的修改
                </Button>
              </Space>
            ) : awaitingRefresh ? (
              <Button size="small" onClick={() => void session.discard()}>
                载入最新版
              </Button>
            ) : !document ? (
              <Button size="small" onClick={session.reload}>
                重新加载
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {inspect?.upgraded ? (
        <p className="office-upgrade-banner" role="status">
          已从旧版 .{inspect.sourceFormat || 'office'} 升级为可编辑 {format.toUpperCase()}
          ，版式可能简化。
        </p>
      ) : null}
      {document && session.exportFailure ? (
        <Alert
          type="error"
          title={`导出失败：${session.exportFailure.view.message}${
            session.exportFailure.view.retryable ? '原文档未受影响。' : ''
          }`}
          action={
            session.exportFailure.view.retryable ? (
              <>
                <Button
                  size="small"
                  aria-label="重试导出"
                  loading={busy === 'export'}
                  onClick={() => void session.retryExport()}
                >
                  重试
                </Button>
                <Button size="small" onClick={session.clearExportFailure}>
                  知道了
                </Button>
              </>
            ) : (
              <Button size="small" onClick={session.clearExportFailure}>
                知道了
              </Button>
            )
          }
        />
      ) : null}
      {document &&
      exportPdfNotice &&
      (exportPdfNotice.substitutedFonts.length > 0 || exportPdfNotice.pdfOptions) ? (
        <section className="office-font-substitution" aria-label="导出字体替代">
          <div className="office-font-substitution-head">
            <strong>
              {exportPdfNotice.substitutedFonts.length > 0
                ? '导出的 PDF 含本机不可用字体'
                : '已导出 PDF'}
            </strong>
            <small>
              {pdfOptionsSummary ? `本次导出已应用：${pdfOptionsSummary}。` : ''}
              {exportPdfNotice.substitutedFonts.length > 0
                ? '渲染时已用替代字体；可为以下字体选择本机可用字体，写回文档后重新导出'
                : ''}
              {exportPdfNotice.pageCount ? `（本次导出 ${exportPdfNotice.pageCount} 页）` : ''}。
            </small>
          </div>
          {exportPdfNotice.substitutedFonts.length > 0 ? (
            <>
              <ul>
                {exportPdfNotice.substitutedFonts.map((family) => (
                  <li key={family}>
                    <span className="office-font-substitution-from">{family}</span>
                    <AntSelect
                      aria-label={`替代字体：${family}`}
                      placeholder="选择替代字体"
                      value={fontChoices[family]}
                      disabled={locked}
                      onChange={(next) =>
                        setFontChoices((previous) => ({ ...previous, [family]: next }))
                      }
                      options={(exportPdfNotice.availableFonts ?? []).map((font) => ({
                        value: font,
                        label: font
                      }))}
                    />
                  </li>
                ))}
              </ul>
              <div className="office-font-substitution-actions">
                <Button
                  size="small"
                  aria-label="应用替代字体并重新导出"
                  disabled={
                    locked ||
                    inspect?.editable === false ||
                    !Object.values(fontChoices).some(Boolean)
                  }
                  onClick={() => void applyExportFontSubstitutions()}
                >
                  应用替代字体并重新导出
                </Button>
                <Button size="small" onClick={session.clearExportNotice}>
                  知道了
                </Button>
              </div>
            </>
          ) : (
            <div className="office-font-substitution-actions">
              <Button size="small" onClick={session.clearExportNotice}>
                知道了
              </Button>
            </div>
          )}
        </section>
      ) : null}
      {staleFocusedSelection && document ? (
        <Alert
          type="warning"
          title={
            hideVersionInfo
              ? '引用内容已变化，原位置可能已移动。请重新选择文档范围。'
              : staleFocusedSelection.version === document.version
                ? `引用与当前 v${document.version} 的内容摘要不一致，未定位原位置。请重新载入并核对来源。`
                : `引用来自 v${staleFocusedSelection.version}，当前文档为 v${document.version}；原位置可能已变化，未在当前版本定位。`
          }
          action={
            !hideVersionInfo && staleFocusedSelection.version < document.version ? (
              <Button size="small" onClick={() => setHistoryDocumentId(document.documentId)}>
                查看版本对比
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {!externalProposalReview && proposalNeedsFallbackRail && pendingProposals.length ? (
        <section className="office-proposals" aria-label="待确认提案">
          <ul className="office-proposals-list">
            {pendingProposals.map((proposal) => (
              <li key={proposal.proposalId}>
                <div className="office-proposals-summary">
                  <strong>智能体修改提案</strong>
                  <small>{officeProposalSummary(proposal)}</small>
                  <Disclosure>
                    <Disclosure.Summary>查看修改内容</Disclosure.Summary>
                    <OfficeProposalChanges
                      before={inspect}
                      after={proposal.candidate}
                      stale={proposal.baseVersion !== document?.version}
                      onNavigate={(key) => navigateProposalChange(proposal.proposalId, key)}
                    />
                  </Disclosure>
                </div>
                <div className="office-proposals-actions">
                  {proposal.baseVersion === document?.version ? (
                    <Button
                      size="small"
                      disabled={
                        locked ||
                        !officeProposalDraftCompatible(proposal, {
                          dirty,
                          digest: document?.digest,
                          draftSequence: session.draftSequence
                        })
                      }
                      onClick={() => void confirmProposal(proposal)}
                    >
                      采纳
                    </Button>
                  ) : null}
                  <Button
                    size="small"
                    disabled={locked}
                    danger={proposal.baseVersion !== document?.version}
                    onClick={() => void rejectProposal(proposal)}
                  >
                    {proposal.baseVersion === document?.version ? '不采用' : '移除'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className={`office-document-workspace${format === 'pptx' ? ' is-pptx' : ''}`}>
        <Dropdown
          trigger={['contextMenu']}
          classNames={{ root: 'office-float-dropdown' }}
          disabled={!onRequestAgentEdit || !target}
          menu={{
            items: [
              {
                key: 'selection',
                label: `当前范围：${target?.label ?? ''}`,
                disabled: true
              },
              { type: 'divider' },
              {
                key: 'add-annotation',
                icon: <MessageSquarePlus size={14} aria-hidden />,
                label: dirty || locked ? '保存后添加修改批注' : '添加修改批注',
                disabled:
                  dirty || locked || !collaborationId || !onAddModificationAnnotation || !target
              },
              {
                key: 'ai-analysis',
                icon: <Sparkles size={14} aria-hidden />,
                label: selection.region
                  ? '只分析此 PDF 区域'
                  : pdfSourceReference
                    ? '只分析此 PDF 页面'
                    : '只分析此范围',
                disabled: locked
              },
              ...(!pdfSourceReference
                ? [
                    { key: 'ai-direct', label: '直接修改并保存', disabled: locked },
                    { key: 'ai-preview', label: '生成修改建议', disabled: locked }
                  ]
                : [])
            ],
            onClick: ({ key }) => {
              if (key === 'add-annotation' && target && !dirty && !locked)
                setAnnotationEditor({ selection: target, text: '' });
              if (target && !locked) {
                const intent =
                  key === 'ai-analysis'
                    ? 'analysis'
                    : key === 'ai-direct'
                      ? 'direct'
                      : key === 'ai-preview'
                        ? 'preview'
                        : undefined;
                if (intent) onRequestAgentEdit?.(target, targetAnnotations, intent);
              }
            }
          }}
        >
          <div
            className={`office-preview-stage${format === 'pptx' ? ' is-pptx' : ''}`}
            aria-label="文档预览"
            aria-busy={loading || Boolean(busy) || (format === 'pptx' && !svg && !renderError)}
          >
            {loading ? (
              <div className="office-preview-state" role="status">
                <Spin />
                <p>正在打开文档…</p>
              </div>
            ) : !document ? (
              <div className="office-preview-state">无法打开这份文档，请重试。</div>
            ) : renderError ? (
              <div className="office-preview-state" role="alert">
                <p>{renderError}</p>
                <Button onClick={() => setRenderRetry((value) => value + 1)}>重试本页</Button>
              </div>
            ) : format === 'pptx' && !slide && document.generation ? (
              <div className="office-preview-state" role="status">
                <p>大纲已就绪，生成的页面会依次显示在这里。</p>
                <Button onClick={() => setEditingOutline(true)}>查看模板与大纲</Button>
              </div>
            ) : format === 'pptx' && !svg ? (
              <div className="office-preview-state" role="status">
                <Spin />
                <p>正在渲染幻灯片…</p>
              </div>
            ) : format === 'pptx' && slide ? (
              <OfficePptEditor
                session={session}
                zoom={zoom / 100}
                slide={slide}
                svg={svg}
                label={label}
                onSelection={setSelection}
                focusedElementId={selection.elementId}
                annotations={documentAnnotations}
                submittedAnnotationIds={submittedAnnotationIds}
                proposalReviewScopes={pendingProposalReviewScopes}
                selectionForElement={(item) =>
                  completeTarget(
                    {
                      slideId: slide.slideId,
                      elementId: item?.elementId,
                      label: item ? `${label} · ${officeElementLabel(item)}` : label
                    },
                    label
                  )
                }
                onReferenceSelection={(value, items) => onRequestAgentEdit?.(value, items)}
                onReferenceSelections={onRequestAgentEdits}
                onAddAnnotation={onAddModificationAnnotation}
                onUpdateAnnotation={onUpdateModificationAnnotation}
                onRebindAnnotation={onRebindModificationAnnotation}
                onDeleteAnnotation={onDeleteModificationAnnotation}
                proposalElementIds={activeProposalElementIds}
                reviewOverlay={
                  !externalProposalReview && (proposalDecision || activeProposal) ? (
                    <>
                      {proposalDecision ? (
                        <OfficePptProposalDecisionNotice
                          message={proposalDecision}
                          elevated={Boolean(activeProposal)}
                        />
                      ) : null}
                      {activeProposal ? (
                        <OfficePptProposalReview
                          proposal={activeProposal}
                          before={inspect}
                          currentVersion={document.version}
                          index={activeProposalIndex}
                          total={pendingProposals.length}
                          dirty={
                            !officeProposalDraftCompatible(activeProposal, {
                              dirty,
                              digest: document.digest,
                              draftSequence: session.draftSequence
                            })
                          }
                          locked={locked}
                          busy={busy}
                          changeCount={activeProposalChanges.length}
                          expanded={proposalReviewExpanded}
                          onExpandedChange={setProposalReviewExpanded}
                          onPrevious={() => setProposalIndex((value) => Math.max(0, value - 1))}
                          onNext={() =>
                            setProposalIndex((value) =>
                              Math.min(pendingProposals.length - 1, value + 1)
                            )
                          }
                          onNavigateChange={(key) =>
                            navigateProposalChange(activeProposal.proposalId, key)
                          }
                          onConfirm={() => confirmProposal(activeProposal)}
                          onReject={() => void rejectProposal(activeProposal)}
                        />
                      ) : null}
                    </>
                  ) : undefined
                }
              />
            ) : format === 'docx' ? (
              <OfficeTextEditor
                session={session}
                onSelection={setSelection}
                fitWidth={fitWordWidth}
                mode={wordMode}
                inlineProposal={inlineProposal}
                {...collaboration}
              />
            ) : format === 'xlsx' ? (
              <OfficeSheetEditor
                session={session}
                onSelection={setSelection}
                inlineProposal={inlineProposal}
                {...collaboration}
              />
            ) : sourceFormat ? (
              <OfficeSourceEditor
                actionsContainer={actionsContainer}
                session={session}
                proposal={activeProposal}
                proposalIndex={activeProposalIndex}
                proposalTotal={pendingProposals.length}
                onPreviousProposal={() => setProposalIndex((value) => Math.max(0, value - 1))}
                onNextProposal={() =>
                  setProposalIndex((value) => Math.min(pendingProposals.length - 1, value + 1))
                }
                onConfirmProposal={(acceptedPatchIndexes) =>
                  activeProposal && void confirmProposal(activeProposal, acceptedPatchIndexes)
                }
                onRejectProposal={() => activeProposal && void rejectProposal(activeProposal)}
                onSelection={setSelection}
                focusRequest={focusRequest}
                onReference={
                  onRequestAgentEdit || onRequestAgentEdits
                    ? (value) => {
                        const reference = completeTarget(value);
                        if (!reference) return;
                        if (onRequestAgentEdit) onRequestAgentEdit(reference, []);
                        else onRequestAgentEdits?.([reference]);
                      }
                    : undefined
                }
              />
            ) : (
              <Suspense fallback={<Spin />}>
                <OfficePdfEditor session={session} onSelection={setSelection} {...collaboration} />
              </Suspense>
            )}
          </div>
        </Dropdown>
        {format === 'pptx' && document && slides.length > 0 ? (
          <OfficeSlideThumbnails
            key={document.documentId}
            hidden={!thumbnailsVisible}
            slides={slides}
            selected={index}
            activeSvg={svg}
            renderSlide={renderSlide}
            onSelect={(value) => {
              setSlideIndex(value);
              setSelection({});
            }}
            actions={{
              disabled: dirty || locked || format !== 'pptx',
              onReference:
                onRequestAgentEdit || onRequestAgentEdits
                  ? (positions) => {
                      if (dirty || locked) return;
                      const references = positions.flatMap((position) => {
                        const referencedSlide = slides[position];
                        if (!referencedSlide) return [];
                        const title =
                          referencedSlide.elements.find((item) => item.text)?.text || '幻灯片';
                        const reference = completeTarget({
                          slideId: referencedSlide.slideId,
                          label: `第 ${position + 1} 页：${title}`
                        });
                        return reference ? [reference] : [];
                      });
                      if (references.length === 1) onRequestAgentEdit?.(references[0]!);
                      else if (references.length > 1) onRequestAgentEdits?.(references);
                    }
                  : undefined,
              onInsertAfter: (position) => {
                if (locked) return;
                void session.run('transact', {
                  commands: [
                    {
                      type: 'duplicateSlide',
                      clientRef: createClientCorrelationToken(),
                      sourceSlideId: slides[position]?.slideId,
                      afterSlideId: slides[position]?.slideId
                    }
                  ]
                });
              },
              onMoveUp: (position) => {
                if (locked || position === 0) return;
                void session.run('transact', {
                  commands: [
                    {
                      type: 'moveSlide',
                      slideId: slides[position]!.slideId,
                      ...(position > 1 ? { afterSlideId: slides[position - 2]!.slideId } : {})
                    }
                  ]
                });
              },
              onMoveDown: (position) => {
                if (locked || position >= slides.length - 1) return;
                void session.run('transact', {
                  commands: [
                    {
                      type: 'moveSlide',
                      slideId: slides[position]!.slideId,
                      afterSlideId: slides[position + 1]!.slideId
                    }
                  ]
                });
              },
              onDelete: (position) => {
                if (locked || slides.length <= 1) return;
                const slideId = slides[position]!.slideId;
                modal.confirm({
                  title: `删除第 ${position + 1} 页？`,
                  content: '可通过撤销恢复。',
                  okText: '删除',
                  cancelText: '取消',
                  okButtonProps: { danger: true },
                  onOk: () =>
                    session.run('transact', { commands: [{ type: 'deleteSlide', slideId }] })
                });
              }
            }}
          />
        ) : null}
      </div>
      <Modal
        open={pdfExportOpen}
        title="导出 PDF 选项"
        okText="导出 PDF"
        cancelText="取消"
        rootClassName="office-float-modal"
        destroyOnHidden
        okButtonProps={{ disabled: Boolean(pdfExportRequestResult.error) }}
        onCancel={() => setPdfExportOpen(false)}
        onOk={() => {
          setPdfExportOpen(false);
          void session.run('export', {
            targetFormat: 'pdf',
            ...(pdfExportRequestResult.options ? { options: pdfExportRequestResult.options } : {})
          });
        }}
      >
        <div className="office-pdf-export-options">
          <p className="office-pdf-export-hint">
            {format === 'pptx'
              ? '按可见幻灯片序号选择范围（隐藏页不计）；留空导出全部。'
              : format === 'xlsx'
                ? '选择要导出的工作表并设置纸张；留空导出全部。'
                : '页码按导出时的排版结果计算；留空导出全部。'}
          </p>
          {format !== 'xlsx' ? (
            <div className="office-pdf-export-field">
              <span>页码范围</span>
              <Space>
                <Input
                  aria-label="页码起点"
                  inputMode="numeric"
                  placeholder="1"
                  value={pdfRange.from}
                  onChange={(event) =>
                    setPdfRange((previous) => ({ ...previous, from: event.target.value }))
                  }
                />
                <span>至</span>
                <Input
                  aria-label="页码终点"
                  inputMode="numeric"
                  placeholder="末页"
                  value={pdfRange.to}
                  onChange={(event) =>
                    setPdfRange((previous) => ({ ...previous, to: event.target.value }))
                  }
                />
              </Space>
            </div>
          ) : null}
          {format === 'xlsx' ? (
            <div className="office-pdf-export-field">
              <span>工作表</span>
              <AntSelect
                aria-label="导出工作表"
                mode="multiple"
                placeholder="全部工作表"
                value={pdfSheetIds}
                onChange={setPdfSheetIds}
                options={(inspect?.sheets ?? []).map((sheet) => ({
                  value: sheet.sheetId,
                  label: sheet.name
                }))}
              />
            </div>
          ) : null}
          {format !== 'pptx' ? (
            <div className="office-pdf-export-field">
              <span>纸张方向</span>
              <AntSelect
                aria-label="纸张方向"
                value={pdfOrientation}
                onChange={setPdfOrientation}
                options={[
                  { value: 'default', label: '用文档设置' },
                  { value: 'portrait', label: '纵向' },
                  { value: 'landscape', label: '横向' }
                ]}
              />
            </div>
          ) : null}
          {format !== 'pptx' ? (
            <div className="office-pdf-export-field">
              <span>页边距（毫米）</span>
              <Space>
                {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                  <Input
                    key={side}
                    aria-label={`页边距${
                      side === 'top'
                        ? '上'
                        : side === 'right'
                          ? '右'
                          : side === 'bottom'
                            ? '下'
                            : '左'
                    }`}
                    inputMode="decimal"
                    placeholder={
                      side === 'top'
                        ? '上'
                        : side === 'right'
                          ? '右'
                          : side === 'bottom'
                            ? '下'
                            : '左'
                    }
                    value={pdfMargins[side]}
                    onChange={(event) =>
                      setPdfMargins((previous) => ({ ...previous, [side]: event.target.value }))
                    }
                  />
                ))}
              </Space>
            </div>
          ) : null}
          {pdfExportRequestResult.error ? (
            <Alert type="error" title={pdfExportRequestResult.error} />
          ) : null}
        </div>
      </Modal>
      <Modal
        open={Boolean(annotationEditor)}
        title={annotationEditor?.id ? '编辑修改批注' : '添加修改批注'}
        okText="保存批注"
        cancelText="取消"
        rootClassName="office-float-modal"
        destroyOnHidden
        okButtonProps={{ disabled: !annotationEditor?.text.trim() }}
        onCancel={() => setAnnotationEditor(undefined)}
        onOk={() => {
          if (!annotationEditor?.text.trim()) return;
          if (annotationEditor.id)
            onUpdateModificationAnnotation?.(annotationEditor.id, annotationEditor.text);
          else onAddModificationAnnotation?.(annotationEditor.selection, annotationEditor.text);
          setAnnotationEditor(undefined);
        }}
      >
        <label className="office-modification-annotation-editor">
          <span>修改批注内容</span>
          <Input.TextArea
            aria-label="修改批注内容"
            autoFocus
            maxLength={1000}
            rows={4}
            placeholder="例如：标题更简洁，保留现有配色…"
            value={annotationEditor?.text ?? ''}
            onChange={(event) =>
              setAnnotationEditor((current) =>
                current ? { ...current, text: event.target.value } : current
              )
            }
          />
        </label>
      </Modal>
    </section>
  );
}
