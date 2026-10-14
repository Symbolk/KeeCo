import {
  OfficeWordText,
  restoreWordTextRange,
  wordFontFamily,
  wordParagraphLabel,
  wordRunRangeAfterEdit,
  wordSelectionFormat,
  wordSelectionMixed,
  type WordTextRange
} from '@keeco/components/advanced/OfficeWordText';
import { Select as AntSelect, Button as TextButton } from '@keeco/components/basic';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { TextInput } from '@keeco/components/basic/TextFields';
import { FilePicker } from '@keeco/components/basic/SpecialFields';
import {
  Bold,
  ChevronDown,
  ImagePlus,
  Indent,
  Italic,
  Link2,
  List,
  ListOrdered,
  Outdent,
  Plus,
  SquareSplitHorizontal,
  Table2,
  Underline
} from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode
} from 'react';
import { uploadAgentAttachment } from '../api/agentAttachments';
import type {
  DocxBlock,
  OfficeCommand,
  OfficeSelection,
  XlsxCellFormat,
  XlsxSheet
} from '../api/office';
import { OfficeAnnotationChrome, type OfficeCollaborationProps } from './OfficeAnnotationChrome';
import {
  OfficeInlineProposalReview,
  type OfficeInlineProposal
} from './OfficeInlineProposalReview';
import {
  formatSheetValue,
  SHEET_NUMBER_FORMAT_CODES,
  sheetColumnName,
  sheetPaste,
  sheetRange,
  sheetReferenceRange
} from './officeSheetEditing';
import { OfficeSheetTools } from './OfficeSheetTools';
import { sheetCellPosition } from './officeSheetWindow';
import { OfficeColorPicker } from './OfficeStylePickers';
import { OfficeWordTools, officeWordPages } from './OfficeWordTools';
import type { OfficeSession } from './useOfficeSession';
import { useOfficeSheetWindow } from './useOfficeSheetWindow';

type Props = {
  session: OfficeSession;
  onSelection: (target: Partial<OfficeSelection>) => void;
  inlineProposal?: OfficeInlineProposal;
} & OfficeCollaborationProps;
type WordFormat = NonNullable<DocxBlock['format']> & { style?: string };

const EA_FONTS = ['微软雅黑', '宋体', '黑体', '楷体', '仿宋', '思源黑体'];
const LATIN_FONTS = ['Arial', 'Calibri', 'Segoe UI', 'Times New Roman', 'Georgia', 'Verdana'];
const LINE_SPACING = [100, 115, 125, 150, 200];

/** Cells sit inside a table; a row/column address reads better than the
 * paragraph ordinal, which does not include cell blocks at all. */
function wordBlockLabel(block: DocxBlock, blocks: readonly DocxBlock[]): string {
  return block.type === 'cell' && block.table !== undefined
    ? `表格 ${block.table} 第 ${(block.row ?? 0) + 1} 行第 ${(block.column ?? 0) + 1} 列`
    : wordParagraphLabel(block.blockId, blocks);
}

/** Same scheme gate as the engine: only http(s)/mailto become anchors, so a
 * stale or tampered block payload cannot smuggle a clickable script URL. */
const SAFE_LINK = /^(https?:|mailto:)/i;

/** Splits committed text into plain and linked segments for the reading
 * view. Links carry scalar ranges; the engine guarantees they do not
 * overlap, and a linked paragraph can hold no text draft. */
function linkedSegments(
  text: string,
  links?: Array<{ start: number; count: number; url: string }>
): Array<{ text: string; url?: string }> {
  if (!links || links.length === 0) return [{ text }];
  const scalars = [...text];
  const segments: Array<{ text: string; url?: string }> = [];
  let cursor = 0;
  for (const link of links) {
    if (link.start > cursor) segments.push({ text: scalars.slice(cursor, link.start).join('') });
    segments.push({
      text: scalars.slice(link.start, link.start + link.count).join(''),
      url: link.url
    });
    cursor = link.start + link.count;
  }
  if (cursor < scalars.length) segments.push({ text: scalars.slice(cursor).join('') });
  return segments;
}

/** W-06: image paragraphs render as sized placeholders — the picture bytes
 * live inside the package and are not fetchable as a client resource, so the
 * box carries the committed drawing extent (EMU → pt) and the docPr name. */
function wordImagePlaceholders(block: DocxBlock): ReactNode {
  const images = block.images ?? [];
  if (images.length === 0) return null;
  return (
    <>
      {images.map((image, index) => (
        <span
          key={`${image.media}:${index}`}
          className="office-word-image"
          data-image-name={image.name}
          title={`图片 ${image.name || index + 1} · ${
            Math.round((image.widthEmu / 12700) * 10) / 10
          }pt × ${(Math.round((image.heightEmu / 12700) * 10) / 10).toFixed(1)}pt`}
          style={{
            width: `${image.widthEmu / 12700}pt`,
            height: `${image.heightEmu / 12700}pt`
          }}
        />
      ))}
    </>
  );
}

function ColorTrigger({
  label,
  value,
  fallback,
  disabled
}: {
  label: string;
  value?: string;
  fallback: string;
  disabled?: boolean;
}) {
  return (
    <TextButton
      autoInsertSpace={false}
      htmlType="button"
      aria-label={label}
      disabled={disabled}
      type="text"
    >
      <span className="office-color-dot" aria-hidden>
        <span className="office-color-dot-fill" style={{ background: value || fallback }} />
      </span>
    </TextButton>
  );
}

