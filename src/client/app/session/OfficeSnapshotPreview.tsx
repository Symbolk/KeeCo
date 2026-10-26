import { useSessionApi } from './SessionAccess';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Button as TextButton } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import { wordFontFamily, wordTextStyle } from '@keeco/components/advanced/OfficeWordText';
import { OfficeWordTable } from '@keeco/components/advanced/OfficeWordTable';
import { OfficeWordContent, type WordImage } from '@keeco/components/advanced/OfficeWordContent';
import { OfficeWordImage } from '../../shared/agent/OfficeWordImage';
import type { DocxBlock, OfficeDocument, XlsxSheet } from '../../shared/api/office';
import { useOfficePreview } from '../../shared/agent/OfficePreview';
import { officeWordPages } from '../../shared/agent/OfficeWordTools';
import { sheetCellPosition } from '../../shared/agent/officeSheetWindow';
import { sheetColumnName } from '../../shared/agent/officeSheetEditing';
import type { SessionResourceDescription } from './sessionApi';
import './OfficeSnapshotPreview.css';

type Target = Parameters<typeof import('./sessionApi').readSessionOfficeSnapshot>[4];
export type ReadSnapshot = (
  operation: 'inspect' | 'render',
  target?: Target,
  signal?: AbortSignal
) => Promise<OfficeDocument>;

