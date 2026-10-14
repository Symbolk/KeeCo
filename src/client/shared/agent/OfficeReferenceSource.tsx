import { Modal, Spin } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import type { SessionDocumentReference } from '@keeco/contracts';
import { invokeOffice, type OfficeDocument } from '../api/office';
import { sheetColumnName } from './officeSheetEditing';
import './OfficeReferenceSource.css';

interface Props {
  reference: SessionDocumentReference;
  onClose(): void;
}
type ReadState = { key: string; view?: OfficeDocument; error?: string };

export function OfficeReferenceSource({ reference, onClose }: Props) {
  return (
    <ReferenceSourceView key={JSON.stringify(reference)} reference={reference} onClose={onClose} />
  );
}

function ReferenceSourceView({ reference, onClose }: Props) {
  const [offsets, setOffsets] = useState([0]);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<ReadState>();
  const offset = offsets.at(-1)!;
  const key = JSON.stringify([reference, offset, retry]);
  const visible = state?.key === key ? state : undefined;
  useEffect(() => {
    let active = true;
    void invokeOffice('readreference', {
      documentId: reference.selection.documentId,
      reference,
      offset
    })
      .then((view) => {
        if (
          view.documentId !== reference.selection.documentId ||
          view.version !== reference.selection.version ||
          view.digest !== reference.selection.digest ||
          view.format !== reference.selection.format ||
          (reference.snapshotId &&
            (view.snapshotId !== reference.snapshotId ||
              view.savedDigest !== reference.savedDigest ||
              view.draftSequence !== reference.draftSequence)) ||
          !view.result?.inspect ||
          !view.result.referenceCoverage ||
          view.result.referenceCoverage.offset !== offset
        )
          throw new Error('引用内容无法核对，不能用当前稿替代。');
        if (active) setState({ key, view });
      })
      .catch(() => {
        if (active)
          setState({
            key,
            error: '引用来源暂时无法读取，可能已过期或已无权限。当前编辑内容保持不变。'
          });
      });
    return () => {
      active = false;
    };
  }, [key, reference, offset]);
  const view = visible?.view;
  const coverage = view?.result?.referenceCoverage;
  return (
    <Modal
      title={`${reference.selection.name} · 引用来源`}
      open
      onCancel={onClose}
      overlaySize="wide"
      footer={null}
    >
      <section className="office-reference-source" aria-label="引用来源内容" aria-busy={!visible}>
        <p>
          {reference.selection.label} ·{' '}
          {reference.snapshotId ? '草稿快照，尚未保存' : `保存版本 ${reference.selection.version}`}{' '}
          · 只读
        </p>
        {view?.result?.currentVersion && view.result.currentVersion !== view.version ? (
          <p role="status">
            当前保存稿已到版本 {view.result.currentVersion}，这里仍显示引用时的内容。
          </p>
        ) : null}
        {!visible ? (
          <div role="status">
            <Spin />
            正在读取引用来源…
          </div>
        ) : null}
        {visible?.error ? (
          <div role="alert">
            <p>{visible.error}</p>
            <ControlButton htmlType="button" onClick={() => setRetry((value) => value + 1)}>
              重试读取来源
            </ControlButton>
          </div>
        ) : null}
        {view ? <ReferenceContent view={view} /> : null}
        {coverage && !coverage.complete ? (
          <p role="status">当前只返回此范围的一部分，不能视为完整内容。</p>
        ) : null}
        <nav aria-label="引用内容窗口">
          {offsets.length > 1 ? (
            <ControlButton
              htmlType="button"
              onClick={() => setOffsets((prior) => prior.slice(0, -1))}
            >
              上一部分
            </ControlButton>
          ) : null}
          {coverage?.nextOffset !== undefined ? (
            <ControlButton
              htmlType="button"
              onClick={() => setOffsets((prior) => [...prior, coverage.nextOffset!])}
            >
              下一部分
            </ControlButton>
          ) : null}
        </nav>
      </section>
    </Modal>
  );
}

