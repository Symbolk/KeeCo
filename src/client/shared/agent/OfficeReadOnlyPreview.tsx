import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Select } from '@keeco/components/basic';
import { interfaceCopy } from '../interfaceCopy';
import { invokeOffice, isSourceDocumentFormat, type OfficeDocument } from '../api/office';
import { createClientCorrelationToken } from '../api/idempotency';
import { FileTextPreview, FileVisualPreview } from '../../app/workspace/FileVisualPreview';
import { OfficeWordContent } from '@keeco/components/advanced/OfficeWordContent';
import { OfficeWordImage } from './OfficeWordImage';
import type { DocxBlock, XlsxSheet } from '../api/office';
import './OfficeReadOnlyPreview.css';

interface Props {
  name: string;
  documentId?: string;
  attachmentId?: string;
  onLoadFailure?: (message: string) => void;
}

/** Uses the existing document owner and render API, without mounting editing,
 * draft recovery, proposals or mutation callbacks. Opening an attachment may
 * create its preview document, but never changes the original file content. */
export function OfficeReadOnlyPreview(props: Props) {
  return <Reader key={props.documentId ?? props.attachmentId} {...props} />;
}

function Reader({ name, documentId, attachmentId, onLoadFailure }: Props) {
  const [requestKey] = useState(createClientCorrelationToken);
  const [attempt, setAttempt] = useState(0);
  const [document, setDocument] = useState<OfficeDocument>();
  const [target, setTarget] = useState('');
  const [offsets, setOffsets] = useState([0]);
  const [error, setError] = useState('');
  const baseline = useRef<{ version: number; digest: string } | undefined>(undefined);
  const offset = offsets.at(-1)!;
  useEffect(() => {
    let active = true;
    setDocument(undefined);
    setError('');
    void (async () => {
      const opened = documentId
        ? { documentId }
        : await invokeOffice('open', { attachmentId }, requestKey);
      const view = await invokeOffice('inspect', {
        documentId: opened.documentId,
        ...(offset ? { sourceOffset: offset } : {})
      });
      if (!active) return;
      if (isSourceDocumentFormat(view.format)) {
        const content = view.result?.inspect;
        if (typeof content?.text !== 'string' || (content.startCharacter ?? 0) !== offset)
          throw new Error(interfaceCopy('文档内容未完整载入，请刷新'));
        if (
          offset &&
          baseline.current &&
          (view.version !== baseline.current.version || view.digest !== baseline.current.digest)
        )
          throw new Error(interfaceCopy('文档已更新，请刷新后重新阅读'));
      }
      baseline.current = { version: view.version, digest: view.digest };
      if (active) setDocument(view);
    })().catch((cause: unknown) => {
      if (active)
        setError(cause instanceof Error ? cause.message : interfaceCopy('文档暂时无法读取'));
    });
    return () => {
      active = false;
    };
  }, [documentId, attachmentId, requestKey, attempt, offset]);
  const inspect = document?.result?.inspect;
  const source = isSourceDocumentFormat(document?.format);
  const targets =
    inspect?.slides?.map((slide, index) => ({ value: slide.slideId, label: `${index + 1}` })) ??
    inspect?.sheets?.map((sheet) => ({ value: sheet.name, label: sheet.name })) ??
    [];
  const activeTarget = targets.some((item) => item.value === target) ? target : targets[0]?.value;
  const loadBlob = useCallback(async () => {
    if (!document) throw new Error(interfaceCopy('文档尚未打开'));
    const rendered = await invokeOffice('render', {
      documentId: document.documentId,
      targetVersion: document.version,
      ...(activeTarget ? { slideId: activeTarget } : {})
    });
    if (rendered.documentId !== document.documentId || rendered.version !== document.version)
      throw new Error(interfaceCopy('文档已更新，请重新载入'));
    const result = rendered.result;
    if (result?.svg) return new Blob([result.svg], { type: 'image/svg+xml' });
    if (result?.pdfBytes)
      return new Blob([new Uint8Array(result.pdfBytes)], { type: 'application/pdf' });
    if (result?.pdfBase64)
      return new Blob([Uint8Array.from(atob(result.pdfBase64), (c) => c.charCodeAt(0))], {
        type: 'application/pdf'
      });
    if (result?.imageBytes)
      return new Blob([new Uint8Array(result.imageBytes)], { type: result.imageMediaType });
    throw new Error(interfaceCopy('此文件暂不支持预览'));
  }, [document, activeTarget]);
  const [previewError, setPreviewError] = useState('');
  useEffect(() => setPreviewError(''), [document, activeTarget]);
  const failed = useCallback(
    (message: string) => {
      setPreviewError(message);
      onLoadFailure?.(message);
    },
    [onLoadFailure]
  );
  return (
    <section
      className="office-readonly-preview"
      aria-label={interfaceCopy('文档预览：{{v0}}', { v0: name })}
    >
      <div className="office-readonly-actions">
        <span>{interfaceCopy('只读')}</span>
        {targets.length > 1 && (
          <Select
            aria-label={interfaceCopy('选择页面或工作表')}
            value={activeTarget}
            options={targets}
            onChange={setTarget}
          />
        )}
        <Button
          type="text"
          onClick={() => {
            setOffsets([0]);
            setAttempt((value) => value + 1);
          }}
        >
          {interfaceCopy('刷新')}
        </Button>
      </div>
      {error || previewError ? <p role="alert">{error || previewError}</p> : null}
      {!document && !error ? <p role="status">{interfaceCopy('正在读取文件…')}</p> : null}
      {document && source && typeof inspect?.text === 'string' ? (
        <>
          <FileTextPreview
            name={name}
            kind={document.format === 'markdown' ? 'markdown' : 'text'}
            text={inspect.text}
          />
          {(offset > 0 || inspect.partial) && (
            <div className="office-readonly-actions">
              <Button
                type="text"
                disabled={offsets.length === 1}
                onClick={() => setOffsets((value) => value.slice(0, -1))}
              >
                {interfaceCopy('上一页')}
              </Button>
              <Button
                type="text"
                disabled={
                  !inspect.partial || !inspect.nextCharacter || inspect.nextCharacter <= offset
                }
                onClick={() => setOffsets((value) => [...value, inspect.nextCharacter!])}
              >
                {interfaceCopy('下一页')}
              </Button>
            </div>
          )}
        </>
      ) : document?.format === 'docx' ? (
        <WordReader document={document} blocks={inspect?.blocks ?? []} />
      ) : document?.format === 'xlsx' ? (
        <SheetReader sheet={inspect?.sheets?.find((sheet) => sheet.name === activeTarget)} />
      ) : document && !source ? (
        <RenderedPreview loadBlob={loadBlob} onFailure={failed} />
      ) : null}
      {inspect?.partial && !source ? <p role="status">{interfaceCopy('部分内容未载入')}</p> : null}
    </section>
  );
}