function WordParagraph({
  block,
  renderImage
}: {
  block: DocxBlock;
  renderImage?: (image: WordImage) => ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const format = block.format ?? {};
  return (
    <p
      style={{
        ...wordTextStyle(format),
        textAlign: format.align,
        lineHeight: format.lineSpacingPercent ? format.lineSpacingPercent / 100 : undefined,
        textIndent: format.firstLineChars ? `${format.firstLineChars}em` : undefined,
        marginTop: format.spaceBeforePt ? `${format.spaceBeforePt}pt` : undefined,
        marginBottom: format.spaceAfterPt ? `${format.spaceAfterPt}pt` : undefined
      }}
    >
      {block.list?.label ? (
        <span className="office-snapshot-list-label">{block.list.label}</span>
      ) : null}
      <OfficeWordContent block={block} renderImage={renderImage} />
      {block.truncated ? (
        <small>{interfaceCopy('（此段显示不完整，请下载查看原件）')}</small>
      ) : null}
    </p>
  );
}

function WordSnapshot({ view, read }: { view: OfficeDocument; read: ReadSnapshot }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const inspect = view.result?.inspect ?? {};
  const blocks = inspect.blocks ?? [];
  const tables = new Set<string>();
  const layout = inspect.pageLayout;
  const readImage = useCallback(
    (target: { blockId: string; imageId: string }) => read('render', { target }),
    [read]
  );
  const paragraph = (block: DocxBlock) => (
    <WordParagraph
      key={block.blockId}
      block={block}
      renderImage={(image) => (
        <OfficeWordImage document={view} blockId={block.blockId} image={image} read={readImage} />
      )}
    />
  );
  return (
    <div className="office-snapshot-word">
      {officeWordPages(blocks).map((page, index) => (
        <article
          key={index}
          aria-label={interfaceCopy('快照第 {{v0}} 页', { v0: index + 1 })}
          style={{
            maxWidth: layout ? `${layout.widthPt}pt` : undefined,
            fontFamily: wordFontFamily({})
          }}
        >
          {page.map((block) => {
            if (block.type === 'paragraph') return paragraph(block);
            const id = block.type === 'table' ? block.blockId : block.table;
            if (!id || tables.has(id)) return null;
            const table = blocks.find((item) => item.type === 'table' && item.blockId === id);
            if (table?.parentTable) return null;
            tables.add(id);
            return (
              <OfficeWordTable
                key={id}
                table={table ?? { blockId: id, type: 'table' }}
                blocks={blocks}
                renderParagraph={paragraph}
              />
            );
          })}
        </article>
      ))}
      {inspect.partial ? (
        <p>{interfaceCopy('这里只显示部分内容，可下载这份快照查看完整原件。')}</p>
      ) : null}
    </div>
  );
}

function SlideSnapshot({ view, read }: { view: OfficeDocument; read: ReadSnapshot }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const slides = view.result?.inspect?.slides ?? [];
  const [index, setIndex] = useState(0);
  const slide = slides[index];
  const [rendered, setRendered] = useState<{ id: string; svg?: string; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!slide) return;
    const controller = new AbortController();
    void read('render', { slideId: slide.slideId }, controller.signal)
      .then((result) => {
        if (!result.result?.svg) throw new Error('missing_svg');
        if (!controller.signal.aborted) setRendered({ id: slide.slideId, svg: result.result.svg });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setRendered({ id: slide.slideId, error: '此页暂无法预览，请重试或下载原件。' });
      });
    return () => controller.abort();
  }, [slide?.slideId, read, retry]);
  const current = rendered?.id === slide?.slideId ? rendered : undefined;
  return (
    <div className="office-snapshot-slides">
      <nav aria-label={interfaceCopy('快照幻灯片')}>
        <TextButton type="text" disabled={index === 0} onClick={() => setIndex(index - 1)}>
          {interfaceCopy('上一页')}
        </TextButton>
        <span>
          {index + 1} / {slides.length}
        </span>
        <TextButton
          type="text"
          disabled={index >= slides.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          {interfaceCopy('下一页')}
        </TextButton>
      </nav>
      {current?.error ? (
        <div role="alert">
          <p>{current.error}</p>
          <TextButton
            type="text"
            onClick={() => {
              setRendered(undefined);
              setRetry((value) => value + 1);
            }}
          >
            {interfaceCopy('重试此页')}
          </TextButton>
        </div>
      ) : current?.svg ? (
        <img
          alt={`快照第 ${index + 1} 页`}
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(current.svg)}`}
        />
      ) : (
        <p role="status">{interfaceCopy('正在读取这一页…')}</p>
      )}
    </div>
  );
}

function SheetSnapshot({ view, read }: { view: OfficeDocument; read: ReadSnapshot }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const sheets = view.result?.inspect?.sheets ?? [];
  const [position, setPosition] = useState({
    sheetId: sheets[0]?.sheetId ?? '',
    rowStart: 1,
    columnStart: 1
  });
  const [address, setAddress] = useState('A1');
  const [addressError, setAddressError] = useState('');
  const sheet = sheets.find((item) => item.sheetId === position.sheetId) ?? sheets[0];
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([position, retry]);
  const [loaded, setLoaded] = useState<{ key: string; sheet?: XlsxSheet; error?: string }>();
  const rows = Math.min(50, 1048577 - position.rowStart),
    columns = Math.min(20, 16385 - position.columnStart);
  useEffect(() => {
    if (!sheet) return;
    const controller = new AbortController();
    void read(
      'inspect',
      {
        target: {
          sheetId: sheet.sheetId,
          rowStart: position.rowStart,
          columnStart: position.columnStart,
          rowCount: rows,
          columnCount: columns
        }
      },
      controller.signal
    )
      .then((result) => {
        const received = result.result?.inspect?.sheets?.find(
          (item) => item.sheetId === sheet.sheetId
        );
        if (!received) throw new Error('missing_sheet');
        if (!controller.signal.aborted) setLoaded({ key, sheet: received });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLoaded({ key, error: '此区域暂无法读取，请重试或下载原件。' });
      });
    return () => controller.abort();
  }, [key, read, sheet?.sheetId]);
  const current = loaded?.key === key ? loaded : undefined;
  const cells = new Map(current?.sheet?.cells.map((cell) => [cell.cell, cell]));
  return (
    <div className="office-snapshot-sheet">
      <nav className="tm-option-switch" aria-label={interfaceCopy('快照工作表')}>
        {sheets.map((item) => (
          <TextButton
            type="text"
            key={item.sheetId}
            aria-pressed={item.sheetId === sheet?.sheetId}
            onClick={() => {
              setPosition({ sheetId: item.sheetId, rowStart: 1, columnStart: 1 });
              setAddress('A1');
            }}
          >
            {item.name}
          </TextButton>
        ))}
      </nav>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const cell = sheetCellPosition(address);
          if (!cell) {
            setAddressError('请输入有效单元格地址。');
            return;
          }
          setAddressError('');
          setPosition({
            ...position,
            rowStart: Math.floor((cell.row - 1) / 50) * 50 + 1,
            columnStart: Math.floor((cell.column - 1) / 20) * 20 + 1
          });
        }}
      >
        <TextInput
          aria-label={interfaceCopy('快照单元格地址')}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
        <TextButton type="text" htmlType="submit">
          {interfaceCopy('定位')}
        </TextButton>
        <span>
          {position.rowStart}–{position.rowStart + rows - 1}
          {interfaceCopy(' 行')}
        </span>
      </form>
      {addressError ? <p role="alert">{addressError}</p> : null}
      {current?.error ? (
        <div role="alert">
          <p>{current.error}</p>
          <TextButton type="text" onClick={() => setRetry((value) => value + 1)}>
            {interfaceCopy('重试此区域')}
          </TextButton>
        </div>
      ) : !current?.sheet ? (
        <p role="status">{interfaceCopy('正在读取此区域…')}</p>
      ) : (
        <div className="office-snapshot-grid">
          <table>
            <thead>
              <tr>
                <th />
                {Array.from({ length: columns }, (_, column) => (
                  <th key={column}>{sheetColumnName(position.columnStart + column - 1)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rows }, (_, row) => (
                <tr key={row}>
                  <th>{position.rowStart + row}</th>
                  {Array.from({ length: columns }, (_, column) => {
                    const cell =
                      sheetColumnName(position.columnStart + column - 1) +
                      (position.rowStart + row);
                    const value = cells.get(cell);
                    const format = value?.format;
                    return (
                      <td
                        key={column}
                        title={value?.formula ? `=${value.formula}` : undefined}
                        style={{
                          fontWeight: format?.bold ? 700 : undefined,
                          fontStyle: format?.italic ? 'italic' : undefined,
                          color: format?.textColor,
                          backgroundColor: format?.fillColor,
                          textAlign: format?.align as CSSProperties['textAlign']
                        }}
                      >
                        {value?.calculation === 'deferred'
                          ? interfaceCopy('待重算')
                          : (value?.displayValue ?? value?.value ?? '')}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Shared read-only renderers; callers supply an authorized, version-checked reader. */
export function OfficeSnapshotContent({
  view,
  read
}: {
  view: OfficeDocument;
  read: ReadSnapshot;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (view.format === 'docx') return <WordSnapshot view={view} read={read} />;
  if (view.format === 'pptx') return <SlideSnapshot view={view} read={read} />;
  if (view.format === 'xlsx') return <SheetSnapshot view={view} read={read} />;
  return <p>{interfaceCopy('这份快照请下载查看。')}</p>;
}

/** A pinned read model; no editable session, import, save, or mutation callback. */
export function OfficeSnapshotPreview({
  sessionId,
  resourceId,
  versionRef,
  description,
  pdf
}: {
  sessionId: string;
  resourceId: string;
  versionRef: string;
  description: SessionResourceDescription;
  pdf?: ReactNode;
}) {
 const { readSessionOfficeSnapshot } = useSessionApi();

  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { openOfficePreview, officeWorkspaceAvailable } = useOfficePreview();
  const [state, setState] = useState<{ key: string; view?: OfficeDocument; error?: string }>();
  const [openError, setOpenError] = useState('');
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([
    sessionId,
    resourceId,
    versionRef,
    description.documentVersion,
    description.digest,
    retry
  ]);
  const read = useCallback<ReadSnapshot>(
    async (operation, target, signal) => {
      const view = await readSessionOfficeSnapshot(
        sessionId,
        resourceId,
        versionRef,
        operation,
        target,
        signal
      );
      if (
        view.documentId !== description.documentId ||
        view.version !== description.documentVersion ||
        `sha256:${view.digest}` !== description.digest
      )
        throw new Error('snapshot_revision_mismatch');
      return view;
    },
    [key]
  );
  useEffect(() => {
    if (pdf) return;
    const controller = new AbortController();
    void read('inspect', undefined, controller.signal)
      .then((view) => {
        if (!controller.signal.aborted) setState({ key, view });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ key, error: '暂时无法读取这份快照，请重试或下载原件。' });
      });
    return () => controller.abort();
  }, [key, read, Boolean(pdf)]);
  const current = state?.key === key ? state : undefined;
  const view = current?.view;
  return (
    <section
      className="office-snapshot"
      aria-label={interfaceCopy('文档快照 {{v0}}', { v0: versionRef })}
    >
      <header>
        <span>
          {interfaceCopy('文档快照 · v')}
          {description.documentVersion}
          {interfaceCopy(' · 只读')}
        </span>
        {officeWorkspaceAvailable && description.documentId ? (
          <TextButton
            type="text"
            onClick={async () => {
              setOpenError('');
              if (
                (await openOfficePreview({
                  documentId: description.documentId!,
                  name: description.name || '文档'
                })) === false
              )
                setOpenError('当前文档暂时无法打开。');
            }}
          >
            {interfaceCopy('打开当前文档')}
          </TextButton>
        ) : null}
      </header>
      {openError ? <p role="alert">{openError}</p> : null}
      {pdf ??
        (current?.error ? (
          <div role="alert">
            <p>{current.error}</p>
            <TextButton type="text" onClick={() => setRetry((value) => value + 1)}>
              {interfaceCopy('重试读取快照')}
            </TextButton>
          </div>
        ) : !view ? (
          <p role="status">{interfaceCopy('正在读取这份快照…')}</p>
        ) : (
          <OfficeSnapshotContent view={view} read={read} />
        ))}
    </section>
  );
}