function ReferenceContent({ view }: { view: OfficeDocument }) {
  const inspect = view.result!.inspect!;
  if (view.format === 'xlsx') {
    const sheet = inspect.sheets?.[0],
      window = view.result?.referenceCoverage?.window;
    if (!sheet || !window) return <p role="alert">未返回可核对的单元格范围。</p>;
    const cells = new Map(sheet.cells.map((cell) => [cell.cell, cell]));
    return (
      <table>
        <caption>{sheet.name} · 此次返回的单元格</caption>
        <thead>
          <tr>
            <th scope="col">单元格</th>
            <th scope="col">值</th>
            <th scope="col">公式</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: window.rowCount }, (_, row) =>
            Array.from({ length: window.columnCount }, (_, column) => {
              const address = `${sheetColumnName(window.columnStart + column)}${window.rowStart + row}`;
              const cell = cells.get(address);
              return (
                <tr key={address}>
                  <th scope="row">{address}</th>
                  <td>{cell ? (cell.value === '' ? '（空文本）' : cell.value) : '（空）'}</td>
                  <td>
                    {cell?.formula ? (
                      <>
                        <code>{cell.formula}</code>
                        {cell.calculation === 'deferred' ? ' · 尚未重算' : ''}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    );
  }
  if (view.format === 'docx')
    return (
      <div>
        {inspect.blocks?.map((block) => (
          <article key={block.blockId}>
            <h3>
              {block.type === 'table'
                ? `表格 · ${block.rows ?? 0} 行 ${block.columns ?? 0} 列`
                : block.type === 'cell'
                  ? `表格单元格 · 第 ${(block.row ?? 0) + 1} 行，第 ${(block.column ?? 0) + 1} 列`
                  : '段落'}
            </h3>
            {block.type !== 'table' ? <p>{block.text || '（空段落）'}</p> : null}
          </article>
        ))}
      </div>
    );
  if (view.format === 'pptx')
    return (
      <div>
        {inspect.slides?.map((slide, index) => (
          <article key={slide.slideId}>
            <h3>引用页 {index + 1}</h3>
            {slide.elements.map((element) => (
              <section key={element.elementId}>
                <h4>{element.name || '引用对象'}</h4>
                <p>{element.text || '此对象没有文字；这不代表对象为空。'}</p>
                {element.cells?.length ? (
                  <table>
                    <tbody>
                      {element.cells.map((cell) => (
                        <tr key={`${cell.row}:${cell.column}`}>
                          <td>
                            第 {cell.row + 1} 行，第 {cell.column + 1} 列
                          </td>
                          <td>{cell.text}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                {element.chart ? (
                  <table>
                    <caption>{element.chart.title || '图表数据'}</caption>
                    <thead>
                      <tr>
                        <th scope="col">分类</th>
                        {element.chart.series.map((series, seriesIndex) => (
                          <th scope="col" key={seriesIndex}>
                            {series.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {element.chart.categories.map((category, categoryIndex) => (
                        <tr key={categoryIndex}>
                          <th scope="row">{category}</th>
                          {element.chart!.series.map((series, seriesIndex) => (
                            <td key={seriesIndex}>{series.values[categoryIndex] ?? '—'}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </section>
            ))}
            {slide.notes ? (
              <section>
                <h4>演讲备注</h4>
                <p>{slide.notes}</p>
              </section>
            ) : null}
          </article>
        ))}
      </div>
    );
  if (view.format === 'pdf')
    return (
      <div>
        <p>这里只显示文字提取结果，查看图像或版面请打开原始 PDF 页面。</p>
        {inspect.pages?.map((page) => (
          <article key={page.page}>
            <h3>第 {page.page} 页</h3>
            <p>{page.text || '未提取到文字，不能据此判断页面没有内容。'}</p>
            {page.truncated || page.textLayer?.truncated ? (
              <p role="status">此页文字抽取不完整。</p>
            ) : null}
          </article>
        ))}
      </div>
    );
  return <pre>{inspect.text ?? '没有返回可核对的原文。'}</pre>;
}