export function OfficeTextEditor({
  session,
  onSelection,
  annotations,
  submittedAnnotationIds,
  proposalReviewScopes,
  proposalKeys = [],
  inlineProposal,
  selectionForTarget,
  onAddAnnotation,
  onUpdateAnnotation,
  onRebindAnnotation,
  onDeleteAnnotation,
  onReferenceSelection,
  onReferenceSelections,
  focus,
  fitWidth = false,
  mode = 'edit'
}: Props & { fitWidth?: boolean; mode?: 'read' | 'edit' }) {
  const [selection, setSelection] = useState<{ version?: number; blockId: string }>({
    blockId: ''
  });
  const selected = session.document?.result?.inspect?.blocks?.some(
    (block) => block.blockId === selection.blockId
  )
    ? selection.blockId
    : '';
  const wordRoot = useRef<HTMLDivElement>(null);
  const wordPages = useRef<HTMLDivElement>(null);
  const [fittedZoom, setFittedZoom] = useState(1);
  const pageWidthPt = session.document?.result?.inspect?.pageLayout?.widthPt ?? 595.3;
  useLayoutEffect(() => {
    const pages = wordPages.current;
    if (!fitWidth || !pages || !Number.isFinite(pageWidthPt) || pageWidthPt <= 0) return;
    let active = true;
    const resize = () => {
      if (!active) return;
      const style = window.getComputedStyle(pages);
      const available =
        pages.clientWidth -
        (parseFloat(style.paddingLeft) || 0) -
        (parseFloat(style.paddingRight) || 0);
      // Hidden docked sessions keep their last useful scale until shown again.
      if (available <= 0) return;
      const percent = Math.max(
        1,
        Math.min(100, Math.floor((available / ((pageWidthPt * 96) / 72)) * 100))
      );
      setFittedZoom(percent / 100);
    };
    resize();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize);
    observer?.observe(pages);
    window.addEventListener('resize', resize);
    return () => {
      active = false;
      observer?.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [fitWidth, pageWidthPt, session.document?.documentId]);
  const styles = session.document?.result?.inspect?.styles ?? [];
  const [textRange, setTextRange] = useState<WordTextRange>({ start: 0, count: 0 });
  const [tableRows, setTableRows] = useState(3);
  const [tableColumns, setTableColumns] = useState(3);
  const blocks = session.document?.result?.inspect?.blocks ?? [];
  const decorations = session.document?.result?.inspect?.decorations ?? null;
  // W-08: header/footer fields start from the committed section state and
  // re-sync whenever a save lands a new decorations view. The 首页不同 pair
  // mirrors the same lifecycle for the w:type="first" references and the
  // 奇偶不同 pair for the w:type="even" ones.
  const [headerText, setHeaderText] = useState('');
  const [headerAlign, setHeaderAlign] = useState<'left' | 'center' | 'right'>('center');
  const [footerText, setFooterText] = useState('');
  const [footerAlign, setFooterAlign] = useState<'left' | 'center' | 'right'>('center');
  const [footerPageNumbers, setFooterPageNumbers] = useState(false);
  const [firstDifferent, setFirstDifferent] = useState(false);
  const [firstHeaderText, setFirstHeaderText] = useState('');
  const [firstFooterText, setFirstFooterText] = useState('');
  const [firstAlign, setFirstAlign] = useState<'left' | 'center' | 'right'>('center');
  const [firstFooterPageNumbers, setFirstFooterPageNumbers] = useState(false);
  const [evenDifferent, setEvenDifferent] = useState(false);
  const [evenHeaderText, setEvenHeaderText] = useState('');
  const [evenFooterText, setEvenFooterText] = useState('');
  const [evenAlign, setEvenAlign] = useState<'left' | 'center' | 'right'>('center');
  const [evenFooterPageNumbers, setEvenFooterPageNumbers] = useState(false);
  useEffect(() => {
    setHeaderText(decorations?.header?.text ?? '');
    setHeaderAlign(decorations?.header?.align ?? 'center');
    setFooterText(decorations?.footer?.text ?? '');
    setFooterAlign(decorations?.footer?.align ?? 'center');
    setFooterPageNumbers(decorations?.footer?.pageNumbers ?? false);
    setFirstDifferent(decorations?.differentFirstPage ?? false);
    setFirstHeaderText(decorations?.firstHeader?.text ?? '');
    setFirstFooterText(decorations?.firstFooter?.text ?? '');
    setFirstAlign(decorations?.firstHeader?.align ?? decorations?.firstFooter?.align ?? 'center');
    setFirstFooterPageNumbers(decorations?.firstFooter?.pageNumbers ?? false);
    setEvenDifferent(decorations?.evenAndOddHeaders ?? false);
    setEvenHeaderText(decorations?.evenHeader?.text ?? '');
    setEvenFooterText(decorations?.evenFooter?.text ?? '');
    setEvenAlign(decorations?.evenHeader?.align ?? decorations?.evenFooter?.align ?? 'center');
    setEvenFooterPageNumbers(decorations?.evenFooter?.pageNumbers ?? false);
  }, [decorations]);
  const pendingParagraphFocus = useRef<{ blockId: string; nextBlockId?: string } | undefined>(
    undefined
  );
  // After a merge the caret lands at the junction: end of the kept paragraph's
  // former text. The ref survives the post-save refresh that re-renders blocks.
  const pendingMergeFocus = useRef<{ blockId: string; caret: number } | undefined>(undefined);
  const locked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  // Saving the previous revision must not freeze the caret or keystrokes.
  // The session retains any text typed in flight and saves it on the next revision.
  const textLocked = Boolean(
    (session.busy && session.busy !== 'transact') ||
    session.conflict ||
    session.uncertain ||
    session.awaitingRefresh
  );
  const paragraphIds = blocks
    .filter((block) => block.type === 'paragraph')
    .map((block) => block.blockId);
  useEffect(() => {
    const pending = pendingParagraphFocus.current;
    if (!pending || locked) return;
    const position = blocks.findIndex((block) => block.blockId === pending.blockId);
    const inserted = blocks[position + 1];
    if (
      position < 0 ||
      !inserted ||
      inserted.blockId === pending.nextBlockId ||
      inserted.type !== 'paragraph'
    )
      return;
    const target = [
      ...(wordRoot.current?.querySelectorAll<HTMLElement>('[data-office-block]') ?? [])
    ].find((element) => element.dataset.officeBlock === inserted.blockId);
    const editor = target?.querySelector<HTMLElement>('[role="textbox"]');
    if (!editor) return;
    pendingParagraphFocus.current = undefined;
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, [blocks, locked]);
  useEffect(() => {
    const pending = pendingMergeFocus.current;
    if (!pending || locked) return;
    const target = [
      ...(wordRoot.current?.querySelectorAll<HTMLElement>('[data-office-block]') ?? [])
    ].find((element) => element.dataset.officeBlock === pending.blockId);
    const editor = target?.querySelector<HTMLElement>('[role="textbox"]');
    if (!editor) return;
    pendingMergeFocus.current = undefined;
    editor.focus();
    restoreWordTextRange(editor, { start: pending.caret, count: 0 });
  }, [blocks, locked]);
  const [referenceBlockIds, setReferenceBlockIds] = useState<string[]>([]);
  const referenceAnchor = useRef('');
  useEffect(() => {
    referenceAnchor.current = '';
    setReferenceBlockIds([]);
  }, [session.document?.documentId]);
  useEffect(() => {
    const available = new Set(paragraphIds);
    setReferenceBlockIds((current) => {
      const kept = current.filter((id) => available.has(id));
      return kept.length === current.length ? current : kept;
    });
  }, [session.document?.result?.inspect?.blocks]);
  const selectedReferenceBlocks = blocks.filter(
    (block) => block.type === 'paragraph' && referenceBlockIds.includes(block.blockId)
  );
  const chooseReferenceBlock = (blockId: string, event: MouseEvent<HTMLElement>) => {
    const position = paragraphIds.indexOf(blockId);
    if (position < 0) return;
    const anchor = paragraphIds.indexOf(referenceAnchor.current);
    if (event.shiftKey && anchor >= 0) {
      setReferenceBlockIds(
        paragraphIds.slice(Math.min(anchor, position), Math.max(anchor, position) + 1)
      );
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      setReferenceBlockIds((current) =>
        current.includes(blockId) ? current.filter((id) => id !== blockId) : [...current, blockId]
      );
    } else {
      setReferenceBlockIds([blockId]);
    }
    referenceAnchor.current = blockId;
  };
  const referenceSelectedBlocks = () => {
    if (!onReferenceSelections || session.dirty || locked || selectedReferenceBlocks.length > 16)
      return;
    const references = selectedReferenceBlocks.flatMap((block) => {
      const reference = selectionForTarget?.({
        blockId: block.blockId,
        label: `${wordBlockLabel(block, blocks)} · ${(block.text || '空段落').slice(0, 36)}`
      });
      return reference ? [reference] : [];
    });
    if (references.length === selectedReferenceBlocks.length && references.length)
      onReferenceSelections(references);
  };
  useEffect(() => {
    if (!focus?.blockId) return;
    const block = [
      ...(wordRoot.current?.querySelectorAll<HTMLElement>('[data-office-block]') ?? [])
    ].find((node) => node.dataset.officeBlock === focus.blockId);
    block?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    block?.querySelector<HTMLElement>('[role="textbox"]')?.focus();
  }, [focus?.blockId]);
  const selectedBlock = blocks.find((block) => block.blockId === selected);
  const paragraphFormat = (block: DocxBlock): WordFormat => ({
    ...block.format,
    ...(session.staged[`format:${block.blockId}`]?.[0] as WordFormat | undefined)
  });
  const runChanges = (blockId: string) =>
    Object.values(session.staged)
      .flat()
      .filter(
        (command) =>
          command.blockId === blockId &&
          (command.type === 'setRunStyle' || command.type === 'setParagraphStyle')
      ) as (WordFormat & Partial<WordTextRange>)[];
  const format: WordFormat = selectedBlock
    ? wordSelectionFormat(selectedBlock, textRange, runChanges(selectedBlock.blockId))
    : {};
  // W-03: a selection can span differently formatted characters; the toolbar
  // shows an explicit mixed state instead of silently reporting the first
  // character's format.
  const formatMixed: Record<string, boolean> = selectedBlock
    ? wordSelectionMixed(selectedBlock, textRange, runChanges(selectedBlock.blockId))
    : {};
  const formatLocked =
    textLocked || !selectedBlock || selectedBlock.editable === false || selectedBlock.truncated;
  const setFormat = (change: Record<string, unknown>) => {
    if (!selectedBlock || formatLocked) return;
    if (
      textRange.count &&
      Object.keys(change).every((key) =>
        ['bold', 'italic', 'underline', 'textColor', 'fontSizePt'].includes(key)
      )
    ) {
      setRun(change);
      return;
    }
    session.stage(`format:${selectedBlock.blockId}`, [
      {
        ...session.staged[`format:${selectedBlock.blockId}`]?.[0],
        ...change,
        type: 'setParagraphStyle',
        blockId: selectedBlock.blockId
      }
    ]);
  };
  const setRun = (change: Record<string, unknown>) => {
    if (!selectedBlock || formatLocked) return;
    const runKey = textRange.count
      ? `run:${selectedBlock.blockId}:${textRange.start}:${textRange.count}`
      : `run:${selectedBlock.blockId}`;
    session.stage(runKey, [
      {
        ...session.staged[runKey]?.[0],
        ...(textRange.count ? textRange : {}),
        ...change,
        type: 'setRunStyle',
        blockId: selectedBlock.blockId
      }
    ]);
  };
  // W-04: list membership is committed state, not a staged overlay — the marker
  // comes from resolved numbering, so toggling runs an immediate transaction.
  const toggleList = (kind: 'bullet' | 'decimal') => {
    if (!selectedBlock || locked || session.dirty) return;
    void session.run('transact', {
      commands: [
        {
          type: 'setParagraphList',
          blockId: selectedBlock.blockId,
          list: selectedBlock.list?.kind === kind ? 'none' : kind
        }
      ]
    });
  };
  // W-04: multilevel lists shift the active paragraph's ilvl within the same
  // sequence; 0–8 is the engine's accepted range and each shift commits once.
  const shiftList = (delta: 1 | -1) => {
    const current = selectedBlock?.list;
    if (!current || locked || session.dirty) return;
    const level = current.level + delta;
    if (level < 0 || level > 8) return;
    void session.run('transact', {
      commands: [
        {
          type: 'setParagraphList',
          blockId: selectedBlock!.blockId,
          list: current.kind,
          level
        }
      ]
    });
  };
  const listMarkerStyle = (level: number): CSSProperties =>
    level > 0 ? { marginInlineStart: `${level * 1.5}em` } : {};
  const [linkUrl, setLinkUrl] = useState('');
  const [linkNotice, setLinkNotice] = useState('');
  // W-06: links are committed ranges, like lists — staging would let offsets
  // drift from a text draft, so the insert runs immediately against the
  // committed text and is disabled while any draft is unsaved.
  const insertLink = () => {
    if (!selectedBlock || locked || session.dirty || !textRange.count) return;
    const url = linkUrl.trim();
    if (!/^(https?:\/\/[^/\s]|mailto:[^\s])/i.test(url) || [...url].length > 500) {
      setLinkNotice('链接需以 http(s):// 或 mailto: 开头且不超过 500 字');
      return;
    }
    setLinkNotice('');
    setLinkUrl('');
    void session.run('transact', {
      commands: [
        {
          type: 'insertHyperlink',
          blockId: selectedBlock.blockId,
          start: textRange.start,
          count: textRange.count,
          url
        }
      ]
    });
  };
  // W-08: header/footer is section-level committed state — applying runs an
  // immediate version-bound transaction like lists. An empty text with no
  // page number removes the reference (engine keeps the part as orphan).
  // 首页不同 and 奇偶不同 ride the same transaction: a switch only lands when
  // it actually changed, and turning one off never deletes its content.
  const applyDecorations = () => {
    if (locked || session.dirty) return;
    const spec = (
      text: string,
      align: 'left' | 'center' | 'right',
      pageNumbers: boolean
    ): { text: string; align: 'left' | 'center' | 'right'; pageNumbers: boolean } | null =>
      text.trim() === '' && !pageNumbers ? null : { text, align, pageNumbers };
    void session.run('transact', {
      commands: [
        {
          type: 'setPageDecorations',
          header: spec(headerText, headerAlign, false),
          footer: spec(footerText, footerAlign, footerPageNumbers),
          ...(firstDifferent !== (decorations?.differentFirstPage ?? false)
            ? { differentFirstPage: firstDifferent }
            : {}),
          ...(firstDifferent
            ? {
                firstHeader: spec(firstHeaderText, firstAlign, false),
                firstFooter: spec(firstFooterText, firstAlign, firstFooterPageNumbers)
              }
            : {}),
          ...(evenDifferent !== (decorations?.evenAndOddHeaders ?? false)
            ? { evenAndOddHeaders: evenDifferent }
            : {}),
          ...(evenDifferent
            ? {
                evenHeader: spec(evenHeaderText, evenAlign, false),
                evenFooter: spec(evenFooterText, evenAlign, evenFooterPageNumbers)
              }
            : {})
        }
      ]
    });
  };
  /** Page furniture: every page repeats the committed header/footer; the
   * editing fields ride the first page's header and the last page's footer
   * so one transaction edits both. With 首页不同 on, page 1's committed
   * furniture shows the first references (blank when absent) and the first
   * page's editing group grows the first-page fields; with 奇偶不同 on,
   * even-numbered pages show the even references the same way. */
  const decorationStrip = (kind: 'header' | 'footer', interactive: boolean, pageIndex = 0) => {
    const useFirst = decorations?.differentFirstPage === true && pageIndex === 0;
    const useEven =
      !useFirst && decorations?.evenAndOddHeaders === true && (pageIndex + 1) % 2 === 0;
    const committed = useFirst
      ? ((kind === 'header' ? decorations?.firstHeader : decorations?.firstFooter) ?? null)
      : useEven
        ? ((kind === 'header' ? decorations?.evenHeader : decorations?.evenFooter) ?? null)
        : (decorations?.[kind] ?? null);
    if (interactive) {
      const text = kind === 'header' ? headerText : footerText;
      const setText = kind === 'header' ? setHeaderText : setFooterText;
      const align = kind === 'header' ? headerAlign : footerAlign;
      const setAlign = kind === 'header' ? setHeaderAlign : setFooterAlign;
      return (
        <div
          className="office-word-decoration"
          role="group"
          aria-label={kind === 'header' ? '页眉设置' : '页脚设置'}
        >
          <TextInput
            aria-label={kind === 'header' ? '页眉文本' : '页脚文本'}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={
              kind === 'header'
                ? '页眉文本（留空且无页码即清除）'
                : '页脚文本（留空且无页码即清除）'
            }
            disabled={locked}
          />
          <AntSelect
            aria-label={kind === 'header' ? '页眉对齐' : '页脚对齐'}
            value={align}
            onChange={(selectedValue) => setAlign(selectedValue as 'left' | 'center' | 'right')}
            options={[
              { value: 'left', label: <>左对齐</> },
              { value: 'center', label: <>居中</> },
              { value: 'right', label: <>右对齐</> }
            ]}
            disabled={locked}
          />
          {kind === 'footer' ? (
            <label className="office-word-decoration-pages">
              <input
                type="checkbox"
                checked={footerPageNumbers}
                onChange={(event) => setFooterPageNumbers(event.target.checked)}
                disabled={locked}
              />
              显示页码
            </label>
          ) : null}
          {kind === 'header' ? (
            <>
              <label className="office-word-decoration-pages">
                <input
                  type="checkbox"
                  checked={firstDifferent}
                  onChange={(event) => setFirstDifferent(event.target.checked)}
                  disabled={locked}
                />
                首页不同
              </label>
              {firstDifferent ? (
                <>
                  <TextInput
                    aria-label="首页页眉文本"
                    value={firstHeaderText}
                    onChange={(event) => setFirstHeaderText(event.target.value)}
                    placeholder="首页页眉（留空即首页无页眉）"
                    disabled={locked}
                  />
                  <TextInput
                    aria-label="首页页脚文本"
                    value={firstFooterText}
                    onChange={(event) => setFirstFooterText(event.target.value)}
                    placeholder="首页页脚（留空即首页无页脚）"
                    disabled={locked}
                  />
                  <AntSelect
                    aria-label="首页对齐"
                    value={firstAlign}
                    onChange={(selectedValue) =>
                      setFirstAlign(selectedValue as 'left' | 'center' | 'right')
                    }
                    options={[
                      { value: 'left', label: <>左对齐</> },
                      { value: 'center', label: <>居中</> },
                      { value: 'right', label: <>右对齐</> }
                    ]}
                    disabled={locked}
                  />
                  <label className="office-word-decoration-pages">
                    <input
                      type="checkbox"
                      checked={firstFooterPageNumbers}
                      onChange={(event) => setFirstFooterPageNumbers(event.target.checked)}
                      disabled={locked}
                    />
                    首页显示页码
                  </label>
                </>
              ) : null}
              <label className="office-word-decoration-pages">
                <input
                  type="checkbox"
                  checked={evenDifferent}
                  onChange={(event) => setEvenDifferent(event.target.checked)}
                  disabled={locked}
                />
                奇偶不同
              </label>
              {evenDifferent ? (
                <>
                  <TextInput
                    aria-label="偶数页页眉文本"
                    value={evenHeaderText}
                    onChange={(event) => setEvenHeaderText(event.target.value)}
                    placeholder="偶数页页眉（留空即偶数页无页眉）"
                    disabled={locked}
                  />
                  <TextInput
                    aria-label="偶数页页脚文本"
                    value={evenFooterText}
                    onChange={(event) => setEvenFooterText(event.target.value)}
                    placeholder="偶数页页脚（留空即偶数页无页脚）"
                    disabled={locked}
                  />
                  <AntSelect
                    aria-label="偶数页对齐"
                    value={evenAlign}
                    onChange={(selectedValue) =>
                      setEvenAlign(selectedValue as 'left' | 'center' | 'right')
                    }
                    options={[
                      { value: 'left', label: <>左对齐</> },
                      { value: 'center', label: <>居中</> },
                      { value: 'right', label: <>右对齐</> }
                    ]}
                    disabled={locked}
                  />
                  <label className="office-word-decoration-pages">
                    <input
                      type="checkbox"
                      checked={evenFooterPageNumbers}
                      onChange={(event) => setEvenFooterPageNumbers(event.target.checked)}
                      disabled={locked}
                    />
                    偶数页显示页码
                  </label>
                </>
              ) : null}
            </>
          ) : null}
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={locked || session.dirty}
            onClick={applyDecorations}
            type="text"
          >
            应用页眉页脚
          </TextButton>
        </div>
      );
    }
    if (!committed) return null;
    return (
      <div
        className={`office-word-decoration is-committed is-${kind}${useFirst ? ' is-first' : ''}${useEven ? ' is-even' : ''}`}
        style={{ textAlign: committed.align }}
        aria-hidden
      >
        {committed.text}
        {committed.pageNumbers ? ' N' : ''}
      </div>
    );
  };
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageNotice, setImageNotice] = useState('');
  const imageInput = useRef<HTMLInputElement>(null);
  // W-06: images are committed transactions like links — the file first lands
  // as an authorized agent attachment, then the engine embeds it by assetId.
  // Filenames are clamped to what the engine accepts (≤120 scalars, no
  // quotes or control characters) so a long or odd name cannot fail the save.
  const insertImage = async (file?: File) => {
    if (!file || locked || session.dirty) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setImageNotice('仅支持 PNG 或 JPEG 图片');
      return;
    }
    const name =
      [...file.name]
        .slice(0, 120)
        .map((symbol) => (symbol.codePointAt(0)! < 0x20 || symbol === '\u007f' ? ' ' : symbol))
        .join('')
        .replaceAll('"', '″')
        .trim() || '图片';
    setUploadingImage(true);
    try {
      const attachment = await uploadAgentAttachment(file);
      await session.run('transact', {
        commands: [
          {
            type: 'insertImage',
            assetId: attachment.id,
            name,
            ...(selected ? { afterBlockId: selected } : {})
          }
        ]
      });
      setImageNotice('');
    } catch {
      setImageNotice('图片上传或插入失败，请重试');
    } finally {
      setUploadingImage(false);
      if (imageInput.current) imageInput.current.value = '';
    }
  };
  const cellDraftText = (blockId: string, committed: string | undefined): string =>
    session.values[`block:${blockId}`] ?? committed ?? '';
  const runTableEdit = (command: OfficeCommand) => {
    if (locked || session.dirty) return;
    setPendingTableDelete(undefined);
    setPendingTableMerge(undefined);
    void session.run('transact', { commands: [command] });
  };
  /** First click of a destructive row/column edit: count the non-empty cells
   * that would be lost and ask once. Empty targets delete immediately. */
  const requestTableDelete = (tableId: string, kind: 'row' | 'column', index: number) => {
    if (locked || session.dirty) return;
    const nonEmpty = blocks.filter(
      (item) =>
        item.type === 'cell' &&
        item.table === tableId &&
        (kind === 'row' ? item.row === index : item.column === index) &&
        cellDraftText(item.blockId, item.text).trim().length > 0
    ).length;
    if (!nonEmpty) {
      runTableDelete(tableId, kind, index);
      return;
    }
    setPendingTableDelete({ tableId, kind, index, nonEmpty });
  };
  const runTableDelete = (tableId: string, kind: 'row' | 'column', index: number) => {
    setPendingTableDelete(undefined);
    void session.run('transact', {
      commands: [
        kind === 'row'
          ? { type: 'deleteTableRow', tableId, row: index }
          : { type: 'deleteTableColumn', tableId, column: index }
      ]
    });
  };
  /** W-05: merging cells keeps every paragraph — horizontal parts stack them
   * in one cell — so ≥2 non-empty cells still ask once before the layout
   * changes. Regions with at most one non-empty cell merge immediately. */
  const requestTableMerge = (
    tableId: string,
    fromRow: number,
    fromColumn: number,
    toRow: number,
    toColumn: number
  ) => {
    if (locked || session.dirty) return;
    const nonEmpty = blocks.filter(
      (item) =>
        item.type === 'cell' &&
        item.table === tableId &&
        item.row !== undefined &&
        item.column !== undefined &&
        item.row >= fromRow &&
        item.row <= toRow &&
        item.column >= fromColumn &&
        item.column <= toColumn &&
        cellDraftText(item.blockId, item.text).trim().length > 0
    ).length;
    if (nonEmpty < 2) {
      runTableMerge(tableId, fromRow, fromColumn, toRow, toColumn);
      return;
    }
    setPendingTableMerge({ tableId, fromRow, fromColumn, toRow, toColumn, nonEmpty });
  };
  const runTableMerge = (
    tableId: string,
    fromRow: number,
    fromColumn: number,
    toRow: number,
    toColumn: number
  ) => {
    setPendingTableMerge(undefined);
    void session.run('transact', {
      commands: [{ type: 'mergeTableCells', tableId, fromRow, fromColumn, toRow, toColumn }]
    });
  };
  /** W-05: committed column width / row height for the selected cell's grid
   * line, in centimetres for humans (backend stores twips). Empty string
   * means the line has no committed size (auto). */
  const tableCm = (dxa: number | null | undefined): string =>
    Number.isFinite(dxa) && (dxa ?? 0) > 0 ? ((dxa ?? 0) / 567).toFixed(1) : '';
  const commitTableSize = (
    tableId: string,
    kind: 'column' | 'row',
    index: number,
    raw: string,
    currentDxa: number | null | undefined
  ) => {
    const cm = Number(raw);
    // Backend bounds are 100–31680 twips (≈0.2–55.8 cm); clamp to a range a
    // human would mean — nonsense input is ignored, not sent.
    if (!Number.isFinite(cm) || cm < 0.2 || cm > 50) return;
    const dxa = Math.round(cm * 567);
    if (dxa === currentDxa) return;
    runTableEdit(
      kind === 'column'
        ? { type: 'setColumnWidth', tableId, column: index, widthDxa: dxa }
        : { type: 'setRowHeight', tableId, row: index, heightDxa: dxa }
    );
  };
  const navigateParagraph = (blockId: string, direction: 'previous' | 'next'): boolean => {
    const position = paragraphIds.indexOf(blockId);
    const targetId = paragraphIds[position + (direction === 'previous' ? -1 : 1)];
    if (position < 0 || !targetId) return false;
    const target = [
      ...(wordRoot.current?.querySelectorAll<HTMLElement>('[data-office-block]') ?? [])
    ].find((element) => element.dataset.officeBlock === targetId);
    const editor = target?.querySelector<HTMLElement>('[role="textbox"]');
    if (!editor || editor.getAttribute('aria-disabled') === 'true') return false;
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(direction === 'next');
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return true;
  };
  const [structureNotice, setStructureNotice] = useState('');
  /** W-05: deleting a row/column with content is a two-step gesture — the
   * first click only states the data impact; nothing is sent until 确认. */
  const [pendingTableDelete, setPendingTableDelete] = useState<
    { tableId: string; kind: 'row' | 'column'; index: number; nonEmpty: number } | undefined
  >();
  const [pendingTableMerge, setPendingTableMerge] = useState<
    | {
        tableId: string;
        fromRow: number;
        fromColumn: number;
        toRow: number;
        toColumn: number;
        nonEmpty: number;
      }
    | undefined
  >();
  /** W-03: staged run formats must follow the text they were set on. When a
   * paragraph draft changes, ranges before/after the edit shift with it, and
   * ranges over replaced characters are cancelled — otherwise saving would
   * format whatever text now sits at the old offsets. */
  const maintainRunRanges = (blockId: string, previous: string, next: string) => {
    if (previous === next) return;
    for (const [runKey, commands] of Object.entries(session.staged)) {
      if (!runKey.startsWith(`run:${blockId}:`)) continue;
      const command = commands[0] as (WordFormat & Partial<WordTextRange>) | undefined;
      if (!command || command.start === undefined || command.count === undefined) continue;
      const adjusted = wordRunRangeAfterEdit(previous, next, {
        start: command.start,
        count: command.count
      });
      if (adjusted && adjusted.start === command.start) continue;
      session.stage(runKey, []);
      if (adjusted) {
        session.stage(`run:${blockId}:${adjusted.start}:${adjusted.count}`, [
          { ...command, type: 'setRunStyle', start: adjusted.start, count: adjusted.count }
        ]);
      } else {
        setStructureNotice('文字已修改，原选区格式已取消，请重新选择后再设置。');
      }
    }
  };
  /** W-02: Backspace at a paragraph start merges the paragraph into the
   * previous one (or deletes it when empty) as one saved transaction. */
  const mergeParagraphUp = (blockId: string): boolean => {
    setStructureNotice('');
    const block = blocks.find((item) => item.blockId === blockId);
    if (!block || locked || block.table || block.editable === false || block.truncated)
      return false;
    const index = blocks.findIndex((item) => item.blockId === blockId);
    let previous: DocxBlock | undefined;
    for (let position = index - 1; position >= 0 && !previous; position -= 1) {
      const candidate = blocks[position]!;
      if (candidate.type === 'paragraph' || candidate.type === 'cell') previous = candidate;
    }
    // The first paragraph has nothing before it to merge into.
    if (!previous) return false;
    const currentText = session.values[`block:${blockId}`] ?? block.text ?? '';
    // Deleting the paragraph would orphan annotations and AI proposals
    // anchored to it — they must be handled before the structure changes.
    if (
      annotations?.some((item) => item.status === 'open' && item.selection.blockId === blockId) ||
      proposalKeys.includes(`word:${blockId}`)
    ) {
      setStructureNotice('此段落有未处理的批注或 AI 建议，处理后再删除或合并。');
      return true;
    }
    const previousText = session.values[`block:${previous.blockId}`] ?? previous.text ?? '';
    const commands: OfficeCommand[] = !currentText.length
      ? [{ type: 'deleteParagraph', blockId }]
      : previous.table || previous.editable === false || previous.truncated
        ? []
        : [
            { type: 'setTextBody', blockId: previous.blockId, text: previousText + currentText },
            { type: 'deleteParagraph', blockId }
          ];
    // Merging into a table cell is refused: body text never crosses the border.
    if (!commands.length) return false;
    pendingMergeFocus.current = { blockId: previous.blockId, caret: [...previousText].length };
    void session.run('transact', { commands }).then((saved) => {
      if (!saved) pendingMergeFocus.current = undefined;
    });
    return true;
  };
  const renderParagraph = (block: DocxBlock) => {
    const key = `block:${block.blockId}`;
    const text = session.values[key] ?? block.text ?? '';
    const style = {
      ...paragraphFormat(block),
      ...(session.staged[`run:${block.blockId}`]?.[0] as WordFormat | undefined)
    };
    const paragraphClassName = `office-word-paragraph is-${String(
      style.style || block.style || 'normal'
    )
      .toLowerCase()
      .replace(/\s/g, '')}`;
    const paragraphStyle: CSSProperties = {
      fontSize: style.fontSizePt ? `${style.fontSizePt}pt` : undefined,
      fontWeight: style.bold === undefined ? undefined : style.bold ? 700 : 400,
      fontStyle: style.italic === undefined ? undefined : style.italic ? 'italic' : 'normal',
      textDecoration:
        style.underline === undefined ? undefined : style.underline ? 'underline' : 'none',
      textAlign: style.align as CSSProperties['textAlign'],
      color: style.textColor as string | undefined,
      fontFamily: wordFontFamily(style),
      lineHeight: style.lineSpacingPercent ? style.lineSpacingPercent / 100 : undefined,
      textIndent: style.firstLineChars ? `${style.firstLineChars}em` : undefined,
      paddingLeft: style.indentLeftChars ? `${style.indentLeftChars}em` : undefined,
      marginTop: style.spaceBeforePt ? `${style.spaceBeforePt}pt` : undefined,
      marginBottom: style.spaceAfterPt ? `${style.spaceAfterPt}pt` : undefined
    };
    const target = selectionForTarget?.({
      blockId: block.blockId,
      label: `${wordBlockLabel(block, blocks)} · ${(block.text || '空段落').slice(0, 36)}`
    });
    return (
      <div
        key={block.blockId}
        data-office-block={block.blockId}
        className={`office-word-block${selected === block.blockId ? ' is-selected' : ''}${
          referenceBlockIds.includes(block.blockId) ? ' is-reference-selected' : ''
        }${proposalKeys.includes(`word:${block.blockId}`) ? ' has-ai-proposal' : ''}`}
      >
        <div className="office-word-block-tools">
          {inlineProposal && proposalKeys.includes(`word:${block.blockId}`) ? (
            <OfficeInlineProposalReview
              key={`${inlineProposal.proposalId}:${block.blockId}`}
              changeKey={`word:${block.blockId}`}
              label="此段落"
              proposal={inlineProposal}
            />
          ) : null}
          {onReferenceSelections ? (
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              className="office-word-reference-select"
              aria-label={`选中${wordBlockLabel(block, blocks)}以引用`}
              aria-pressed={referenceBlockIds.includes(block.blockId)}
              title="选择段落；Shift 连选，Cmd/Ctrl 增减选"
              onClick={(event) => chooseReferenceBlock(block.blockId, event)}
              type="text"
            >
              <Link2 size={13} aria-hidden />
            </TextButton>
          ) : null}
          <OfficeAnnotationChrome
            target={target}
            annotations={annotations}
            submittedAnnotationIds={submittedAnnotationIds}
            proposalReviewScopes={proposalReviewScopes}
            locked={locked}
            onAdd={onAddAnnotation}
            onUpdate={onUpdateAnnotation}
            onRebind={onRebindAnnotation}
            onDelete={onDeleteAnnotation}
            onReference={onReferenceSelection}
          />
        </div>
        {block.pageBreakBefore ? (
          // W-08: the engine carries page breaks as a paragraph property, so
          // the marker rides the block that starts the new page in both modes.
          <div className="office-word-page-break" aria-hidden>
            <span className="office-word-page-break-rule" />
            <span className="office-word-page-break-label">分页符</span>
            <span className="office-word-page-break-rule" />
          </div>
        ) : null}
        {mode === 'read' ? (
          // Reading mode shows the committed body (plus any staged draft) as
          // plain text: no textbox, no caret, no writable entry at all.
          // Hyperlink ranges open in a new tab; only engine-sanctioned
          // http(s)/mailto targets become anchors.
          <p className={paragraphClassName} style={paragraphStyle} data-reading="true">
            {block.list ? (
              <span
                className="office-word-list-marker"
                data-list-kind={block.list.kind}
                data-list-level={block.list.level}
                style={listMarkerStyle(block.list.level)}
                aria-hidden
              >
                {block.list.marker}
              </span>
            ) : null}
            {linkedSegments(text, block.links).map((segment, index) =>
              segment.url && SAFE_LINK.test(segment.url) ? (
                <a
                  key={index}
                  href={segment.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="office-word-link"
                >
                  {segment.text}
                </a>
              ) : (
                segment.text
              )
            )}
            {wordImagePlaceholders(block)}
          </p>
        ) : (
          <div className="office-word-list-line">
            {block.list ? (
              <span
                className="office-word-list-marker"
                data-list-kind={block.list.kind}
                data-list-level={block.list.level}
                style={listMarkerStyle(block.list.level)}
                aria-hidden
              >
                {block.list.marker}
              </span>
            ) : null}
            {wordImagePlaceholders(block)}
            <OfficeWordText
              block={block}
              label={wordBlockLabel(block, blocks)}
              runChanges={runChanges(block.blockId)}
              onRange={setTextRange}
              onNavigate={(direction) => navigateParagraph(block.blockId, direction)}
              onSplit={(range, currentText) => {
                if (locked || block.table || block.editable === false || block.truncated)
                  return false;
                const characters = [...currentText];
                const before = characters.slice(0, range.start).join('');
                const after = characters.slice(range.start + range.count).join('');
                const currentStyle = String(style.style || block.style || 'Normal');
                const nextStyle = /^(title|heading\s*[1-9])$/i.test(currentStyle)
                  ? 'Normal'
                  : currentStyle;
                const nextBlockId =
                  blocks[blocks.findIndex((item) => item.blockId === block.blockId) + 1]?.blockId;
                pendingParagraphFocus.current = { blockId: block.blockId, nextBlockId };
                void session
                  .run('transact', {
                    commands: [
                      { type: 'setTextBody', blockId: block.blockId, text: before },
                      {
                        type: 'insertParagraph',
                        afterBlockId: block.blockId,
                        style: nextStyle,
                        text: after
                      }
                    ]
                  })
                  .then((saved) => {
                    if (!saved) pendingParagraphFocus.current = undefined;
                  });
                return true;
              }}
              onMergeStart={() => mergeParagraphUp(block.blockId)}
              className={paragraphClassName}
              style={paragraphStyle}
              disabled={textLocked || Boolean(block.truncated) || block.editable === false}
              value={text}
              onFocus={() => {
                if (selected !== block.blockId) setTextRange({ start: 0, count: 0 });
                setSelection({ version: session.document?.version, blockId: block.blockId });
                onSelection({
                  blockId: block.blockId,
                  label: `${wordBlockLabel(block, blocks)} · ${(block.text || '空段落').slice(0, 36)}`
                });
              }}
              onChange={(value) => {
                maintainRunRanges(
                  block.blockId,
                  session.values[`block:${block.blockId}`] ?? block.text ?? '',
                  value
                );
                session.stage(
                  key,
                  value === block.text
                    ? []
                    : [{ type: 'setTextBody', blockId: block.blockId, text: value }],
                  value
                );
              }}
            />
          </div>
        )}
      </div>
    );
  };
  const renderedTables = new Set<string>();
  return (
    <div className="office-word-editor office-content-surface" ref={wordRoot}>
      {structureNotice ? (
        <p className="office-word-structure-notice" role="status">
          {structureNotice}
        </p>
      ) : null}
      {onReferenceSelections &&
      selectedReferenceBlocks.length > 0 &&
      selectedReferenceBlocks.length <= 16 &&
      !session.dirty &&
      !locked ? (
        <div
          className="office-word-reference-toolbar office-context-actions office-hover-actions"
          role="toolbar"
          aria-label="段落引用"
        >
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={
              !selectedReferenceBlocks.length ||
              selectedReferenceBlocks.length > 16 ||
              session.dirty ||
              locked
            }
            title={selectedReferenceBlocks.length > 16 ? '一次最多引用 16 段' : undefined}
            onClick={referenceSelectedBlocks}
            type="text"
          >
            <Link2 size={13} aria-hidden />
            引用
            {selectedReferenceBlocks.length > 1
              ? ` ${selectedReferenceBlocks.length} 段`
              : '选中段落'}
          </TextButton>
        </div>
      ) : null}
      {mode === 'edit' && selected && !formatLocked ? (
        <div
          className="office-edit-toolbar office-context-actions office-word-format-actions office-hover-actions"
          aria-label="文档编辑工具"
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest('button')) event.preventDefault();
          }}
        >
          <div className="office-edit-toolbar-group">
            <AntSelect
              aria-label="段落样式"
              disabled={formatLocked}
              value={String(format.style || selectedBlock?.style || 'Normal')}
              onChange={(selectedValue) => setFormat({ style: selectedValue })}
              options={[
                ...(styles.length
                  ? styles
                  : [
                      { id: 'Normal', name: '正文' },
                      { id: 'Title', name: '标题' },
                      { id: 'Heading1', name: '标题 1' },
                      { id: 'Heading2', name: '标题 2' },
                      { id: 'Heading3', name: '标题 3' }
                    ]
                ).map((style) => ({
                  value: String(style.id),
                  label: (
                    <>
                      {(
                        {
                          Normal: '正文',
                          Title: '标题',
                          Heading1: '标题 1',
                          Heading2: '标题 2',
                          Heading3: '标题 3'
                        } as Record<string, string>
                      )[style.id] ?? style.name}
                    </>
                  )
                })),
                ...[
                  selectedBlock?.style &&
                  !styles.some((style) => style.id === selectedBlock.style) &&
                  !['Normal', 'Title', 'Heading1', 'Heading2', 'Heading3'].includes(
                    selectedBlock.style
                  )
                    ? { value: String(selectedBlock.style), label: <>{selectedBlock.style}</> }
                    : null
                ].filter((option) => option !== null)
              ]}
            />
            <TextInput
              type="number"
              aria-label={formatMixed.fontSizePt ? '段落字号（混合）' : '段落字号'}
              min={1}
              max={400}
              step={0.5}
              disabled={formatLocked}
              value={formatMixed.fontSizePt ? '' : Number(format.fontSizePt || 10.5)}
              onChange={(event) => {
                const size = Number(event.target.value);
                if (size >= 1 && size <= 400) setFormat({ fontSizePt: size });
              }}
            />
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label={formatMixed.bold ? '段落加粗（混合）' : '段落加粗'}
              data-mixed={formatMixed.bold || undefined}
              aria-pressed={formatMixed.bold ? 'mixed' : Boolean(format.bold)}
              disabled={formatLocked}
              onClick={() => setFormat({ bold: formatMixed.bold ? true : !format.bold })}
              type="text"
            >
              <Bold size={14} />
            </TextButton>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label={formatMixed.italic ? '段落斜体（混合）' : '段落斜体'}
              data-mixed={formatMixed.italic || undefined}
              aria-pressed={formatMixed.italic ? 'mixed' : Boolean(format.italic)}
              disabled={formatLocked}
              onClick={() => setFormat({ italic: formatMixed.italic ? true : !format.italic })}
              type="text"
            >
              <Italic size={14} />
            </TextButton>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label={formatMixed.underline ? '段落下划线（混合）' : '段落下划线'}
              data-mixed={formatMixed.underline || undefined}
              aria-pressed={formatMixed.underline ? 'mixed' : Boolean(format.underline)}
              disabled={formatLocked}
              onClick={() =>
                setFormat({ underline: formatMixed.underline ? true : !format.underline })
              }
              type="text"
            >
              <Underline size={14} />
            </TextButton>
            <OfficeColorPicker
              label={formatMixed.textColor ? '段落文字颜色（混合）' : '段落文字颜色'}
              value={formatMixed.textColor ? '' : String(format.textColor || '#263445')}
              disabled={formatLocked}
              onChange={(color) => setFormat({ textColor: color || '#263445' })}
            >
              <ColorTrigger
                label={formatMixed.textColor ? '段落文字颜色（混合）' : '段落文字颜色'}
                value={formatMixed.textColor ? undefined : format.textColor}
                fallback="#263445"
                disabled={formatLocked}
              />
            </OfficeColorPicker>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="项目符号列表"
              aria-pressed={selectedBlock?.list?.kind === 'bullet'}
              disabled={locked || session.dirty}
              onClick={() => toggleList('bullet')}
              type="text"
            >
              <List size={14} />
            </TextButton>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="编号列表"
              aria-pressed={selectedBlock?.list?.kind === 'decimal'}
              disabled={locked || session.dirty}
              onClick={() => toggleList('decimal')}
              type="text"
            >
              <ListOrdered size={14} />
            </TextButton>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="减少列表层级"
              title="减少列表层级"
              disabled={
                locked || session.dirty || !selectedBlock?.list || selectedBlock.list.level <= 0
              }
              onClick={() => shiftList(-1)}
              type="text"
            >
              <Outdent size={14} />
            </TextButton>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="增加列表层级"
              title="增加列表层级"
              disabled={
                locked || session.dirty || !selectedBlock?.list || selectedBlock.list.level >= 8
              }
              onClick={() => shiftList(1)}
              type="text"
            >
              <Indent size={14} />
            </TextButton>
            <TextInput
              type="text"
              aria-label="链接地址"
              placeholder="https://…"
              disabled={locked || session.dirty}
              value={linkUrl}
              onChange={(event) => {
                setLinkUrl(event.target.value);
                if (linkNotice) setLinkNotice('');
              }}
            />
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="插入链接"
              title={
                textRange.count
                  ? `把选中的 ${textRange.count} 个字符设为链接`
                  : '先在段落中选中要链接的文字'
              }
              disabled={locked || session.dirty || !textRange.count}
              onClick={insertLink}
              type="text"
            >
              <Link2 size={14} />
            </TextButton>
            {linkNotice ? (
              <span className="office-word-link-notice" role="status">
                {linkNotice}
              </span>
            ) : null}
            <FilePicker
              ref={imageInput}
              hidden
              accept="image/png,image/jpeg"
              aria-label="选择要插入的图片"
              onChange={(event) => void insertImage(event.target.files?.[0])}
            />
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="插入图片"
              title={selected ? '在选中段落之后插入图片' : '在文档末尾插入图片'}
              disabled={
                locked || session.dirty || uploadingImage || selectedBlock?.type === 'table'
              }
              onClick={() => imageInput.current?.click()}
              type="text"
            >
              <ImagePlus size={14} />
            </TextButton>
            {imageNotice ? (
              <span className="office-word-image-notice" role="status">
                {imageNotice}
              </span>
            ) : null}
          </div>
          <Disclosure className="office-word-more-format">
            <Disclosure.Summary aria-label="更多段落格式">
              更多格式
              <ChevronDown size={13} aria-hidden />
            </Disclosure.Summary>
            <div className="office-edit-toolbar-group">
              <AntSelect
                aria-label={formatMixed.fontEa ? '中文字体（混合）' : '中文字体'}
                disabled={formatLocked}
                value={formatMixed.fontEa ? '' : String(format.fontEa || '')}
                onChange={(selectedValue) => setRun({ fontEa: selectedValue })}
                options={[
                  { value: '', label: <>中文字体</> },
                  ...[
                    format.fontEa && !EA_FONTS.includes(format.fontEa)
                      ? { value: String(format.fontEa), label: <>{format.fontEa}</> }
                      : null
                  ].filter((option) => option !== null),
                  ...EA_FONTS.map((font) => ({ value: String(font), label: <>{font}</> }))
                ]}
              />
              <AntSelect
                aria-label={formatMixed.fontLatin ? '西文字体（混合）' : '西文字体'}
                disabled={formatLocked}
                value={formatMixed.fontLatin ? '' : String(format.fontLatin || '')}
                onChange={(selectedValue) => setRun({ fontLatin: selectedValue })}
                options={[
                  { value: '', label: <>西文字体</> },
                  ...[
                    format.fontLatin && !LATIN_FONTS.includes(format.fontLatin)
                      ? { value: String(format.fontLatin), label: <>{format.fontLatin}</> }
                      : null
                  ].filter((option) => option !== null),
                  ...LATIN_FONTS.map((font) => ({ value: String(font), label: <>{font}</> }))
                ]}
              />
              <AntSelect
                aria-label="段落行距"
                disabled={formatLocked}
                value={String(format.lineSpacingPercent || 100)}
                onChange={(selectedValue) =>
                  setFormat({ lineSpacingPercent: Number(selectedValue) })
                }
                options={[
                  ...LINE_SPACING.map((value) => ({
                    value: String(value),
                    label: <>行距 {value} %</>
                  }))
                ]}
              />
              <AntSelect
                aria-label="首行缩进"
                disabled={formatLocked}
                value={String(format.firstLineChars || 0)}
                onChange={(selectedValue) => setFormat({ firstLineChars: Number(selectedValue) })}
                options={[
                  { value: String(0), label: <>无首行缩进</> },
                  { value: String(2), label: <>首行缩进 2 字</> }
                ]}
              />
              <AntSelect
                aria-label="左缩进"
                disabled={formatLocked}
                value={String(format.indentLeftChars || 0)}
                onChange={(selectedValue) => setFormat({ indentLeftChars: Number(selectedValue) })}
                options={[
                  { value: String(0), label: <>无左缩进</> },
                  { value: String(1), label: <>左缩进 1 字</> },
                  { value: String(2), label: <>左缩进 2 字</> },
                  { value: String(4), label: <>左缩进 4 字</> }
                ]}
              />
              <AntSelect
                aria-label="段落对齐"
                disabled={formatLocked}
                value={String(format.align || 'left')}
                onChange={(selectedValue) => setFormat({ align: selectedValue })}
                options={[
                  { value: 'left', label: <>左对齐</> },
                  { value: 'center', label: <>居中</> },
                  { value: 'right', label: <>右对齐</> },
                  { value: 'justify', label: <>两端对齐</> }
                ]}
              />
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                aria-label="在此段前分页"
                aria-pressed={selectedBlock?.pageBreakBefore === true}
                title={selectedBlock?.pageBreakBefore === true ? '取消段前分页' : '在此段前分页'}
                disabled={formatLocked}
                onClick={() => setFormat({ pageBreakBefore: !selectedBlock?.pageBreakBefore })}
                type="text"
              >
                <SquareSplitHorizontal size={14} />
              </TextButton>
            </div>
          </Disclosure>
          <div className="office-edit-toolbar-group">
            <Disclosure className="office-insert-table">
              <Disclosure.Summary>
                <Table2 size={14} />
                表格
              </Disclosure.Summary>
              <div>
                <label>
                  行
                  <TextInput
                    type="number"
                    aria-label="插入表格行数"
                    min={1}
                    max={20}
                    value={tableRows}
                    onChange={(event) => setTableRows(Number(event.target.value))}
                  />
                </label>
                <label>
                  列
                  <TextInput
                    type="number"
                    aria-label="插入表格列数"
                    min={1}
                    max={10}
                    value={tableColumns}
                    onChange={(event) => setTableColumns(Number(event.target.value))}
                  />
                </label>
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  disabled={
                    locked ||
                    session.dirty ||
                    Boolean(selectedBlock && selectedBlock.type !== 'paragraph') ||
                    !Number.isInteger(tableRows) ||
                    tableRows < 1 ||
                    tableRows > 20 ||
                    !Number.isInteger(tableColumns) ||
                    tableColumns < 1 ||
                    tableColumns > 10
                  }
                  onClick={() =>
                    void session.run('transact', {
                      commands: [
                        {
                          type: 'insertTable',
                          rows: tableRows,
                          columns: tableColumns,
                          ...(selected ? { afterBlockId: selected } : {})
                        }
                      ]
                    })
                  }
                  type="text"
                >
                  插入表格
                </TextButton>
              </div>
            </Disclosure>
          </div>
        </div>
      ) : null}
      {mode === 'edit' && selected && (selectedBlock?.links?.length ?? 0) > 0 ? (
        <div
          className="office-edit-toolbar office-context-actions office-word-link-actions office-hover-actions"
          aria-label="文档链接工具"
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest('button')) event.preventDefault();
          }}
        >
          <div className="office-edit-toolbar-group">
            {selectedBlock?.links?.map((link, index) => {
              // Links are scalar ranges; slices use grapheme-safe spread offsets.
              const linkText = [...(selectedBlock.text ?? '')]
                .slice(link.start, link.start + link.count)
                .join('');
              return (
                <TextButton
                  key={`${link.start}:${link.count}:${index}`}
                  autoInsertSpace={false}
                  htmlType="button"
                  aria-label={`移除链接「${linkText}」`}
                  title={link.url}
                  disabled={locked || session.dirty}
                  onClick={() =>
                    void session.run('transact', {
                      commands: [
                        {
                          type: 'removeHyperlink',
                          blockId: selectedBlock!.blockId,
                          start: link.start
                        }
                      ]
                    })
                  }
                  type="text"
                >
                  移除链接「{linkText}」
                </TextButton>
              );
            })}
          </div>
        </div>
      ) : null}
      <OfficeWordTools
        session={session}
        activeBlock={selected}
        readOnly={mode === 'read'}
        onFocusBlock={(id) => {
          const block = [
            ...(wordRoot.current?.querySelectorAll<HTMLElement>('[data-office-block]') ?? [])
          ].find((node) => node.dataset.officeBlock === id);
          block?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          if (mode === 'edit') block?.querySelector<HTMLElement>('[role="textbox"]')?.focus();
        }}
      >
        <div
          ref={wordPages}
          className="office-word-pages"
          style={fitWidth ? ({ '--office-document-zoom': fittedZoom } as CSSProperties) : undefined}
        >
          {officeWordPages(blocks).map((pageBlocks, pageIndex, allPages) => (
            <article
              key={pageIndex}
              className="office-word-paper"
              aria-label={`文档第 ${pageIndex + 1} 页`}
              style={{
                width: inspectWordWidth(session),
                minHeight: `${session.document?.result?.inspect?.pageLayout?.heightPt ?? 841.9}pt`,
                paddingTop: `${session.document?.result?.inspect?.pageLayout?.marginTopPt ?? 72}pt`,
                paddingBottom: `${session.document?.result?.inspect?.pageLayout?.marginBottomPt ?? 72}pt`,
                paddingLeft: `${session.document?.result?.inspect?.pageLayout?.marginLeftPt ?? 90}pt`,
                paddingRight: `${session.document?.result?.inspect?.pageLayout?.marginRightPt ?? 90}pt`
              }}
            >
              <span className="office-word-page-number">{pageIndex + 1}</span>
              {decorationStrip('header', mode === 'edit' && pageIndex === 0, pageIndex)}
              {pageBlocks.map((block) => {
                if (block.type === 'paragraph') return renderParagraph(block);
                const tableId = block.type === 'table' ? block.blockId : block.table;
                if (!tableId || renderedTables.has(tableId)) return null;
                renderedTables.add(tableId);
                const cells = blocks.filter(
                  (item) => item.type === 'cell' && item.table === tableId
                );
                const table = blocks.find(
                  (item) => item.blockId === tableId && item.type === 'table'
                );
                // W-05: structural table edits hang off the selected cell of
                // this table — same immediate-transaction path as insertTable.
                const selectedCell =
                  selected && mode === 'edit'
                    ? cells.find((item) => item.blockId === selected)
                    : undefined;
                const row = selectedCell?.row ?? 0;
                const column = selectedCell?.column ?? 0;
                // W-05: merge gestures extend to the neighbouring cell's full
                // grid extent. The runtime refuses regions crossing a vertical
                // merge, so the buttons stay disabled for cells already inside
                // or adjacent to one; split targets the merge anchor only.
                const cellSpan = selectedCell?.columnSpan ?? 1;
                const cellRows = selectedCell?.rowSpan ?? 1;
                const plainCell = (item: (typeof cells)[number] | undefined): item is DocxBlock =>
                  !!item && !item.continuation && !(item.rowSpan ?? 1 > 1);
                const nextRight = plainCell(selectedCell)
                  ? cells.find((item) => item.row === row && item.column === column + cellSpan)
                  : undefined;
                const mergeRightOk = plainCell(nextRight);
                const below = plainCell(selectedCell)
                  ? cells.find((item) => item.row === row + cellRows && item.column === column)
                  : undefined;
                const mergeDownOk = plainCell(below) && (below!.columnSpan ?? 1) === cellSpan;
                const splitOk =
                  !!selectedCell && !selectedCell.continuation && (cellSpan > 1 || cellRows > 1);
                const pending =
                  pendingTableDelete &&
                  pendingTableDelete.tableId === tableId &&
                  pendingTableDelete.index === (pendingTableDelete.kind === 'row' ? row : column)
                    ? pendingTableDelete
                    : undefined;
                const pendingMerge =
                  pendingTableMerge &&
                  pendingTableMerge.tableId === tableId &&
                  pendingTableMerge.fromRow === row &&
                  pendingTableMerge.fromColumn === column
                    ? pendingTableMerge
                    : undefined;
                return (
                  <div key={tableId} className="office-word-table-block">
                    {selectedCell ? (
                      <div
                        className="office-edit-toolbar office-context-actions office-word-table-actions office-hover-actions"
                        role="toolbar"
                        aria-label={`表格 ${tableId} 结构`}
                      >
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="上方插入行"
                          disabled={locked || session.dirty}
                          onClick={() =>
                            runTableEdit({ type: 'insertTableRow', tableId, atRow: row })
                          }
                          type="text"
                        >
                          <Plus size={13} aria-hidden />
                          上方插入行
                        </TextButton>
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="下方插入行"
                          disabled={locked || session.dirty}
                          onClick={() =>
                            runTableEdit({ type: 'insertTableRow', tableId, atRow: row + 1 })
                          }
                          type="text"
                        >
                          <Plus size={13} aria-hidden />
                          下方插入行
                        </TextButton>
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="删除本行"
                          disabled={locked || session.dirty}
                          onClick={() => requestTableDelete(tableId, 'row', row)}
                          type="text"
                        >
                          删除本行
                        </TextButton>
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="左侧插入列"
                          disabled={locked || session.dirty}
                          onClick={() =>
                            runTableEdit({ type: 'insertTableColumn', tableId, atColumn: column })
                          }
                          type="text"
                        >
                          <Plus size={13} aria-hidden />
                          左侧插入列
                        </TextButton>
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="右侧插入列"
                          disabled={locked || session.dirty}
                          onClick={() =>
                            runTableEdit({
                              type: 'insertTableColumn',
                              tableId,
                              atColumn: column + 1
                            })
                          }
                          type="text"
                        >
                          <Plus size={13} aria-hidden />
                          右侧插入列
                        </TextButton>
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="删除本列"
                          disabled={locked || session.dirty}
                          onClick={() => requestTableDelete(tableId, 'column', column)}
                          type="text"
                        >
                          删除本列
                        </TextButton>
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="向右合并"
                          title={
                            mergeRightOk
                              ? '把右侧相邻单元格并入本格，内容合并为多段'
                              : '右侧没有可合并的普通单元格（可能已到表格右缘或存在纵向合并）'
                          }
                          disabled={locked || session.dirty || !mergeRightOk}
                          onClick={() =>
                            nextRight?.column !== undefined &&
                            requestTableMerge(
                              tableId,
                              row,
                              column,
                              row,
                              nextRight.column + (nextRight.columnSpan ?? 1) - 1
                            )
                          }
                          type="text"
                        >
                          向右合并
                        </TextButton>
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="向下合并"
                          title={
                            mergeDownOk
                              ? '把下方相邻单元格并入本格，各段内容保留在原行'
                              : '下方没有列宽相同的普通单元格（可能已到表格底部或存在纵向合并）'
                          }
                          disabled={locked || session.dirty || !mergeDownOk}
                          onClick={() =>
                            requestTableMerge(tableId, row, column, row + cellRows, column)
                          }
                          type="text"
                        >
                          向下合并
                        </TextButton>
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          aria-label="拆分单元格"
                          title={
                            splitOk
                              ? '把合并的单元格还原为独立网格，内容保留在第一格'
                              : '本格未合并；纵向合并请在最上格拆分'
                          }
                          disabled={locked || session.dirty || !splitOk}
                          onClick={() =>
                            runTableEdit({
                              type: 'splitTableCell',
                              tableId,
                              row,
                              column
                            })
                          }
                          type="text"
                        >
                          拆分单元格
                        </TextButton>
                        <span className="office-word-table-size">
                          <label>
                            列宽
                            <TextInput
                              key={`w:${tableId}:${column}:${table?.columnWidths?.[column] ?? ''}`}
                              aria-label="列宽（厘米）"
                              title="当前列宽；输入厘米值后回车或失焦应用"
                              defaultValue={tableCm(table?.columnWidths?.[column])}
                              placeholder="自动"
                              disabled={locked || session.dirty}
                              onBlur={(event) =>
                                commitTableSize(
                                  tableId,
                                  'column',
                                  column,
                                  event.target.value,
                                  table?.columnWidths?.[column] ?? null
                                )
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') event.currentTarget.blur();
                              }}
                            />
                            厘米
                          </label>
                        </span>
                        <span className="office-word-table-size">
                          <label>
                            行高
                            <TextInput
                              key={`h:${tableId}:${row}:${table?.rowHeights?.[row] ?? ''}`}
                              aria-label="行高（厘米）"
                              title="当前行高；输入厘米值后回车或失焦应用，行为最小高度"
                              defaultValue={tableCm(table?.rowHeights?.[row])}
                              placeholder="自动"
                              disabled={locked || session.dirty}
                              onBlur={(event) =>
                                commitTableSize(
                                  tableId,
                                  'row',
                                  row,
                                  event.target.value,
                                  table?.rowHeights?.[row] ?? null
                                )
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') event.currentTarget.blur();
                              }}
                            />
                            厘米
                          </label>
                        </span>
                        {pending ? (
                          <span className="office-word-table-confirm" role="status">
                            {pending.kind === 'row' ? '删除本行' : '删除本列'}将丢弃{' '}
                            {pending.nonEmpty} 个非空单元格
                            <TextButton
                              autoInsertSpace={false}
                              htmlType="button"
                              aria-label={`确认${pending.kind === 'row' ? '删除本行' : '删除本列'}`}
                              disabled={locked || session.dirty}
                              onClick={() => runTableDelete(tableId, pending.kind, pending.index)}
                              type="text"
                            >
                              确认删除
                            </TextButton>
                            <TextButton
                              autoInsertSpace={false}
                              htmlType="button"
                              aria-label="取消删除"
                              onClick={() => setPendingTableDelete(undefined)}
                              type="text"
                            >
                              取消
                            </TextButton>
                          </span>
                        ) : null}
                        {pendingMerge ? (
                          <span className="office-word-table-confirm" role="status">
                            合并将把 {pendingMerge.nonEmpty} 个非空单元格的内容合并为多段
                            <TextButton
                              autoInsertSpace={false}
                              htmlType="button"
                              aria-label="确认合并"
                              disabled={locked || session.dirty}
                              onClick={() =>
                                runTableMerge(
                                  pendingMerge.tableId,
                                  pendingMerge.fromRow,
                                  pendingMerge.fromColumn,
                                  pendingMerge.toRow,
                                  pendingMerge.toColumn
                                )
                              }
                              type="text"
                            >
                              确认合并
                            </TextButton>
                            <TextButton
                              autoInsertSpace={false}
                              htmlType="button"
                              aria-label="取消合并"
                              onClick={() => setPendingTableMerge(undefined)}
                              type="text"
                            >
                              取消
                            </TextButton>
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    <WordTableView table={table} cells={cells} renderParagraph={renderParagraph} />
                  </div>
                );
              })}
              {decorationStrip(
                'footer',
                mode === 'edit' && pageIndex === allPages.length - 1,
                pageIndex
              )}
            </article>
          ))}
        </div>
      </OfficeWordTools>
    </div>
  );
}

