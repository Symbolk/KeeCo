import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Select as AntSelect, Popover, Button as TextButton } from '@keeco/components/basic';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChartColumn,
  ImagePlus,
  Italic,
  Lightbulb,
  MessageSquareText,
  Paintbrush,
  Palette,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Underline,
  X
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { uploadAgentAttachment } from '../api/agentAttachments';
import { createClientCorrelationToken } from '../api/idempotency';
import {
  invokeOffice,
  sameOfficeSelection,
  sameOfficeSelectionLocation,
  type OfficeCommand,
  type OfficeElement,
  type OfficeModificationAnnotation,
  type OfficeReviewScope,
  type OfficeSelection,
  type OfficeSlide,
  type OfficeThemeInfo
} from '../api/office';
import { OfficeChartComposer } from './OfficeChartComposer';
import { OfficePptAdvancedTools } from './OfficePptAdvancedTools';
import { OfficeRibbon } from './OfficeRibbon';
import {
  OfficeColorPicker,
  OfficeThemeAuthoring,
  OfficeThemeGallery,
  type OfficeThemePagePreview
} from './OfficeStylePickers';
import { officeVisibleSlides } from './officeGeneration';
import { pptTextCommands } from './officeTextEdit';
import type { OfficeSession } from './useOfficeSession';

interface Props {
  zoom?: number;
  toolsVisible?: boolean;
  session: OfficeSession;
  slide: OfficeSlide;
  svg: string;
  label: string;
  onSelection: (target: Partial<OfficeSelection>) => void;
  focusedElementId?: string;
  annotations?: OfficeModificationAnnotation[];
  selectionForElement: (element?: OfficeElement) => OfficeSelection | undefined;
  onReferenceSelection?: (
    selection: OfficeSelection,
    annotations?: OfficeModificationAnnotation[]
  ) => void;
  onReferenceSelections?: (selections: OfficeSelection[]) => void;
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
  submittedAnnotationIds?: string[];
  proposalReviewScopes?: OfficeReviewScope[];
  proposalElementIds?: string[];
  reviewOverlay?: ReactNode;
}
type Bounds = { xEmu: number; yEmu: number; cxEmu: number; cyEmu: number };
type AnnotationPanel = {
  elementId: string;
  mode: 'list' | 'compose';
  annotationId?: string;
  text: string;
};
const geometry = (element: OfficeElement): Bounds => ({
  xEmu: element.xEmu ?? 0,
  yEmu: element.yEmu ?? 0,
  cxEmu: element.cxEmu ?? 0,
  cyEmu: element.cyEmu ?? 0
});

/** Mirrors the kernel's DECK_THEMES; replaced by live capabilities when the
 * plugin answers, so a new built-in theme needs no frontend change. */
const FALLBACK_THEMES: Record<string, OfficeThemeInfo> = {
  business: {
    label: '简约商务',
    ink: '19344B',
    accent: '396FC5',
    paper: 'FFFFFF',
    soft: 'EEF3FA',
    muted: '5E7288'
  },
  training: {
    label: '培训讲义',
    ink: '214A43',
    accent: '368476',
    paper: 'FCFAF5',
    soft: 'EAF1EA',
    muted: '63766A'
  },
  report: {
    label: '项目汇报',
    ink: '202B46',
    accent: '327E99',
    paper: 'F8FAFD',
    soft: 'E7EEF6',
    muted: '64758E'
  },
  tech: {
    label: '科技紫',
    ink: '141433',
    accent: '6C5CE7',
    paper: 'FFFFFF',
    soft: 'F0EEFC',
    muted: '6B6A8F'
  },
  vibrant: {
    label: '活力暖橙',
    ink: '5C2E0D',
    accent: 'E8590C',
    paper: 'FFFDF8',
    soft: 'FFF0E0',
    muted: '8A6A55'
  },
  finance: {
    label: '稳健墨绿',
    ink: '1F3325',
    accent: '2F9E44',
    paper: 'FFFFFF',
    soft: 'E6F4EA',
    muted: '5E7A64'
  },
  government: {
    label: '政务庄重',
    ink: '33201C',
    accent: 'AF1E2D',
    paper: 'FFFCF8',
    soft: 'F7E9E6',
    muted: '7A5F58'
  },
  medical: {
    label: '医疗健康',
    ink: '123F4B',
    accent: '1590A8',
    paper: 'F9FDFE',
    soft: 'E2F4F7',
    muted: '5F7E86'
  },
  education: {
    label: '教育学堂',
    ink: '27364B',
    accent: '2D6CDF',
    paper: 'FDFCF8',
    soft: 'E9EFFA',
    muted: '5F6C82'
  },
  legal: {
    label: '法务严谨',
    ink: '2B2F36',
    accent: '3E5C76',
    paper: 'FFFFFF',
    soft: 'EAEEF2',
    muted: '63696F'
  },
  industrial: {
    label: '智能制造',
    ink: '22262B',
    accent: 'DB7A18',
    paper: 'FBFAF8',
    soft: 'F5EDE2',
    muted: '6E6A63'
  },
  luxury: {
    label: '轻奢雅金',
    ink: '23201C',
    accent: '9C7C3C',
    paper: 'FFFEF9',
    soft: 'F4EDDE',
    muted: '7A6F5C'
  }
};
const EA_FONTS = ['微软雅黑', '宋体', '黑体', '楷体', '仿宋', '思源黑体'];
const LATIN_FONTS = ['Arial', 'Calibri', 'Segoe UI', 'Times New Roman', 'Georgia', 'Verdana'];
const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 56, 72];
const TEXT_COMMIT_DEBOUNCE = 500;