function WordReader({ document, blocks }: { document: OfficeDocument; blocks: DocxBlock[] }) {
  const children = new Set(
    blocks.flatMap(
      (block) => block.cells?.flatMap((cell) => cell.children.map((item) => item.blockId)) ?? []
    )
  );
  const byId = new Map(blocks.map((block) => [block.blockId, block]));
  const renderBlock = (block: DocxBlock, ancestors = new Set<string>()): ReactNode => {
    if (ancestors.has(block.blockId)) return null;
    const next = new Set([...ancestors, block.blockId]);
    if (block.type === 'table' && block.cells) {
      const rows = [...new Set(block.cells.map((cell) => cell.row))].sort((a, b) => a - b);
      return (
        <table key={block.blockId}>
          <tbody>
            {rows.map((row) => (
              <tr key={row}>
                {block
                  .cells!.filter((cell) => cell.row === row && !cell.mergedInto)
                  .sort((a, b) => a.column - b.column)
                  .map((cell) => (
                    <td key={cell.column} rowSpan={cell.rowSpan} colSpan={cell.columnSpan}>
                      {cell.children.map((item) => {
                        const child = byId.get(item.blockId);
                        return child ? renderBlock(child, next) : null;
                      })}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    return (
      <p key={block.blockId}>
        <OfficeWordContent
          block={block}
          renderImage={(image) => (
            <OfficeWordImage document={document} blockId={block.blockId} image={image} />
          )}
        />
        {block.truncated ? <span role="status">{interfaceCopy('内容未完整载入')}</span> : null}
      </p>
    );
  };
  return (
    <article className="office-readonly-content">
      {blocks
        .filter((block) => !children.has(block.blockId) && block.type !== 'cell')
        .map((block) => renderBlock(block))}
    </article>
  );
}

function SheetReader({ sheet }: { sheet?: XlsxSheet }) {
  if (!sheet) return null;
  const cells = sheet.cells.flatMap((cell) => {
    const match = /^([A-Z]+)([1-9]\d*)$/i.exec(cell.cell);
    return match ? [{ ...cell, column: match[1]!.toUpperCase(), row: Number(match[2]) }] : [];
  });
  const columnNumber = (value: string) =>
    [...value].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0);
  const columns = [...new Set(cells.map((cell) => cell.column))].sort(
    (a, b) => columnNumber(a) - columnNumber(b)
  );
  const rows = [...new Set(cells.map((cell) => cell.row))].sort((a, b) => a - b);
  const values = new Map(cells.map((cell) => [`${cell.column}${cell.row}`, cell]));
  return (
    <div className="office-readonly-content">
      <table aria-label={sheet.name}>
        <thead>
          <tr>
            <th />
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row}>
              <th scope="row">{row}</th>
              {columns.map((column) => {
                const cell = values.get(`${column}${row}`);
                return (
                  <td key={column}>
                    {cell?.displayValue ?? cell?.value ?? ''}
                    {cell?.truncated ? (
                      <span role="status">{interfaceCopy('内容未完整载入')}</span>
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Rendered media chooses its renderer by the verified blob's media type. */
function RenderedPreview({
  loadBlob,
  onFailure
}: {
  loadBlob: () => Promise<Blob>;
  onFailure: (message: string) => void;
}) {
  const [blob, setBlob] = useState<Blob>();
  useEffect(() => {
    let active = true;
    setBlob(undefined);
    void loadBlob()
      .then((value) => {
        if (active) setBlob(value);
      })
      .catch((cause: unknown) => {
        if (active) onFailure(cause instanceof Error ? cause.message : interfaceCopy('预览失败'));
      });
    return () => {
      active = false;
    };
  }, [loadBlob, onFailure]);
  const read = useCallback(async () => blob!, [blob]);
  return blob ? (
    <FileVisualPreview
      name={blob.type === 'application/pdf' ? 'preview.pdf' : 'preview.svg'}
      mediaType={blob.type}
      sizeBytes={blob.size}
      loadBlob={read}
      onFailure={onFailure}
    />
  ) : null;
}