/** W-05: the Word table body with merged cells and committed sizes. A real
 * (non-continuation) anchor renders one td carrying colSpan/rowSpan; the
 * coordinates its rectangle covers render no td of their own, and the
 * continuation paragraphs land inside the anchor's td — how Word shows a
 * merged region. Widths/heights come from the table block in twips (dxa);
 * 15 twips ≈ 1 px at 96 dpi. */
function WordTableView({
  table,
  cells,
  renderParagraph
}: {
  table?: DocxBlock;
  cells: readonly DocxBlock[];
  renderParagraph: (block: DocxBlock) => ReactNode;
}) {
  const groups = new Map<string, DocxBlock[]>();
  for (const item of cells) {
    const key = `${item.row ?? 0}:${item.column ?? 0}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const anchors = [...groups.entries()].map(([key, group]) => {
    const [row, column] = key.split(':').map(Number) as [number, number];
    return {
      key,
      row,
      column,
      columnSpan: group[0]!.columnSpan ?? 1,
      rowSpan: group[0]!.rowSpan ?? 1,
      continuation: group[0]!.continuation === true
    };
  });
  const covered = new Set<string>();
  for (const anchor of anchors) {
    if (anchor.continuation) continue;
    for (let row = anchor.row; row < anchor.row + anchor.rowSpan; row += 1)
      for (let column = anchor.column; column < anchor.column + anchor.columnSpan; column += 1)
        covered.add(`${row}:${column}`);
  }
  const anchorAt = new Map(anchors.map((anchor) => [anchor.key, anchor]));
  const blocksIn = (anchor: (typeof anchors)[number]): DocxBlock[] =>
    cells.filter(
      (item) =>
        (item.row ?? 0) >= anchor.row &&
        (item.row ?? 0) < anchor.row + anchor.rowSpan &&
        (item.column ?? 0) >= anchor.column &&
        (item.column ?? 0) < anchor.column + anchor.columnSpan
    );
  return (
    <table className="office-word-table">
      {table?.columnWidths ? (
        <colgroup>
          {table.columnWidths.map((width, index) => (
            <col key={index} style={{ width: `${Math.max(1, Math.round(width / 15))}px` }} />
          ))}
        </colgroup>
      ) : null}
      <tbody>
        {Array.from(
          { length: table?.rows || Math.max(0, ...cells.map((item) => (item.row ?? 0) + 1)) },
          (_, rowIndex) => (
            <tr
              key={rowIndex}
              style={
                table?.rowHeights?.[rowIndex]
                  ? {
                      height: `${Math.max(1, Math.round((table.rowHeights[rowIndex] ?? 0) / 15))}px`
                    }
                  : undefined
              }
            >
              {Array.from({ length: table?.columns || 1 }, (_, columnIndex) => {
                const key = `${rowIndex}:${columnIndex}`;
                const found = anchorAt.get(key);
                // Orphaned continuations (no restart above) fall back to a
                // plain cell so no content disappears.
                const anchor = found && !found.continuation ? found : undefined;
                if (covered.has(key) && !anchor) return null;
                return (
                  <td
                    key={columnIndex}
                    colSpan={anchor && anchor.columnSpan > 1 ? anchor.columnSpan : undefined}
                    rowSpan={anchor && anchor.rowSpan > 1 ? anchor.rowSpan : undefined}
                  >
                    {(anchor
                      ? blocksIn(anchor)
                      : cells.filter((item) => item.row === rowIndex && item.column === columnIndex)
                    ).map(renderParagraph)}
                  </td>
                );
              })}
            </tr>
          )
        )}
      </tbody>
    </table>
  );
}

function inspectWordWidth(session: OfficeSession) {
  const layout = session.document?.result?.inspect?.pageLayout;
  return layout ? `${layout.widthPt}pt` : '595.3pt';
}

function columnName(column: number): string {
  let name = '';
  for (let value = column + 1; value > 0; value = Math.floor((value - 1) / 26))
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}
const chartTypeLabels = { bar: '柱形图', line: '折线图', pie: '饼图' } as const;
const chartColors = ['#5b8ff9', '#61ddaa', '#f6bd16', '#f08bb4', '#7262fd', '#78d3f8'];
const roundChart = (value: number): number => Math.round(value * 100) / 100;
/** Cached chart values become finite numbers or gaps — blanks never turn into
 * silent zeros, so the preview shows exactly what the engine recorded. */
function chartNumbers(values: string[]): Array<number | null> {
  return values.map((value) => {
    const numeric = Number(value);
    return value !== '' && Number.isFinite(numeric) ? numeric : null;
  });
}
/** One native chart drawn from its cached values: bars share a zero baseline
 * (negatives hang below it), line gaps break the polyline, pie keeps only the
 * positive finite slices, and a chart without cached points says so. */
function OfficeSheetChartFigure({
  chart,
  index
}: {
  chart: NonNullable<XlsxSheet['charts']>[number];
  index: number;
}) {
  const title = chart.title === '' ? `图表 ${index + 1}` : chart.title;
  const labels =
    chart.categories?.values.map((value, position) =>
      value === '' ? `第 ${position + 1} 项` : value
    ) ?? (chart.series[0]?.values ?? []).map((_, position) => `第 ${position + 1} 项`);
  const plotLeft = 8;
  const plotRight = 312;
  const plotTop = 8;
  const plotBottom = 140;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;
  const numbers = chart.series.map((item) => chartNumbers(item.values));
  const finite = numbers.flat().filter((value): value is number => value !== null);
  const max = Math.max(...finite, 0);
  const min = Math.min(...finite, 0);
  const span = max - min || 1;
  const yOf = (value: number) => plotBottom - ((value - min) / span) * plotHeight;
  const marks: ReactNode[] = [];
  if (chart.chartType === 'pie') {
    const slices = chartNumbers(chart.series[0]?.values ?? [])
      .map((value, position) => ({
        value,
        label: labels[position] ?? `第 ${position + 1} 项`
      }))
      .filter(
        (item): item is { value: number; label: string } => item.value !== null && item.value > 0
      );
    const total = slices.reduce((sum, item) => sum + item.value, 0);
    let angle = -Math.PI / 2;
    for (const [position, slice] of slices.entries()) {
      const sweep = (slice.value / total) * Math.PI * 2;
      const end = angle + sweep;
      marks.push(
        <path
          key={position}
          d={`M 160 76 L ${roundChart(160 + 60 * Math.cos(angle))} ${roundChart(
            76 + 60 * Math.sin(angle)
          )} A 60 60 0 ${sweep > Math.PI ? 1 : 0} 1 ${roundChart(160 + 60 * Math.cos(end))} ${roundChart(
            76 + 60 * Math.sin(end)
          )} Z`}
          fill={chartColors[position % chartColors.length]}
        />
      );
      angle = end;
    }
  } else if (finite.length) {
    marks.push(
      <line
        key="zero"
        x1={plotLeft}
        x2={plotRight}
        y1={roundChart(yOf(0))}
        y2={roundChart(yOf(0))}
        stroke="#d0d5dd"
      />
    );
  }
  if (chart.chartType === 'bar') {
    const slot = plotWidth / Math.max(labels.length, 1);
    const lane = slot / Math.max(chart.series.length, 1);
    const barWidth = lane * 0.8;
    for (const [seriesIndex, values] of numbers.entries()) {
      values.forEach((value, position) => {
        if (value === null) return;
        const height = (Math.abs(value) / span) * plotHeight;
        marks.push(
          <rect
            key={`${seriesIndex}-${position}`}
            x={roundChart(plotLeft + position * slot + seriesIndex * lane + (lane - barWidth) / 2)}
            y={roundChart(value >= 0 ? yOf(value) : yOf(0))}
            width={roundChart(barWidth)}
            height={roundChart(Math.max(height, 1))}
            fill={chartColors[seriesIndex % chartColors.length]}
          />
        );
      });
    }
  } else if (chart.chartType === 'line') {
    for (const [seriesIndex, values] of numbers.entries()) {
      const step = labels.length > 1 ? plotWidth / (labels.length - 1) : 0;
      const segment: number[] = [];
      const flush = () => {
        if (segment.length >= 2)
          marks.push(
            <polyline
              key={`line-${seriesIndex}-${segment[0]}`}
              fill="none"
              stroke={chartColors[seriesIndex % chartColors.length]}
              strokeWidth="2"
              points={segment
                .map(
                  (position) =>
                    `${roundChart(plotLeft + position * step)},${roundChart(yOf(values[position]!))}`
                )
                .join(' ')}
            />
          );
        else if (segment.length === 1)
          marks.push(
            <circle
              key={`point-${seriesIndex}-${segment[0]}`}
              cx={roundChart(plotLeft + segment[0] * step)}
              cy={roundChart(yOf(values[segment[0]]!))}
              r="2.5"
              fill={chartColors[seriesIndex % chartColors.length]}
            />
          );
        segment.length = 0;
      };
      values.forEach((value, position) => {
        if (value === null) flush();
        else segment.push(position);
      });
      flush();
    }
  }
  return (
    <figure className="office-sheet-chart">
      <figcaption>{`${title} · ${chartTypeLabels[chart.chartType]} · 位于 ${chart.anchor}`}</figcaption>
      {marks.length ? (
        <svg
          className="office-chart-svg"
          viewBox="0 0 320 152"
          role="img"
          aria-label={`${title}（缓存值预览）`}
        >
          {marks}
        </svg>
      ) : (
        <p>暂无缓存数据</p>
      )}
      <ul className="office-chart-series">
        {chart.series.map((item, seriesIndex) => (
          <li key={`${item.range}-${seriesIndex}`}>
            <span
              aria-hidden
              style={{ background: chartColors[seriesIndex % chartColors.length] }}
            />
            {item.name === '' ? item.range : `${item.name}：${item.range}`}
          </li>
        ))}
      </ul>
    </figure>
  );
}

export function OfficeSheetEditor({
  session,
  onSelection,
  annotations,
  submittedAnnotationIds,
  proposalReviewScopes,
  proposalKeys = [],
  inlineProposal,
  selectionForTarget,
  onAddAnnotation,
  onUpdateAnnotation,
  onRebindAnnotation,
  onDeleteAnnotation,
  onReferenceSelection,
  onReferenceSelections,
  focus
}: Props) {
  const [activeSheet, setActiveSheet] = useState('');
  const [start, setStart] = useState(0);
  const [columnStart, setColumnStart] = useState(0);
  const [activeCell, setActiveCell] = useState('A1');
  const [hasCellSelection, setHasCellSelection] = useState(false);
  const [selectedRange, setSelectedRange] = useState('A1');
  const gridRoot = useRef<HTMLDivElement>(null);
  const range = sheetReferenceRange(selectedRange);
  const [address, setAddress] = useState('A1');
  const [addressError, setAddressError] = useState('');
  const [pendingSheetName, setPendingSheetName] = useState('');
  const inspect = session.document?.result?.inspect;
  const xlsxCommands = session.capabilities?.formatCapabilities?.find(
    (item) => item.format === 'xlsx'
  )?.commands;
  const styleLocked = !xlsxCommands?.includes('setCellStyle');
  const sheets = session.document?.result?.inspect?.sheets ?? [];
  const sheet = sheets.find((item) => item.sheetId === activeSheet) ?? sheets[0];
  useEffect(() => {
    const added = pendingSheetName && sheets.find((item) => item.name === pendingSheetName);
    if (!added) return;
    setActiveSheet(added.sheetId);
    setStart(0);
    setColumnStart(0);
    setActiveCell('A1');
    setSelectedRange('A1');
    setAddress('A1');
    onSelection({ sheetId: added.sheetId, cell: 'A1', label: added.name });
    setPendingSheetName('');
  }, [pendingSheetName, sheets, onSelection]);
  // A spreadsheet viewport is addressable beyond the current used range.
  // Keep navigation and rendering on the same 50×20 page boundaries; sizing
  // from rowCount/columnCount otherwise creates gaps in a newly empty sheet.
  const rows = Math.min(50, 1048576 - start);
  const columns = Math.min(20, 16384 - columnStart);
  const sheetWindow = useOfficeSheetWindow(
    session.document,
    sheet,
    start + 1,
    columnStart + 1,
    rows,
    columns
  );
  // Filtered-out rows keep their data; the grid just does not render them.
  const hiddenSheetRows = new Set(sheetWindow.sheet?.hiddenRows ?? []);
  const sheetFilter = sheetWindow.sheet?.filter ?? null;
  const locked = Boolean(
    session.busy ||
    session.conflict ||
    session.uncertain ||
    session.awaitingRefresh ||
    inspect?.editable === false ||
    sheet?.editable === false ||
    !sheetWindow.sheet
  );
  const cellLocked = Boolean(
    (session.busy && session.busy !== 'transact') ||
    session.conflict ||
    session.uncertain ||
    session.awaitingRefresh ||
    inspect?.editable === false ||
    sheet?.editable === false ||
    !sheetWindow.sheet
  );
  useEffect(() => {
    if (focus?.sheetId) setActiveSheet(focus.sheetId);
  }, [focus?.sheetId]);
  useEffect(() => {
    const cell =
      focus?.cell ??
      (focus?.range ? sheetReferenceRange(focus.range)?.address.split(':')[0] : undefined);
    if (!cell) return;
    const position = sheetCellPosition(cell);
    if (!position) return;
    setStart(Math.floor((position.row - 1) / 50) * 50);
    setColumnStart(Math.floor((position.column - 1) / 20) * 20);
    setActiveCell(cell);
    setSelectedRange(focus?.range ?? cell);
    setAddress(cell);
  }, [focus?.cell, focus?.range, focus?.sheetId]);
  if (!sheet) return <p>暂无工作表</p>;
  const selectedCellCount = range
    ? (range.right - range.left + 1) * (range.bottom - range.top + 1)
    : 0;
  const visibleRowCount = (top: number, bottom: number): number => {
    let count = 0;
    for (let row = top; row <= bottom; row += 1) if (!hiddenSheetRows.has(row)) count += 1;
    return count;
  };
  const referenceSelectedCells = () => {
    if (!onReferenceSelections || session.dirty || locked || !range) return;
    if (selectedCellCount > 1) {
      const reference = selectionForTarget?.({
        sheetId: sheet.sheetId,
        range: range.address,
        label: `${sheet.name} · ${range.address}`
      });
      if (reference) onReferenceSelections([reference]);
      return;
    }
    const references: OfficeSelection[] = [];
    for (let row = range.top; row <= range.bottom; row++) {
      for (let column = range.left; column <= range.right; column++) {
        const cell = `${sheetColumnName(column)}${row}`;
        const reference = selectionForTarget?.({
          sheetId: sheet.sheetId,
          cell,
          label: `${sheet.name} · ${cell}`
        });
        if (!reference) return;
        references.push(reference);
      }
    }
    if (references.length) onReferenceSelections(references);
  };
  const cells = new Map((sheetWindow.sheet?.cells ?? []).map((cell) => [cell.cell, cell]));
  const navigate = (row: number, column: number, cell = `${columnName(column)}${row + 1}`) => {
    setHasCellSelection(true);
    setStart(row);
    setColumnStart(column);
    setActiveCell(cell);
    setSelectedRange(cell);
    setAddress(cell);
    setAddressError('');
    onSelection({ sheetId: sheet.sheetId, label: sheet.name });
  };
  const rangeStyles = Object.values(session.staged)
    .flat()
    .filter((command) => command.type === 'setRangeStyle' && command.sheetId === sheet.sheetId)
    .map((command) => ({
      range: sheetRange(String(command.range)),
      style: command.style as XlsxCellFormat
    }));
  const inRange = (cell: string, area = range) => {
    const position = sheetCellPosition(cell);
    return Boolean(
      position &&
      area &&
      position.row >= area.top &&
      position.row <= area.bottom &&
      position.column >= area.left &&
      position.column <= area.right
    );
  };
  const proposalRanges = proposalKeys
    .filter((key) => key.startsWith(`range:${sheet.sheetId}:`))
    .map((key) => sheetReferenceRange(key.slice(`range:${sheet.sheetId}:`.length)))
    .filter((area) => area !== undefined);
  const merged = (sheetWindow.sheet?.mergedCells ?? [])
    .map(sheetRange)
    .filter((area) => area !== undefined);
  // Selection statistics stay honest about what the loaded window can see:
  // filtered rows are excluded, errors count as present but never as numbers,
  // and a selection reaching past the loaded window says so instead of guessing.
  const selectionStats = (() => {
    if (!range || selectedCellCount < 2) return null;
    let count = 0;
    let numericCount = 0;
    let errorCount = 0;
    let sum = 0;
    for (const [reference, cell] of cells) {
      const position = sheetCellPosition(reference);
      if (!position || !inRange(reference) || hiddenSheetRows.has(position.row)) continue;
      if (cell.value === '') continue;
      count += 1;
      if (cell.kind === 'error') errorCount += 1;
      if (cell.kind === 'number') {
        const numeric = Number(cell.value);
        if (Number.isFinite(numeric)) {
          numericCount += 1;
          sum += numeric;
        }
      }
    }
    const loaded = sheetWindow.sheet?.window;
    const outside = Boolean(
      loaded &&
      (range.bottom > loaded.rowStart + loaded.rowCount - 1 ||
        range.right > loaded.columnStart + loaded.columnCount - 1 ||
        range.top < loaded.rowStart ||
        range.left < loaded.columnStart)
    );
    return {
      count,
      numericCount,
      errorCount,
      sum: Math.round(sum * 1e10) / 1e10,
      average: numericCount > 0 ? Math.round((sum / numericCount) * 1e10) / 1e10 : 0,
      visibleOnly: hiddenSheetRows.size > 0,
      outside
    };
  })();
  const charts = sheetWindow.sheet?.charts ?? [];
  const cellFormat = (cell: string): XlsxCellFormat => ({
    ...cells.get(cell)?.format,
    ...Object.assign(
      {},
      ...rangeStyles.filter((rule) => inRange(cell, rule.range)).map((rule) => rule.style)
    ),
    ...((
      session.staged[`cell-format:${sheet.sheetId}:${cell}`]?.[0] as
        { style?: XlsxCellFormat } | undefined
    )?.style ?? {})
  });
  const format = cellFormat(activeCell);
  const setFormat = (change: XlsxCellFormat) => {
    if (styleLocked) return;
    if (range && (range.left !== range.right || range.top !== range.bottom)) {
      const key = `range-format:${sheet.sheetId}:${range.address}`;
      session.stage(key, [
        {
          type: 'setRangeStyle',
          sheetId: sheet.sheetId,
          range: range.address,
          style: {
            ...rangeStyles.find((rule) => rule.range?.address === range.address)?.style,
            ...change
          }
        }
      ]);
      return;
    }
    const key = `cell-format:${sheet.sheetId}:${activeCell}`;
    session.stage(key, [
      {
        type: 'setCellStyle',
        sheetId: sheet.sheetId,
        cell: activeCell,
        style: {
          ...(session.staged[key]?.[0] as { style?: XlsxCellFormat } | undefined)?.style,
          ...change
        }
      }
    ]);
  };
  const numberFormat =
    format.numberFormat ?? SHEET_NUMBER_FORMAT_CODES[format.numberFormatId ?? 0] ?? '';
  const valueOf = (cell: string) =>
    session.values[`cell:${sheet.sheetId}:${cell}`] ??
    (cells.get(cell)?.formula
      ? `=${cells.get(cell)!.formula}`
      : cells.get(cell)?.rawValue || cells.get(cell)?.value || '');
  const change = (cell: string, value: string) => {
    const original = cells.get(cell);
    const before = original?.formula
      ? `=${original.formula}`
      : original?.rawValue || original?.value || '';
    const command: OfficeCommand = value.startsWith('=')
      ? { type: 'setCellFormula', sheetId: sheet.sheetId, cell, formula: value.slice(1) }
      : {
          type: 'setTableCell',
          sheetId: sheet.sheetId,
          cell,
          ...(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && value.length < 16
            ? { number: Number(value) }
            : { value })
        };
    session.stage(`cell:${sheet.sheetId}:${cell}`, before === value ? [] : [command], value);
  };
  return (
    <div className="office-grid-editor office-content-surface" ref={gridRoot}>
      {!styleLocked && !cellLocked ? (
        <div
          className="office-edit-toolbar office-context-actions office-hover-actions"
          aria-label="工作簿编辑工具"
        >
          <div className="office-edit-toolbar-group">
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="单元格加粗"
              aria-pressed={Boolean(format.bold)}
              disabled={cellLocked || styleLocked}
              onClick={() => setFormat({ bold: !format.bold })}
              type="text"
            >
              <Bold size={14} />
            </TextButton>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="单元格斜体"
              aria-pressed={Boolean(format.italic)}
              disabled={cellLocked || styleLocked}
              onClick={() => setFormat({ italic: !format.italic })}
              type="text"
            >
              <Italic size={14} />
            </TextButton>
            <TextInput
              type="number"
              aria-label="单元格字号"
              min={1}
              max={409}
              value={format.fontSizePt || 11}
              disabled={cellLocked || styleLocked}
              onChange={(event) => {
                const size = Number(event.target.value);
                if (size >= 1 && size <= 409) setFormat({ fontSizePt: size });
              }}
            />
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="单元格下划线"
              aria-pressed={Boolean(format.underline)}
              disabled={cellLocked || styleLocked}
              onClick={() => setFormat({ underline: !format.underline })}
              type="text"
            >
              <Underline size={14} />
            </TextButton>
          </div>
          <div className="office-edit-toolbar-group">
            <AntSelect
              aria-label="单元格字体"
              value={String(format.fontName || '')}
              disabled={cellLocked || styleLocked}
              onChange={(selectedValue) => setFormat({ fontName: selectedValue })}
              options={[
                { value: '', label: <>字体</> },
                ...[
                  format.fontName && ![...EA_FONTS, ...LATIN_FONTS].includes(format.fontName)
                    ? { value: String(format.fontName), label: <>{format.fontName}</> }
                    : null
                ].filter((option) => option !== null),
                ...[...EA_FONTS, ...LATIN_FONTS].map((font) => ({
                  value: String(font),
                  label: <>{font}</>
                }))
              ]}
            />
            <OfficeColorPicker
              label="单元格文字颜色"
              value={format.textColor || '#263445'}
              disabled={cellLocked || styleLocked}
              onChange={(color) => setFormat({ textColor: color || '#263445' })}
            >
              <ColorTrigger
                label="单元格文字颜色"
                value={format.textColor}
                fallback="#263445"
                disabled={cellLocked || styleLocked}
              />
            </OfficeColorPicker>
            <OfficeColorPicker
              label="单元格填充颜色"
              value={format.fillColor}
              allowTransparent
              disabled={cellLocked || styleLocked}
              onChange={(color) => setFormat({ fillColor: color || 'transparent' })}
            >
              <ColorTrigger
                label="单元格填充颜色"
                value={format.fillColor}
                fallback="#ffffff"
                disabled={cellLocked || styleLocked}
              />
            </OfficeColorPicker>
            <AntSelect
              aria-label="单元格边框"
              value={String(format.border || '')}
              disabled={cellLocked || styleLocked}
              onChange={(selectedValue) => setFormat({ border: selectedValue })}
              options={[
                { value: '', label: <>无边框</> },
                { value: 'thin', label: <>细边框</> }
              ]}
            />
          </div>
          <div className="office-edit-toolbar-group">
            <AntSelect
              aria-label="单元格对齐"
              value={String(format.align || 'left')}
              disabled={cellLocked || styleLocked}
              onChange={(selectedValue) => setFormat({ align: selectedValue })}
              options={[
                { value: 'left', label: <>左对齐</> },
                { value: 'center', label: <>居中</> },
                { value: 'right', label: <>右对齐</> }
              ]}
            />
            <AntSelect
              aria-label="单元格数字格式"
              value={String(numberFormat)}
              disabled={cellLocked || styleLocked}
              onChange={(selectedValue) => setFormat({ numberFormat: selectedValue })}
              options={[
                { value: '', label: <>常规</> },
                { value: '0', label: <>整数</> },
                { value: '0.00', label: <>两位小数</> },
                { value: '0%', label: <>百分比</> },
                { value: '0.00%', label: <>百分比 · 两位小数</> },
                { value: 'yyyy-mm-dd', label: <>日期</> },
                ...[
                  !['', '0', '0.00', '0%', '0.00%', 'yyyy-mm-dd'].includes(numberFormat)
                    ? { value: String(numberFormat), label: <>{numberFormat}</> }
                    : null
                ].filter((option) => option !== null)
              ]}
            />
          </div>
        </div>
      ) : null}
      <OfficeSheetTools
        session={session}
        sheet={sheetWindow.sheet ?? sheet}
        activeCell={activeCell}
        range={selectedRange}
        onRange={setSelectedRange}
        onFormula={(cell, formula) => change(cell, formula)}
      />
      {onReferenceSelections && range && hasCellSelection && !session.dirty && !locked ? (
        <div
          className="office-sheet-reference-toolbar office-context-actions office-selection-reference office-hover-actions"
          role="toolbar"
          aria-label="单元格引用"
        >
          <span>
            {range
              ? `当前选区 ${range.address} · ${selectedCellCount} 格${
                  hiddenSheetRows.size > 0
                    ? ` · 筛选后实际可见 ${visibleRowCount(range.top, range.bottom)} 行`
                    : ''
                }`
              : '请输入有效的单元格选区'}
          </span>
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={!range || session.dirty || locked}
            onClick={referenceSelectedCells}
            type="text"
          >
            <Link2 size={13} aria-hidden />
            引用选中单元格
          </TextButton>
          {selectedCellCount > 1 ? <small role="status">将作为一个区域引用</small> : null}
        </div>
      ) : null}
      <div className="office-formula-bar office-context-actions office-hover-actions">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const selectedAddress = sheetReferenceRange(address);
            if (selectedAddress && address.includes(':')) {
              setHasCellSelection(true);
              setSelectedRange(selectedAddress.address);
              setAddressError('');
              return;
            }
            const position = sheetCellPosition(address);
            if (!position) {
              setAddressError('请输入 A1–XFD1048576 范围内的单元格地址');
              return;
            }
            navigate(
              Math.floor((position.row - 1) / 50) * 50,
              Math.floor((position.column - 1) / 20) * 20,
              address.trim().toUpperCase()
            );
          }}
        >
          <TextInput
            aria-label="跳转到单元格"
            title="输入单元格地址或区域，按回车跳转或选择"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
        </form>
        <span aria-hidden>fx</span>
        <TextInput
          aria-label="单元格值或公式"
          value={valueOf(activeCell)}
          disabled={cellLocked}
          onChange={(event) => change(activeCell, event.target.value)}
        />
        {cells.get(activeCell)?.formula && cells.get(activeCell)?.calculation === 'deferred' ? (
          <small>公式已保留，结果需在 Excel 中重算</small>
        ) : null}
        <OfficeAnnotationChrome
          target={selectionForTarget?.({
            sheetId: sheet.sheetId,
            cell: activeCell,
            label: `${sheet.name} · ${activeCell}`
          })}
          annotations={annotations}
          submittedAnnotationIds={submittedAnnotationIds}
          proposalReviewScopes={proposalReviewScopes}
          locked={locked}
          onAdd={onAddAnnotation}
          onUpdate={onUpdateAnnotation}
          onRebind={onRebindAnnotation}
          onDelete={onDeleteAnnotation}
          onReference={onReferenceSelection}
        />
      </div>
      {addressError ? (
        <p className="office-grid-status" role="alert">
          {addressError}
        </p>
      ) : null}
      {sheetFilter ? (
        <p className="office-grid-status" role="status">
          {`筛选生效：${sheetColumnName(sheetFilter.column)} 列保留 ${sheetFilter.values.join('、')} · 隐藏 ${hiddenSheetRows.size} 行 · 数据未改写`}
          {xlsxCommands?.includes('filterRange') ? (
            <>
              {' '}
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                disabled={locked}
                onClick={() =>
                  void session.run('transact', {
                    commands: [
                      {
                        type: 'filterRange',
                        sheetId: sheet.sheetId,
                        range: sheetFilter.range,
                        values: null
                      }
                    ]
                  })
                }
                type="text"
              >
                清除筛选
              </TextButton>
            </>
          ) : null}
        </p>
      ) : null}
      {selectionStats ? (
        <p className="office-grid-status" role="status">
          {`选区统计 ${range?.address} · 计数 ${selectionStats.count} · 数值计数 ${selectionStats.numericCount}`}
          {selectionStats.numericCount > 0
            ? ` · 求和 ${selectionStats.sum} · 平均 ${selectionStats.average}`
            : ''}
          {selectionStats.errorCount > 0
            ? ` · 错误 ${selectionStats.errorCount} 格已排除数值统计`
            : ''}
          {selectionStats.visibleOnly ? ' · 仅统计可见行' : ''}
          {selectionStats.outside ? ' · 超出加载窗口的格子未计入' : ''}
        </p>
      ) : null}
      {sheetWindow.loading ? (
        <p className="office-grid-status" role="status">
          正在加载此区域…
        </p>
      ) : null}
      {sheetWindow.error ? (
        <div className="office-grid-status" role="alert">
          {sheetWindow.error}
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            onClick={sheetWindow.retry}
            type="text"
          >
            重试加载此区域
          </TextButton>
        </div>
      ) : null}
      <div
        className="office-grid-scroll"
        onPaste={(event) => {
          if (cellLocked) return;
          const text = event.clipboardData.getData('text/plain');
          if (!text.includes('\t') && !text.includes('\n')) return;
          event.preventDefault();
          try {
            const paste = sheetPaste(sheet.sheetId, activeCell, text);
            session.stage(`paste:${sheet.sheetId}:${paste.range}`, [paste.command], paste.values);
            setSelectedRange(paste.range);
            setAddressError('');
          } catch (error) {
            setAddressError(error instanceof Error ? error.message : '无法粘贴此区域');
          }
        }}
      >
        <table className="office-grid-table">
          <colgroup>
            <col style={{ width: 44 }} />
            {Array.from({ length: columns }, (_, column) => (
              <col
                key={column}
                style={{
                  width: Math.max(
                    40,
                    (sheetWindow.sheet?.columnWidths?.[columnName(columnStart + column)] ?? 8.54) *
                      7 +
                      5
                  )
                }}
              />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th />
              <>
                {Array.from({ length: columns }, (_, column) => (
                  <th key={column} scope="col">
                    {columnName(columnStart + column)}
                  </th>
                ))}
              </>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, index) => {
              const row = start + index + 1;
              // A value filter hides rows by not rendering them; the cells and
              // drafts of a hidden row are untouched.
              if (hiddenSheetRows.has(row)) return null;
              return (
                <tr
                  key={row}
                  style={{
                    height: sheetWindow.sheet?.rowHeights?.[row]
                      ? `${sheetWindow.sheet.rowHeights[row]}pt`
                      : undefined,
                    position: row <= (sheetWindow.sheet?.frozenRows ?? 0) ? 'sticky' : undefined,
                    top:
                      row <= (sheetWindow.sheet?.frozenRows ?? 0)
                        ? 27 +
                          Array.from(
                            { length: row - 1 },
                            (_, index) =>
                              ((sheetWindow.sheet?.rowHeights?.[index + 1] ?? 16.8) * 4) / 3
                          ).reduce((sum, height) => sum + height, 0)
                        : undefined,
                    zIndex: row <= (sheetWindow.sheet?.frozenRows ?? 0) ? 2 : undefined
                  }}
                >
                  <th scope="row">{row}</th>
                  {Array.from({ length: columns }, (_, column) => {
                    const cell = `${columnName(columnStart + column)}${row}`,
                      value = cells.get(cell);
                    const style = cellFormat(cell);
                    const cellKey = `cell:${sheet.sheetId}:${cell}`;
                    const merge = merged.find((area) => inRange(cell, area));
                    const fullMerge =
                      merge &&
                      merge.left > columnStart &&
                      merge.right <= columnStart + columns &&
                      merge.top > start &&
                      merge.bottom <= start + rows;
                    if (fullMerge && (row !== merge.top || columnStart + column + 1 !== merge.left))
                      return null;
                    const CellInput = style.wrapText ? 'textarea' : 'input';
                    return (
                      <td
                        key={cell}
                        colSpan={fullMerge ? merge.right - merge.left + 1 : undefined}
                        rowSpan={fullMerge ? visibleRowCount(merge.top, merge.bottom) : undefined}
                        data-in-range={inRange(cell) || undefined}
                        className={`${activeCell === cell ? 'is-active' : ''}${
                          proposalKeys.includes(cellKey) ||
                          proposalRanges.some((area) => inRange(cell, area))
                            ? ' has-ai-proposal'
                            : ''
                        }`}
                      >
                        {inlineProposal && proposalKeys.includes(cellKey) ? (
                          <OfficeInlineProposalReview
                            key={`${inlineProposal.proposalId}:${cellKey}`}
                            changeKey={cellKey}
                            label={`${sheet.name} ${cell} 单元格`}
                            compact
                            proposal={inlineProposal}
                          />
                        ) : null}
                        <CellInput
                          data-cell={cell}
                          aria-label={`${sheet.name} ${cell}`}
                          disabled={cellLocked || value?.truncated || Boolean(merge && !fullMerge)}
                          value={
                            activeCell === cell ||
                            session.values[`cell:${sheet.sheetId}:${cell}`] !== undefined
                              ? valueOf(cell)
                              : value?.calculation === 'deferred'
                                ? '待重算'
                                : formatSheetValue(value?.value ?? '', style)
                          }
                          title={
                            value?.formula
                              ? `=${value.formula}${value.calculation === 'deferred' ? ' · 结果待重算' : ''}`
                              : undefined
                          }
                          style={{
                            fontWeight: style.bold ? 700 : 400,
                            fontStyle: style.italic ? 'italic' : 'normal',
                            textDecoration: style.underline ? 'underline' : undefined,
                            fontFamily: style.fontName,
                            fontSize: style.fontSizePt ? `${style.fontSizePt}pt` : undefined,
                            color: style.textColor,
                            backgroundColor: style.fillColor,
                            textAlign: style.align as CSSProperties['textAlign']
                          }}
                          onFocus={() => {
                            setHasCellSelection(true);
                            setSelectedRange(cell);
                            setActiveCell(cell);
                            setAddress(cell);
                            onSelection({
                              sheetId: sheet.sheetId,
                              cell,
                              label: `${sheet.name} · ${cell}`
                            });
                          }}
                          onMouseDown={(event) => {
                            if (event.shiftKey) {
                              event.preventDefault();
                              setSelectedRange(`${activeCell}:${cell}`);
                            }
                          }}
                          onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing) return;
                            if (
                              ![
                                'Enter',
                                'Tab',
                                'ArrowUp',
                                'ArrowDown',
                                'ArrowLeft',
                                'ArrowRight'
                              ].includes(event.key)
                            )
                              return;
                            if (event.altKey || event.metaKey || event.ctrlKey) return;
                            event.preventDefault();
                            const position = sheetCellPosition(cell)!;
                            const rowDirection =
                              event.key === 'Enter'
                                ? event.shiftKey
                                  ? -1
                                  : 1
                                : event.key === 'ArrowDown'
                                  ? 1
                                  : event.key === 'ArrowUp'
                                    ? -1
                                    : 0;
                            let nextRow = Math.max(
                              1,
                              Math.min(1048576, position.row + rowDirection)
                            );
                            // Navigation steps over rows hidden by a filter
                            // instead of moving focus into an unrendered cell.
                            for (
                              let step = 0;
                              rowDirection !== 0 && step < 50 && hiddenSheetRows.has(nextRow);
                              step += 1
                            ) {
                              const moved = nextRow + rowDirection;
                              if (moved < 1 || moved > 1048576) break;
                              nextRow = moved;
                            }
                            const nextColumn = Math.max(
                              1,
                              Math.min(
                                16384,
                                position.column +
                                  (event.key === 'Tab'
                                    ? event.shiftKey
                                      ? -1
                                      : 1
                                    : event.key === 'ArrowRight'
                                      ? 1
                                      : event.key === 'ArrowLeft'
                                        ? -1
                                        : 0)
                              )
                            );
                            const next = `${sheetColumnName(nextColumn)}${nextRow}`;
                            if (event.shiftKey && event.key.startsWith('Arrow')) {
                              setSelectedRange(`${activeCell}:${next}`);
                              return;
                            }
                            const input = gridRoot.current?.querySelector<HTMLInputElement>(
                              `[data-cell="${next}"]`
                            );
                            if (input) input.focus();
                            else
                              navigate(
                                Math.floor((nextRow - 1) / 50) * 50,
                                Math.floor((nextColumn - 1) / 20) * 20,
                                next
                              );
                          }}
                          onChange={(event) => change(cell, event.target.value)}
                        />
                        {annotations?.some(
                          (item) =>
                            item.status === 'open' &&
                            item.selection.sheetId === sheet.sheetId &&
                            item.selection.cell === cell
                        ) ? (
                          <span className="office-grid-cell-note" aria-hidden />
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {charts.length ? (
        <section className="office-sheet-charts" aria-label="工作表图表">
          {charts.map((chart, index) => (
            <OfficeSheetChartFigure key={`${chart.anchor}-${index}`} chart={chart} index={index} />
          ))}
          <p className="office-grid-status">图表按缓存值渲染，随源数据写入刷新</p>
        </section>
      ) : null}
      <div className="office-sheet-tabs tm-option-switch" role="tablist" aria-label="工作表">
        {sheets.map((item) => (
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            key={item.sheetId}
            role="tab"
            aria-selected={item.sheetId === sheet.sheetId}
            onClick={() => {
              setActiveSheet(item.sheetId);
              setStart(0);
              setColumnStart(0);
              setActiveCell('A1');
              setSelectedRange('A1');
              setAddress('A1');
              onSelection({ sheetId: item.sheetId, label: item.name });
            }}
            type="text"
          >
            {item.name}
          </TextButton>
        ))}
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          aria-label="添加工作表"
          title="新增空白工作表"
          disabled={locked || session.dirty}
          onClick={() => {
            let number = sheets.length + 1;
            while (
              sheets.some((item) => item.name.toLowerCase() === `Sheet${number}`.toLowerCase())
            )
              number++;
            void session
              .run('transact', {
                commands: [{ type: 'addSheet', name: `Sheet${number}` }]
              })
              .then((saved) => {
                if (saved) setPendingSheetName(`Sheet${number}`);
              });
          }}
          type="text"
        >
          <Plus size={14} />
        </TextButton>
      </div>
      <div className="office-grid-pages office-context-actions office-hover-actions">
        {start > 0 ? (
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={!start}
            onClick={() => navigate(Math.max(0, start - 50), columnStart)}
            type="text"
          >
            上一段
          </TextButton>
        ) : null}
        <span>
          {start + 1}–{start + rows} 行
        </span>
        {start + 50 < 1048576 ? (
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={start + 50 >= 1048576}
            onClick={() => navigate(start + 50, columnStart)}
            type="text"
          >
            下一段
          </TextButton>
        ) : null}
        {columnStart > 0 ? (
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={!columnStart}
            onClick={() => navigate(start, Math.max(0, columnStart - 20))}
            type="text"
          >
            前一组列
          </TextButton>
        ) : null}
        <span>
          {columnName(columnStart)}–{columnName(columnStart + columns - 1)} 列
        </span>
        {columnStart + 20 < 16384 ? (
          <TextButton
            autoInsertSpace={false}
            htmlType="button"
            disabled={columnStart + 20 >= 16384}
            onClick={() => navigate(start, columnStart + 20)}
            type="text"
          >
            后一组列
          </TextButton>
        ) : null}
      </div>
    </div>
  );
}