export function OfficePptEditor({
  session,
  zoom = 1,
  toolsVisible = true,
  slide,
  svg,
  label,
  onSelection,
  focusedElementId,
  annotations = [],
  selectionForElement,
  onReferenceSelection,
  onReferenceSelections,
  onAddAnnotation,
  onUpdateAnnotation,
  onRebindAnnotation,
  onDeleteAnnotation,
  submittedAnnotationIds = [],
  proposalReviewScopes = [],
  proposalElementIds = [],
  reviewOverlay
}: Props) {
  const [ribbon, setRibbon] = useState('开始');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editing, setEditing] = useState('');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [dragBounds, setDragBounds] = useState<{ id: string; bounds: Bounds }>();
  const [theme, setTheme] = useState('');
  const [draftText, setDraftText] = useState<{ id: string; text: string }>();
  const [annotationPanel, setAnnotationPanel] = useState<AnnotationPanel>();
  const [handoffNotice, setHandoffNotice] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const selectionAnchor = useRef('');
  const drag = useRef<
    | { id: string; x: number; y: number; start: Bounds; handle?: string; current: Bounds }
    | undefined
  >(undefined);
  const textTimers = useRef(new Map<string, number>());
  const inspect = session.document?.result?.inspect;
  const visibleSlides = officeVisibleSlides(session.document);
  const themes = useMemo(
    () => ({ ...FALLBACK_THEMES, ...(session.capabilities?.themes ?? {}) }),
    [session.capabilities?.themes]
  );
  const guides = useMemo(
    () =>
      Object.entries(session.capabilities?.guides ?? {}).filter(
        (entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].length > 0
      ),
    [session.capabilities?.guides]
  );
  const pageWidth = inspect?.pageWidthEmu ?? 9144000;
  const pageHeight = inspect?.pageHeightEmu ?? 5143500;
  const width = Math.max(0, Math.min(size.width, (size.height * pageWidth) / pageHeight)) * zoom;
  const height = (width * pageHeight) / pageWidth;
  const locked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  const frozen = Boolean(session.conflict || session.uncertain || session.awaitingRefresh);
  // Real-time editing: every finished gesture commits its own atomic revision
  // at once, so the inspected document is always the truth and there is no
  // staged draft layer and no separate save step.
  const projected = slide.elements.map((element) => {
    const next = { ...element };
    if (dragBounds?.id === element.elementId) Object.assign(next, dragBounds.bounds);
    return next;
  });
  const selected = selectedIds.at(-1) ?? '';
  const element =
    selectedIds.length === 1 ? projected.find((item) => item.elementId === selected) : undefined;
  const canDeleteSelection =
    selectedIds.length > 1 &&
    selectedIds.every((id) => {
      const item = projected.find((candidate) => candidate.elementId === id);
      return item && !item.parentId && ['shape', 'picture', 'table', 'chart'].includes(item.kind);
    });
  const draftSvg = useMemo(() => {
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const objects = [...parsed.querySelectorAll('[data-element]')];
    for (const original of slide.elements) {
      const node = objects.find((item) => item.getAttribute('data-element') === original.elementId);
      if (!node) continue;
      if (dragBounds?.id === original.elementId && original.cxEmu && original.cyEmu) {
        const x = (original.xEmu ?? 0) / 9525,
          y = (original.yEmu ?? 0) / 9525;
        node.setAttribute(
          'transform',
          `translate(${dragBounds.bounds.xEmu / 9525} ${dragBounds.bounds.yEmu / 9525}) scale(${dragBounds.bounds.cxEmu / original.cxEmu} ${dragBounds.bounds.cyEmu / original.cyEmu}) translate(${-x} ${-y})`
        );
      }
      if (
        editing === original.elementId ||
        (session.values[`text:${original.elementId}`] !== undefined &&
          session.values[`text:${original.elementId}`] !== original.text)
      )
        node.querySelector('text')?.setAttribute('visibility', 'hidden');
    }
    return new XMLSerializer().serializeToString(parsed);
  }, [svg, slide.elements, dragBounds, editing, session.values]);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ width: rect.width, height: rect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setEditing('');
    setSelectedIds([]);
    selectionAnchor.current = '';
    setDraftText(undefined);
    setAnnotationPanel(undefined);
  }, [slide.slideId]);
  useEffect(() => {
    if (focusedElementId) {
      setSelectedIds([focusedElementId]);
      selectionAnchor.current = focusedElementId;
    }
  }, [focusedElementId, slide.slideId]);
  useEffect(() => {
    setTheme('');
  }, [session.document?.version]);
  useEffect(() => {
    const timers = textTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);
  useEffect(() => {
    if (!handoffNotice) return;
    const timer = window.setTimeout(() => setHandoffNotice(''), 2200);
    return () => window.clearTimeout(timer);
  }, [handoffNotice]);

  const select = (item?: OfficeElement, mode: 'replace' | 'toggle' | 'range' = 'replace') => {
    const id = item?.elementId;
    const order = projected
      .filter((candidate) => candidate.transformEditable && !candidate.parentId)
      .map((candidate) => candidate.elementId);
    let next: string[] = id ? [id] : [];
    if (id && mode === 'toggle') {
      next = selectedIds.includes(id)
        ? selectedIds.filter((selectedId) => selectedId !== id)
        : [...selectedIds, id];
    } else if (
      id &&
      mode === 'range' &&
      selectionAnchor.current &&
      order.includes(selectionAnchor.current)
    ) {
      const start = order.indexOf(selectionAnchor.current);
      const end = order.indexOf(id);
      next = order.slice(Math.min(start, end), Math.max(start, end) + 1);
    }
    if (mode !== 'range' || !selectionAnchor.current) selectionAnchor.current = id ?? '';
    setSelectedIds(next);
    const single =
      next.length === 1
        ? projected.find((candidate) => candidate.elementId === next[0])
        : undefined;
    onSelection({
      slideId: slide.slideId,
      elementId: next.length === 1 ? next[0] : undefined,
      label:
        next.length > 1
          ? `${label} · ${next.length} 个对象`
          : single
            ? `${label} · ${single.name}`
            : label
    });
  };
  const referenceSelected = () => {
    const selections = selectedIds.flatMap((id) => {
      const item = projected.find((candidate) => candidate.elementId === id);
      const selection = item && selectionForElement(item);
      return selection ? [selection] : [];
    });
    if (!selections.length) return;
    if (selections.length > 16) {
      setHandoffNotice('一次最多引用 16 个对象，请缩小选区');
      return;
    }
    onReferenceSelections?.(selections);
    setHandoffNotice(`已引用 ${selections.length} 个对象，可在对话中补充要求`);
  };
  const apply = (key: string, commands: OfficeCommand[], value?: string) => {
    if (frozen) return;
    session.apply(key, commands, value);
  };
  const style = (patch: Record<string, unknown>) => {
    if (!element || locked) return;
    apply(`style:${element.elementId}`, [
      { type: 'setElementStyle', elementId: element.elementId, ...patch }
    ]);
  };
  const transform = (item: OfficeElement, bounds: Bounds) =>
    apply(`position:${item.elementId}`, [
      { type: 'setTransform', elementId: item.elementId, ...bounds }
    ]);
  const remove = () => {
    if (
      !element ||
      locked ||
      element.parentId ||
      !['shape', 'picture', 'table', 'chart'].includes(element.kind)
    )
      return;
    apply(`delete:${element.elementId}`, [{ type: 'deleteElement', elementId: element.elementId }]);
    setEditing('');
    select();
  };
  const removeMultiple = () => {
    if (!canDeleteSelection || locked) return;
    apply(
      `delete:selection:${createClientCorrelationToken()}`,
      selectedIds.map((elementId) => ({ type: 'deleteElement', elementId }))
    );
    select();
  };
  const add = (command: OfficeCommand) => {
    if (frozen) return;
    session.apply(`add:${createClientCorrelationToken()}`, [command]);
  };
  const insertImage = async (file?: File) => {
    if (!file || locked) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setHandoffNotice('仅支持 PNG 或 JPEG 图片');
      return;
    }
    setUploadingImage(true);
    try {
      const attachment = await uploadAgentAttachment(file);
      add({
        type: 'insertImage',
        slideId: slide.slideId,
        clientRef: createClientCorrelationToken(),
        assetId: attachment.id,
        name: file.name,
        xEmu: Math.round(pageWidth * 0.22),
        yEmu: Math.round(pageHeight * 0.2),
        cxEmu: Math.round(pageWidth * 0.56),
        cyEmu: Math.round(pageHeight * 0.56)
      });
      setHandoffNotice('图片已插入，可直接拖动和缩放');
    } catch {
      setHandoffNotice('图片上传失败，请重试');
    } finally {
      setUploadingImage(false);
      if (imageInput.current) imageInput.current.value = '';
    }
  };
  const themePalette = inspect?.theme ?? themes[theme] ?? themes.business;
  const authoringTheme = themePalette;

  const commitTextNow = (item: OfficeElement, text: string) => {
    const key = `text:${item.elementId}`;
    const timer = textTimers.current.get(key);
    if (timer) {
      window.clearTimeout(timer);
      textTimers.current.delete(key);
    }
    const original = slide.elements.find((candidate) => candidate.elementId === item.elementId);
    if (!original || frozen || (original.text === text && session.values[key] === undefined))
      return;
    apply(key, pptTextCommands(original, text), text);
  };
  const editText = (item: OfficeElement, text: string) => {
    setDraftText({ id: item.elementId, text });
    const key = `text:${item.elementId}`;
    const timer = textTimers.current.get(key);
    if (timer) window.clearTimeout(timer);
    textTimers.current.set(
      key,
      window.setTimeout(() => {
        textTimers.current.delete(key);
        commitTextNow(item, text);
      }, TEXT_COMMIT_DEBOUNCE)
    );
  };
  const finishText = (item: OfficeElement) => {
    if (draftText?.id === item.elementId) commitTextNow(item, draftText.text);
    setDraftText(undefined);
    setEditing('');
  };

  return (
    <div className={`office-ppt-editor${toolsVisible ? '' : ' is-tools-collapsed'}`}>
      <div className="office-ppt-commandbar">
        <OfficeRibbon
          tabs={['开始', '插入', '设计']}
          value={ribbon}
          onChange={setRibbon}
          label="演示文稿功能区"
        />
        <OfficePptAdvancedTools
          session={session}
          slide={slide}
          ribbon={ribbon}
          element={element}
          pageWidth={pageWidth}
          pageHeight={pageHeight}
          theme={theme}
        />
        <div className="office-edit-toolbar office-ribbon-panel" aria-label="幻灯片编辑工具">
          <span className="office-ribbon-group" hidden={ribbon !== '设计'}>
            <OfficeThemeGallery
              themes={themes}
              selected={theme}
              previewIdentity={`${session.document?.documentId}:${session.document?.version}:${session.document?.digest}:${slide.slideId}`}
              sourceSlideId={slide.slideId}
              sourceSvg={svg}
              disabled={locked}
              onPreview={async (key) => {
                const document = session.document;
                if (!document) throw new Error('文档尚未就绪');
                const samples: { slideId: string; label: string }[] = [];
                const addSample = (target: OfficeSlide | undefined, label: string) => {
                  if (target && !samples.some((sample) => sample.slideId === target.slideId)) {
                    samples.push({ slideId: target.slideId, label });
                  }
                };
                const currentNumber =
                  visibleSlides.findIndex((item) => item.slideId === slide.slideId) + 1;
                addSample(slide, currentNumber > 0 ? `当前页 · ${currentNumber}` : '当前页');
                addSample(visibleSlides[0], '首页 · 1');
                addSample(visibleSlides.at(-1), `末页 · ${visibleSlides.length}`);
                return Promise.all(
                  samples.map(async (sample): Promise<OfficeThemePagePreview> => {
                    const view = await invokeOffice('render', {
                      documentId: document.documentId,
                      slideId: sample.slideId,
                      theme: key,
                      baseVersion: document.version,
                      baseDigest: document.digest
                    });
                    if (
                      view.documentId !== document.documentId ||
                      view.version !== document.version ||
                      view.digest !== document.digest ||
                      view.result?.themePreview?.theme !== key ||
                      view.result.themePreview.sourceVersion !== document.version ||
                      !view.result.svg
                    )
                      throw new Error('候选预览与当前文档版本不一致，请重新选择');
                    return { ...sample, svg: view.result.svg };
                  })
                );
              }}
              onPreflight={async (key) => {
                const document = session.document;
                if (!document) throw new Error('文档尚未就绪');
                const allSlides = document.result?.inspect?.slides ?? [];
                const view = await invokeOffice('render', {
                  documentId: document.documentId,
                  theme: key,
                  preflight: true,
                  baseVersion: document.version,
                  baseDigest: document.digest
                });
                const checked = view.result?.themePreflight;
                if (
                  view.documentId !== document.documentId ||
                  view.version !== document.version ||
                  view.digest !== document.digest ||
                  checked?.theme !== key ||
                  checked.sourceVersion !== document.version ||
                  checked.sourceDigest !== document.digest ||
                  checked.totalSlides !== allSlides.length ||
                  checked.checkedSlides !== allSlides.length ||
                  !Array.isArray(checked.issues) ||
                  typeof checked.safeToApply !== 'boolean' ||
                  checked.issues.some(
                    (issue) =>
                      !allSlides.some((item) => item.slideId === issue.slideId) ||
                      !Number.isSafeInteger(issue.missingCount) ||
                      issue.missingCount < 0 ||
                      !Number.isSafeInteger(issue.overflowCount) ||
                      issue.overflowCount < 0 ||
                      !Number.isSafeInteger(issue.baselineMissingCount) ||
                      issue.baselineMissingCount < 0 ||
                      !Number.isSafeInteger(issue.baselineOverflowCount) ||
                      issue.baselineOverflowCount < 0 ||
                      !Number.isSafeInteger(issue.introducedMissingCount) ||
                      issue.introducedMissingCount < 0 ||
                      !Number.isSafeInteger(issue.introducedOverflowCount) ||
                      issue.introducedOverflowCount < 0 ||
                      !Number.isSafeInteger(issue.worsenedOverflowCount) ||
                      issue.worsenedOverflowCount < 0 ||
                      !Number.isSafeInteger(issue.unsupportedVisualCount) ||
                      issue.unsupportedVisualCount < 0
                  )
                )
                  throw new Error('全篇适配预检与当前文档版本不一致，请重新选择');
                return {
                  ...checked,
                  safeToApply:
                    checked.safeToApply &&
                    checked.issues.every(
                      (issue) =>
                        issue.introducedMissingCount === 0 &&
                        issue.introducedOverflowCount === 0 &&
                        issue.worsenedOverflowCount === 0
                    ),
                  issues: checked.issues.map((issue) => ({
                    ...issue,
                    label: `第 ${allSlides.findIndex((item) => item.slideId === issue.slideId) + 1} 页`
                  }))
                };
              }}
              onPick={async (key) => {
                const document = session.document;
                if (!document) return false;
                const saved = await session.apply(
                  'theme',
                  [{ type: 'applyTheme', theme: key }],
                  undefined,
                  {
                    version: document.version,
                    digest: document.digest
                  }
                );
                if (saved) setTheme(key);
                return saved ?? false;
              }}
            >
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                disabled={locked}
                aria-label="切换演示文稿视觉规范"
                type="text"
              >
                <Palette size={14} />
                视觉规范
              </TextButton>
            </OfficeThemeGallery>
            <OfficeThemeAuthoring
              theme={authoringTheme}
              masterBackground={inspect?.masterBackground}
              previewIdentity={`${session.document?.documentId}:${session.document?.version}:${session.document?.digest}:${slide.slideId}`}
              sourceSvg={svg}
              disabled={locked}
              onPreview={async (commands) => {
                const document = session.document;
                if (!document) throw new Error('文档尚未就绪');
                const view = await invokeOffice('render', {
                  documentId: document.documentId,
                  slideId: slide.slideId,
                  commands,
                  baseVersion: document.version,
                  baseDigest: document.digest
                });
                if (
                  view.documentId !== document.documentId ||
                  view.version !== document.version ||
                  view.digest !== document.digest ||
                  view.result?.themePreview?.sourceVersion !== document.version ||
                  JSON.stringify(view.result.themePreview.commands) !== JSON.stringify(commands) ||
                  !view.result.svg
                )
                  throw new Error('候选预览与当前文稿或调整项不一致，请重新预览');
                return view.result.svg;
              }}
              onPreflight={async (commands) => {
                const document = session.document;
                if (!document) throw new Error('文档尚未就绪');
                const allSlides = document.result?.inspect?.slides ?? [];
                const view = await invokeOffice('render', {
                  documentId: document.documentId,
                  commands,
                  preflight: true,
                  baseVersion: document.version,
                  baseDigest: document.digest
                });
                const checked = view.result?.themePreflight;
                if (
                  view.documentId !== document.documentId ||
                  view.version !== document.version ||
                  view.digest !== document.digest ||
                  checked?.sourceVersion !== document.version ||
                  checked.sourceDigest !== document.digest ||
                  JSON.stringify(checked.commands) !== JSON.stringify(commands) ||
                  checked.totalSlides !== allSlides.length ||
                  checked.checkedSlides !== allSlides.length ||
                  !Array.isArray(checked.issues) ||
                  typeof checked.safeToApply !== 'boolean' ||
                  checked.issues.some(
                    (issue) =>
                      !allSlides.some((item) => item.slideId === issue.slideId) ||
                      !Number.isSafeInteger(issue.missingCount) ||
                      !Number.isSafeInteger(issue.overflowCount) ||
                      !Number.isSafeInteger(issue.baselineMissingCount) ||
                      !Number.isSafeInteger(issue.baselineOverflowCount) ||
                      !Number.isSafeInteger(issue.introducedMissingCount) ||
                      !Number.isSafeInteger(issue.introducedOverflowCount) ||
                      !Number.isSafeInteger(issue.worsenedOverflowCount)
                  )
                )
                  throw new Error('全篇适配预检与当前文稿或调整项不一致，请重新预览');
                return {
                  ...checked,
                  safeToApply:
                    checked.safeToApply &&
                    checked.issues.every(
                      (issue) =>
                        issue.introducedMissingCount === 0 &&
                        issue.introducedOverflowCount === 0 &&
                        issue.worsenedOverflowCount === 0
                    ),
                  issues: checked.issues.map((issue) => ({
                    ...issue,
                    label: `第 ${allSlides.findIndex((item) => item.slideId === issue.slideId) + 1} 页`
                  }))
                };
              }}
              onApply={async (commands) => {
                const document = session.document;
                if (!document) return false;
                return (
                  (await session.apply('custom-theme', commands, undefined, {
                    version: document.version,
                    digest: document.digest
                  })) ?? false
                );
              }}
            >
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                disabled={locked}
                aria-label="品牌规范"
                type="text"
              >
                <Paintbrush size={14} />
                品牌规范
              </TextButton>
            </OfficeThemeAuthoring>
          </span>
          <span className="office-ribbon-group" hidden={ribbon !== '插入'}>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              disabled={locked}
              onClick={() =>
                add({
                  type: 'insertTextBox',
                  slideId: slide.slideId,
                  clientRef: createClientCorrelationToken(),
                  text: '输入文字',
                  xEmu: Math.round(pageWidth * 0.1),
                  yEmu: Math.round(pageHeight * 0.4),
                  cxEmu: Math.round(pageWidth * 0.5),
                  cyEmu: Math.round(pageHeight * 0.2)
                })
              }
              type="text"
            >
              <Type size={14} />
              文本框
            </TextButton>
            <input
              ref={imageInput}
              className="office-file-input"
              type="file"
              accept="image/png,image/jpeg"
              aria-label="选择要插入的图片"
              onChange={(event) => void insertImage(event.target.files?.[0])}
            />
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              disabled={locked || uploadingImage}
              aria-label="插入图片"
              onClick={() => imageInput.current?.click()}
              type="text"
            >
              <ImagePlus size={14} />
              {uploadingImage ? '上传中…' : '图片'}
            </TextButton>
            <OfficeChartComposer
              disabled={locked}
              onSubmit={(draft) =>
                add({
                  type: 'insertChart',
                  slideId: slide.slideId,
                  clientRef: createClientCorrelationToken(),
                  ...draft,
                  xEmu: Math.round(pageWidth * 0.14),
                  yEmu: Math.round(pageHeight * 0.19),
                  cxEmu: Math.round(pageWidth * 0.72),
                  cyEmu: Math.round(pageHeight * 0.64)
                })
              }
            >
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                disabled={locked}
                aria-label="插入图表"
                type="text"
              >
                <ChartColumn size={14} />
                图表
              </TextButton>
            </OfficeChartComposer>
          </span>
          <span className="office-ribbon-group" hidden={ribbon !== '开始'}>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              disabled={locked}
              onClick={() =>
                add({
                  type: 'duplicateSlide',
                  clientRef: createClientCorrelationToken(),
                  sourceSlideId: slide.slideId,
                  afterSlideId: slide.slideId
                })
              }
              type="text"
            >
              <Plus size={14} />
              沿用版式
            </TextButton>
            <AntSelect
              aria-label="页面操作"
              value=""
              disabled={locked}
              onChange={(selectedValue) => {
                const slides = visibleSlides,
                  index = slides.findIndex((item) => item.slideId === slide.slideId);
                if (selectedValue === 'up')
                  add({
                    type: 'moveSlide',
                    slideId: slide.slideId,
                    ...(index > 1 ? { afterSlideId: slides[index - 2]!.slideId } : {})
                  });
                else if (selectedValue === 'down')
                  add({
                    type: 'moveSlide',
                    slideId: slide.slideId,
                    afterSlideId: slides[index + 1]!.slideId
                  });
              }}
              options={[
                { value: '', label: <>页面操作</> },
                {
                  value: 'up',
                  disabled: visibleSlides[0]?.slideId === slide.slideId,
                  label: <>上移一页</>
                },
                {
                  value: 'down',
                  disabled: visibleSlides.at(-1)?.slideId === slide.slideId,
                  label: <>下移一页</>
                }
              ]}
            />
            <ConfirmActionButton
              aria-label="删除本页"
              confirmContent="删除当前幻灯片，可通过撤销恢复。"
              disabled={locked || visibleSlides.length < 2}
              icon={<Trash2 size={14} />}
              onConfirm={() => add({ type: 'deleteSlide', slideId: slide.slideId })}
            />
          </span>
          {guides.length ? (
            <Popover
              trigger="click"
              placement="bottomRight"
              classNames={{ root: 'office-float-overlay office-guides-overlay' }}
              content={
                <div className="office-guides-popover" aria-label="排版技巧">
                  {guides.map(([title, items]) => (
                    <section key={title}>
                      <strong>{title}</strong>
                      <ul>
                        {items.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              }
            >
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                aria-label="查看排版技巧"
                type="text"
              >
                <Lightbulb size={14} />
                技巧
              </TextButton>
            </Popover>
          ) : null}
        </div>
      </div>
      {selectedIds.length > 1 ? (
        <div className="office-edit-toolbar is-contextual" aria-label="多选对象操作">
          <span className="office-edit-object-name">已选 {selectedIds.length} 个对象</span>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={locked || !onReferenceSelections}
            onClick={referenceSelected}
            type="text"
          >
            <Sparkles size={14} />
            引用选中
          </TextButton>
          <ConfirmActionButton
            htmlType="button"
            aria-label="删除选中对象"
            disabled={locked || !canDeleteSelection}
            onConfirm={removeMultiple}
            type="text"
          >
            <Trash2 size={14} />
          </ConfirmActionButton>
        </div>
      ) : null}
      {element ? (
        <div className="office-edit-toolbar is-contextual" aria-label="选中对象属性">
          <span className="office-edit-object-name" title={element.name}>
            {element.name}
          </span>
          <i className="office-toolbar-divider" aria-hidden />
          {element.capability === 'editableVerified' && element.paragraphs.length > 0 ? (
            <>
              <AntSelect
                aria-label="字号"
                value={String(element.fontSizePt ?? 18)}
                disabled={locked}
                onChange={(selectedValue) => {
                  const value = Number(selectedValue);
                  if (value >= 1 && value <= 400) style({ fontSizePt: value });
                }}
                options={[
                  ...(FONT_SIZES.includes(element.fontSizePt ?? 18)
                    ? FONT_SIZES
                    : [element.fontSizePt ?? 18, ...FONT_SIZES]
                  ).map((value) => ({ value: String(value), label: <>{value}</> }))
                ]}
              />
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                aria-label="加粗"
                aria-pressed={Boolean(element.bold)}
                disabled={locked}
                onClick={() => style({ bold: !element.bold })}
                type="text"
              >
                <Bold size={14} />
              </TextButton>
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                aria-label="斜体"
                aria-pressed={Boolean(element.italic)}
                disabled={locked}
                onClick={() => style({ italic: !element.italic })}
                type="text"
              >
                <Italic size={14} />
              </TextButton>
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                aria-label="下划线"
                aria-pressed={Boolean(element.underline)}
                disabled={locked}
                onClick={() => style({ underline: !element.underline })}
                type="text"
              >
                <Underline size={14} />
              </TextButton>
              <AntSelect
                aria-label="中文字体"
                value={String(element.fontEa ?? '')}
                disabled={locked}
                onChange={(selectedValue) => style({ fontEa: selectedValue })}
                options={[
                  { value: '', label: <>中文 · 跟随主题</> },
                  ...EA_FONTS.map((font) => ({ value: String(font), label: <>{font}</> }))
                ]}
              />
              <AntSelect
                aria-label="西文字体"
                value={String(element.fontLatin ?? '')}
                disabled={locked}
                onChange={(selectedValue) => style({ fontLatin: selectedValue })}
                options={[
                  { value: '', label: <>西文 · 跟随主题</> },
                  ...LATIN_FONTS.map((font) => ({ value: String(font), label: <>{font}</> }))
                ]}
              />
              <OfficeColorPicker
                label="文字颜色"
                value={element.textColor}
                theme={themePalette}
                disabled={locked}
                onChange={(color) => style({ textColor: color ?? '#19344B' })}
              >
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  aria-label="文字颜色"
                  disabled={locked}
                  type="text"
                >
                  <span className="office-color-dot" aria-hidden>
                    <span
                      className="office-color-dot-fill"
                      style={{ background: element.textColor ?? '#19344B' }}
                    />
                  </span>
                  字色
                </TextButton>
              </OfficeColorPicker>
              {(
                [
                  ['left', AlignLeft, '左对齐'],
                  ['center', AlignCenter, '居中'],
                  ['right', AlignRight, '右对齐']
                ] as const
              ).map(([align, Icon, title]) => (
                <TextButton
                  autoInsertSpace={false}
                  key={align}
                  htmlType="button"
                  aria-label={title}
                  aria-pressed={(element.align ?? 'left') === align}
                  disabled={locked}
                  onClick={() => style({ align })}
                  type="text"
                >
                  <Icon size={14} />
                </TextButton>
              ))}
            </>
          ) : null}
          {element.kind === 'shape' && !element.parentId ? (
            <OfficeColorPicker
              label="填充颜色"
              value={element.fillColor === 'transparent' ? undefined : element.fillColor}
              theme={themePalette}
              disabled={locked}
              allowTransparent
              onChange={(color) => style({ fillColor: color ?? 'transparent' })}
            >
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                aria-label="填充颜色"
                disabled={locked}
                type="text"
              >
                <span className="office-color-dot" aria-hidden>
                  <span
                    className="office-color-dot-fill"
                    style={{
                      background:
                        element.fillColor === 'transparent'
                          ? 'linear-gradient(45deg, #d9dde3 25%, transparent 25%, transparent 75%, #d9dde3 75%)'
                          : (element.fillColor ?? '#ffffff')
                    }}
                  />
                </span>
                填充
              </TextButton>
            </OfficeColorPicker>
          ) : null}
          {element.kind === 'chart' && element.chart ? (
            <OfficeChartComposer
              element={element}
              disabled={locked}
              onSubmit={(draft) =>
                apply(`chart:${element.elementId}`, [
                  { type: 'setChartData', elementId: element.elementId, ...draft }
                ])
              }
            >
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                disabled={locked}
                aria-label="编辑图表数据"
                type="text"
              >
                <ChartColumn size={14} />
                编辑数据
              </TextButton>
            </OfficeChartComposer>
          ) : null}
          <i className="office-toolbar-divider" aria-hidden />
          <ConfirmActionButton
            htmlType="button"
            aria-label="删除选中对象"
            disabled={
              locked ||
              Boolean(element.parentId) ||
              !['shape', 'picture', 'table', 'chart'].includes(element.kind)
            }
            onConfirm={remove}
            type="text"
          >
            <Trash2 size={14} />
          </ConfirmActionButton>
        </div>
      ) : null}
      <div ref={frame} className="office-ppt-edit-frame">
        <div
          className="office-ppt-board"
          style={{
            width: width || '100%',
            height: height || 'auto',
            aspectRatio: `${pageWidth}/${pageHeight}`
          }}
        >
          <img
            className="office-preview-slide"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(draftSvg)}`}
            alt={label}
            draggable={false}
            onClick={() => {
              if (editing) finishText(projected.find((item) => item.elementId === editing)!);
              setEditing('');
              select();
            }}
          />
          {projected.map((item) => {
            if (!item.transformEditable || !item.cxEmu || !item.cyEmu || item.parentId) return null;
            const textEditable =
              item.capability === 'editableVerified' && item.paragraphs.length > 0;
            const annotationTarget = selectionForElement(item);
            const locatedAnnotations = annotationTarget
              ? annotations.filter(
                  (annotation) =>
                    annotation.status === 'open' &&
                    sameOfficeSelectionLocation(annotation.selection, annotationTarget)
                )
              : [];
            const currentAnnotations = annotationTarget
              ? locatedAnnotations.filter((annotation) =>
                  sameOfficeSelection(annotation.selection, annotationTarget)
                )
              : [];
            const submittedCurrentAnnotations = currentAnnotations.filter((annotation) =>
              submittedAnnotationIds.includes(annotation.id)
            );
            const annotationUnderReview = submittedCurrentAnnotations.some((annotation) =>
              proposalReviewScopes.some((scope) => sameOfficeSelection(annotation.selection, scope))
            );
            const annotationProcessing =
              submittedCurrentAnnotations.length > 0 && !annotationUnderReview;
            const rect: CSSProperties = {
              left: `${((item.xEmu ?? 0) * 100) / pageWidth}%`,
              top: `${((item.yEmu ?? 0) * 100) / pageHeight}%`,
              width: `${(item.cxEmu * 100) / pageWidth}%`,
              height: `${(item.cyEmu * 100) / pageHeight}%`
            };
            const pendingText = session.values[`text:${item.elementId}`];
            const draftValue =
              draftText?.id === item.elementId ? draftText.text : (pendingText ?? item.text);
            const textStyle: CSSProperties = {
              fontSize: Math.max(8, ((item.fontSizePt ?? 18) * 12700 * width) / pageWidth),
              color: item.textColor,
              fontWeight: item.bold ? 700 : 400,
              fontStyle: item.italic ? 'italic' : 'normal',
              textDecoration: item.underline ? 'underline' : undefined,
              fontFamily: [
                item.fontEa,
                item.fontLatin,
                'PingFang SC',
                'Microsoft YaHei',
                'sans-serif'
              ]
                .filter(Boolean)
                .join(', '),
              textAlign: item.align,
              lineHeight: 1.2,
              whiteSpace: 'pre-wrap',
              background:
                item.fillColor && item.fillColor !== 'transparent' ? item.fillColor : '#ffffff'
            };
            return (
              <div
                key={item.elementId}
                className={`office-ppt-object${selectedIds.includes(item.elementId) ? ' is-selected' : ''}${editing === item.elementId ? ' is-editing' : ''}${proposalElementIds.includes(item.elementId) ? ' has-ai-proposal' : ''}`}
                style={rect}
              >
                {editing === item.elementId ? (
                  <textarea
                    autoFocus
                    aria-label={`编辑 ${item.name}`}
                    className="office-ppt-text-input"
                    style={textStyle}
                    disabled={frozen}
                    value={draftValue}
                    onChange={(event) => editText(item, event.target.value)}
                    onBlur={() => finishText(item)}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Escape' ||
                        (event.key === 'Enter' && (event.metaKey || event.ctrlKey))
                      ) {
                        event.preventDefault();
                        finishText(item);
                      }
                    }}
                  />
                ) : (
                  <>
                    <TextButton
                      autoInsertSpace={false}
                      htmlType="button"
                      className="office-ppt-hit-target"
                      aria-label={`选择 ${item.name}`}
                      aria-pressed={selectedIds.includes(item.elementId)}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey) select(item, 'toggle');
                        else if (event.shiftKey) select(item, 'range');
                        else select(item);
                      }}
                      onDoubleClick={() => {
                        if (textEditable && !frozen) {
                          select(item);
                          setDraftText({ id: item.elementId, text: pendingText ?? item.text });
                          setEditing(item.elementId);
                        }
                      }}
                      onPointerDown={(event) => {
                        if (event.button !== 0 || locked || editing) return;
                        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                        select(item);
                        drag.current = {
                          id: item.elementId,
                          x: event.clientX,
                          y: event.clientY,
                          start: geometry(item),
                          current: geometry(item)
                        };
                        event.currentTarget.setPointerCapture(event.pointerId);
                      }}
                      onPointerMove={(event) => {
                        const moving = drag.current;
                        if (!moving || moving.id !== item.elementId || !width) return;
                        const dx = Math.round(((event.clientX - moving.x) * pageWidth) / width),
                          dy = Math.round(((event.clientY - moving.y) * pageHeight) / height);
                        moving.current = {
                          ...moving.start,
                          xEmu: moving.start.xEmu + dx,
                          yEmu: moving.start.yEmu + dy
                        };
                        setDragBounds({ id: item.elementId, bounds: moving.current });
                      }}
                      onPointerUp={(event) => {
                        const moving = drag.current;
                        if (
                          moving?.id === item.elementId &&
                          (moving.current.xEmu !== moving.start.xEmu ||
                            moving.current.yEmu !== moving.start.yEmu)
                        )
                          transform(item, moving.current);
                        drag.current = undefined;
                        setDragBounds(undefined);
                        if (event.currentTarget.hasPointerCapture(event.pointerId))
                          event.currentTarget.releasePointerCapture(event.pointerId);
                      }}
                      onLostPointerCapture={() => {
                        drag.current = undefined;
                        setDragBounds(undefined);
                      }}
                      onKeyDown={(event) => {
                        if (locked && !(event.key === 'Enter' && textEditable && !frozen)) return;
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          select();
                          return;
                        }
                        if (
                          event.key === ' ' &&
                          (event.metaKey || event.ctrlKey || event.shiftKey)
                        ) {
                          event.preventDefault();
                          select(item, event.shiftKey ? 'range' : 'toggle');
                          return;
                        }
                        if (event.key === 'Enter' && textEditable) {
                          event.preventDefault();
                          setDraftText({ id: item.elementId, text: pendingText ?? item.text });
                          setEditing(item.elementId);
                          return;
                        }
                        if (event.key === 'Delete' || event.key === 'Backspace') {
                          event.preventDefault();
                          if (selectedIds.length > 1) removeMultiple();
                          else remove();
                          return;
                        }
                        const step = 9525 * (event.shiftKey ? 10 : 1),
                          bounds = geometry(item);
                        if (event.key === 'ArrowLeft') bounds.xEmu -= step;
                        else if (event.key === 'ArrowRight') bounds.xEmu += step;
                        else if (event.key === 'ArrowUp') bounds.yEmu -= step;
                        else if (event.key === 'ArrowDown') bounds.yEmu += step;
                        else return;
                        event.preventDefault();
                        transform(item, bounds);
                      }}
                      type="text"
                    />
                    {pendingText !== undefined && pendingText !== item.text ? (
                      <div
                        className="office-ppt-draft-text"
                        style={{
                          ...textStyle,
                          position: 'absolute',
                          inset: 0,
                          pointerEvents: 'none'
                        }}
                        aria-hidden
                      >
                        {pendingText}
                      </div>
                    ) : null}
                  </>
                )}
                {selectedIds.length === 1 && selected === item.elementId && !editing && !locked
                  ? ['nw', 'ne', 'sw', 'se'].map((handle) => (
                      <span
                        key={handle}
                        role="slider"
                        tabIndex={0}
                        aria-label={`调整 ${item.name} ${handle} 尺寸`}
                        aria-valuenow={Math.round(item.cxEmu! / 9525)}
                        aria-valuemin={1}
                        aria-valuemax={Math.round(pageWidth / 9525)}
                        className={`office-ppt-handle is-${handle}`}
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          drag.current = {
                            id: item.elementId,
                            handle,
                            x: event.clientX,
                            y: event.clientY,
                            start: geometry(item),
                            current: geometry(item)
                          };
                          event.currentTarget.setPointerCapture(event.pointerId);
                        }}
                        onPointerMove={(event) => {
                          const moving = drag.current;
                          if (!moving || !width) return;
                          const dx = Math.round(((event.clientX - moving.x) * pageWidth) / width),
                            dy = Math.round(((event.clientY - moving.y) * pageHeight) / height);
                          const w = Math.max(
                            9525,
                            moving.start.cxEmu + (handle.includes('w') ? -dx : dx)
                          );
                          const h = Math.max(
                            9525,
                            event.shiftKey
                              ? (w * moving.start.cyEmu) / moving.start.cxEmu
                              : moving.start.cyEmu + (handle.includes('n') ? -dy : dy)
                          );
                          moving.current = {
                            xEmu:
                              moving.start.xEmu +
                              (handle.includes('w') ? moving.start.cxEmu - w : 0),
                            yEmu:
                              moving.start.yEmu +
                              (handle.includes('n') ? moving.start.cyEmu - h : 0),
                            cxEmu: Math.round(w),
                            cyEmu: Math.round(h)
                          };
                          setDragBounds({ id: item.elementId, bounds: moving.current });
                        }}
                        onPointerUp={(event) => {
                          if (drag.current) transform(item, drag.current.current);
                          drag.current = undefined;
                          setDragBounds(undefined);
                          event.currentTarget.releasePointerCapture(event.pointerId);
                        }}
                        onLostPointerCapture={() => {
                          drag.current = undefined;
                          setDragBounds(undefined);
                        }}
                        onKeyDown={(event) => {
                          if (
                            !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
                          )
                            return;
                          event.preventDefault();
                          const bounds = geometry(item),
                            step = 9525 * (event.shiftKey ? 10 : 1);
                          if (event.key === 'ArrowLeft')
                            bounds.cxEmu = Math.max(9525, bounds.cxEmu - step);
                          if (event.key === 'ArrowRight') bounds.cxEmu += step;
                          if (event.key === 'ArrowUp')
                            bounds.cyEmu = Math.max(9525, bounds.cyEmu - step);
                          if (event.key === 'ArrowDown') bounds.cyEmu += step;
                          transform(item, bounds);
                        }}
                      />
                    ))
                  : null}
                {proposalElementIds.includes(item.elementId) ? (
                  <span className="office-ppt-proposal-marker" aria-hidden>
                    <Sparkles size={11} />
                    AI
                  </span>
                ) : null}
                {annotationTarget &&
                (locatedAnnotations.length > 0 || selected === item.elementId) ? (
                  <Popover
                    trigger="click"
                    placement="rightTop"
                    destroyOnHidden
                    classNames={{ root: 'office-float-overlay office-annotation-popover-overlay' }}
                    open={annotationPanel?.elementId === item.elementId}
                    onOpenChange={(open) => {
                      if (!open) {
                        setAnnotationPanel(undefined);
                        return;
                      }
                      select(item);
                      setAnnotationPanel((current) =>
                        current?.elementId === item.elementId
                          ? current
                          : {
                              elementId: item.elementId,
                              mode: locatedAnnotations.length ? 'list' : 'compose',
                              text: ''
                            }
                      );
                    }}
                    content={
                      <section
                        className="office-annotation-popover"
                        aria-label="文档批注"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <header>
                          <span>
                            <MessageSquareText size={14} aria-hidden />
                            <strong>{item.name} · 修改批注</strong>
                          </span>
                          <TextButton
                            autoInsertSpace={false}
                            htmlType="button"
                            aria-label="关闭批注"
                            onClick={() => setAnnotationPanel(undefined)}
                            type="text"
                          >
                            <X size={14} aria-hidden />
                          </TextButton>
                        </header>
                        <small className="office-annotation-scope">
                          AI 只会收到你明确提交的当前对象与批注
                        </small>
                        {annotationPanel?.elementId === item.elementId &&
                        annotationPanel.mode === 'compose' ? (
                          <div className="office-annotation-composer">
                            <label>
                              <span className="sr-only">批注内容</span>
                              <textarea
                                autoFocus
                                aria-label="批注内容"
                                maxLength={1000}
                                rows={3}
                                placeholder="描述希望 AI 如何调整，例如：标题更短，保留现有配色…"
                                value={annotationPanel.text}
                                onChange={(event) => {
                                  const text = event.currentTarget.value;
                                  setAnnotationPanel((current) =>
                                    current ? { ...current, text } : current
                                  );
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === 'Escape') {
                                    event.preventDefault();
                                    setAnnotationPanel(
                                      locatedAnnotations.length
                                        ? { elementId: item.elementId, mode: 'list', text: '' }
                                        : undefined
                                    );
                                  }
                                }}
                              />
                            </label>
                            <small>{annotationPanel.text.length}/1000</small>
                            <div className="office-annotation-composer-actions">
                              {annotationPanel.annotationId ? (
                                <ConfirmActionButton
                                  htmlType="button"
                                  className="is-delete"
                                  aria-label="删除批注"
                                  onConfirm={() => {
                                    onDeleteAnnotation?.(annotationPanel.annotationId!);
                                    setAnnotationPanel({
                                      elementId: item.elementId,
                                      mode: 'list',
                                      text: ''
                                    });
                                  }}
                                  type="text"
                                >
                                  删除
                                </ConfirmActionButton>
                              ) : null}
                              <TextButton
                                autoInsertSpace={false}
                                htmlType="button"
                                onClick={() =>
                                  setAnnotationPanel(
                                    locatedAnnotations.length
                                      ? { elementId: item.elementId, mode: 'list', text: '' }
                                      : undefined
                                  )
                                }
                                type="text"
                              >
                                取消
                              </TextButton>
                              <TextButton
                                autoInsertSpace={false}
                                htmlType="button"
                                disabled={!annotationPanel.text.trim() || locked}
                                onClick={() => {
                                  const saved = annotationPanel.annotationId
                                    ? onUpdateAnnotation?.(
                                        annotationPanel.annotationId,
                                        annotationPanel.text
                                      )
                                    : onAddAnnotation?.(annotationTarget, annotationPanel.text);
                                  if (!saved) return;
                                  setAnnotationPanel({
                                    elementId: item.elementId,
                                    mode: 'list',
                                    text: ''
                                  });
                                }}
                                type="text"
                              >
                                保存
                              </TextButton>
                              <TextButton
                                autoInsertSpace={false}
                                htmlType="button"
                                className="is-primary"
                                disabled={!annotationPanel.text.trim() || locked}
                                onClick={() => {
                                  const saved = annotationPanel.annotationId
                                    ? onUpdateAnnotation?.(
                                        annotationPanel.annotationId,
                                        annotationPanel.text
                                      )
                                    : onAddAnnotation?.(annotationTarget, annotationPanel.text);
                                  if (!saved) return;
                                  const next = [
                                    ...currentAnnotations.filter(
                                      (annotation) => annotation.id !== saved.id
                                    ),
                                    saved
                                  ];
                                  onReferenceSelection?.(annotationTarget, next);
                                  setAnnotationPanel(undefined);
                                  setHandoffNotice('已加入对话输入框，可补充整体要求后发送');
                                }}
                                type="text"
                              >
                                <Sparkles size={12} aria-hidden />
                                保存并交给 AI
                              </TextButton>
                            </div>
                          </div>
                        ) : (
                          <>
                            <ul>
                              {locatedAnnotations.map((annotation) => {
                                const stale = !sameOfficeSelection(
                                  annotation.selection,
                                  annotationTarget
                                );
                                const submitted = submittedAnnotationIds.includes(annotation.id);
                                const underReview =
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
                                        className={`office-annotation-state${underReview ? ' is-review' : ''}`}
                                      >
                                        {underReview ? 'AI 修改待核对' : '已提交，AI 正在处理'}
                                      </small>
                                    ) : null}
                                    <span>
                                      {stale ? (
                                        <TextButton
                                          autoInsertSpace={false}
                                          htmlType="button"
                                          className="is-rebind"
                                          onClick={() =>
                                            onRebindAnnotation?.(annotation.id, annotationTarget)
                                          }
                                          type="text"
                                        >
                                          重新关联
                                        </TextButton>
                                      ) : (
                                        <TextButton
                                          autoInsertSpace={false}
                                          htmlType="button"
                                          aria-label={`编辑批注：${annotation.text.slice(0, 24)}`}
                                          onClick={() =>
                                            setAnnotationPanel({
                                              elementId: item.elementId,
                                              mode: 'compose',
                                              annotationId: annotation.id,
                                              text: annotation.text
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
                                disabled={locked}
                                onClick={() =>
                                  setAnnotationPanel({
                                    elementId: item.elementId,
                                    mode: 'compose',
                                    text: ''
                                  })
                                }
                                type="text"
                              >
                                <Plus size={13} aria-hidden />
                                添加批注
                              </TextButton>
                              <TextButton
                                autoInsertSpace={false}
                                htmlType="button"
                                className="office-annotation-ai-action"
                                disabled={locked || currentAnnotations.length === 0}
                                onClick={() => {
                                  onReferenceSelection?.(annotationTarget, currentAnnotations);
                                  setAnnotationPanel(undefined);
                                  setHandoffNotice('已加入对话输入框，可补充整体要求后发送');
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
                    <TextButton
                      autoInsertSpace={false}
                      htmlType="button"
                      className={`${
                        locatedAnnotations.length
                          ? 'office-ppt-annotation-bubble'
                          : 'office-ppt-annotation-quick-add'
                      }${annotationProcessing ? ' is-processing' : ''}${annotationUnderReview ? ' is-review' : ''}`}
                      aria-label={
                        locatedAnnotations.length
                          ? `批注 ${item.name} ${locatedAnnotations.length} 条${annotationUnderReview ? '，AI 修改待核对' : annotationProcessing ? '，AI 正在处理' : ''}`
                          : `给 ${item.name} 添加批注`
                      }
                      title={
                        annotationUnderReview
                          ? 'AI 修改待核对'
                          : annotationProcessing
                            ? 'AI 正在处理这条批注'
                            : locatedAnnotations.length
                              ? '查看批注'
                              : '添加修改批注'
                      }
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        select(item);
                      }}
                      type="text"
                    >
                      {annotationUnderReview ? (
                        <Sparkles size={13} aria-hidden />
                      ) : (
                        <MessageSquareText size={13} aria-hidden />
                      )}
                      <span>{locatedAnnotations.length || '批注'}</span>
                    </TextButton>
                  </Popover>
                ) : null}
              </div>
            );
          })}
          {handoffNotice ? (
            <div
              className="office-ppt-handoff-notice"
              role="status"
              aria-label="操作提示"
              aria-live="polite"
            >
              <Sparkles size={13} aria-hidden />
              {handoffNotice}
            </div>
          ) : null}
          {reviewOverlay}
        </div>
      </div>
      {theme ? (
        <p className="office-editor-note">
          视觉规范已应用到整份文稿；配色、字体和效果已统一，模板、版式与形状保持不变，可通过撤销恢复。
        </p>
      ) : null}
      {element && !element.transformEditable ? (
        <p className="office-editor-note">
          组合、旋转或继承布局的对象暂不可在画布拖动；原始对象仍保留。
        </p>
      ) : null}
    </div>
  );
}
