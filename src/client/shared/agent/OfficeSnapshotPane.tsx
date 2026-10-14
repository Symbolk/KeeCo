import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { invokeOffice, type OfficeDocument } from '../api/office';
import './OfficeSnapshotPane.css';

type SnapshotProps = {
  documentId: string;
  version: number;
  digest: string;
  name: string;
  format?: string;
};
type ReadState = { key: string; view?: OfficeDocument; error?: string };

/** Reads exactly one immutable saved revision and renders it read-only. The
 *  editable session stays in its own pane: a snapshot view never mounts the
 *  editor, so it cannot touch drafts, versions or unsaved input. */
export function OfficeSnapshotPane(props: SnapshotProps) {
  const { documentId, version, digest, name, format } = props;
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<ReadState>();
  const key = `${documentId}:${version}:${digest}:${retry}`;
  const visible = state?.key === key ? state : undefined;
  useEffect(() => {
    let active = true;
    void invokeOffice('inspect', { documentId, targetVersion: version })
      .then((view) => {
        if (
          view.documentId !== documentId ||
          view.version !== version ||
          view.digest !== digest ||
          (format && view.format !== format) ||
          !view.result?.inspect
        )
          throw new Error('revision mismatch');
        if (active) setState({ key, view });
      })
      .catch(() => {
        if (active)
          setState({
            key,
            error: '此快照无法核对：版本可能已不可读或没有权限。当前编辑内容不受影响。'
          });
      });
    return () => {
      active = false;
    };
  }, [key, documentId, version, digest, format]);
  const view = visible?.view;
  return (
    <section className="office-snapshot-pane" aria-label={`只读快照：${name} v${version}`}>
      <header>
        <strong title={name}>{name}</strong>
        <span className="office-snapshot-badge">只读快照 · v{version}</span>
      </header>
      <p>
        这里显示保存版本 v{version}
        的固定内容；新输入保存在编辑窗格，不会进入本快照。恢复历史版本需要在版本对比里另行确认。
      </p>
      {!visible ? <p role="status">正在读取 v{version} 快照…</p> : null}
      {visible?.error ? (
        <div role="alert">
          <p>{visible.error}</p>
          <ControlButton htmlType="button" onClick={() => setRetry((value) => value + 1)}>
            重试读取快照
          </ControlButton>
        </div>
      ) : null}
      {view ? <SnapshotContent view={view} /> : null}
    </section>
  );
}

function SnapshotContent({ view }: { view: OfficeDocument }) {
  const inspect = view.result!.inspect!;
  if (view.format === 'docx')
    return (
      <div className="office-snapshot-body">
        {inspect.blocks?.map((block) =>
          block.type === 'table' ? (
            <p key={block.blockId} className="office-snapshot-table-note">
              表格 · {block.rows ?? 0} 行 {block.columns ?? 0} 列
            </p>
          ) : (
            <p
              key={block.blockId}
              className={`office-snapshot-para${(block.outlineLevel ?? 9) < 9 ? ' is-heading' : ''}`}
              data-outline={block.outlineLevel}
            >
              {block.text || '（空段落）'}
            </p>
          )
        )}
      </div>
    );
  if (view.format === 'xlsx')
    return (
      <div className="office-snapshot-body">
        {inspect.sheets?.map((sheet) => (
          <section key={sheet.sheetId}>
            <h4>{sheet.name}</h4>
            {sheet.window ? (
              <p role="note">
                第 {sheet.window.rowStart} 行起 {sheet.window.rowCount} 行 × 第{' '}
                {sheet.window.columnStart} 列起 {sheet.window.columnCount} 列的读取窗口。
              </p>
            ) : null}
            <table>
              <thead>
                <tr>
                  <th scope="col">单元格</th>
                  <th scope="col">值</th>
                  <th scope="col">公式</th>
                </tr>
              </thead>
              <tbody>
                {sheet.cells.map((cell) => (
                  <tr key={cell.cell}>
                    <th scope="row">{cell.cell}</th>
                    <td>{cell.value === '' ? '（空文本）' : cell.value}</td>
                    <td>{cell.formula ? <code>{cell.formula}</code> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sheet.cells.length === 0 ? <p>此表没有返回内容单元格。</p> : null}
          </section>
        ))}
      </div>
    );
  if (view.format === 'pptx')
    return (
      <div className="office-snapshot-body">
        {inspect.slides?.map((slide, index) => (
          <section key={slide.slideId}>
            <h4>第 {index + 1} 页</h4>
            {slide.elements.map((element) => (
              <p key={element.elementId}>
                <strong>{element.name || '对象'}</strong>
                {element.text ? `：${element.text}` : '：此对象没有文字，不代表对象为空。'}
              </p>
            ))}
            {slide.notes ? <p className="office-snapshot-notes">备注：{slide.notes}</p> : null}
          </section>
        ))}
      </div>
    );
  if (view.format === 'pdf')
    return (
      <div className="office-snapshot-body">
        <p role="note">PDF 快照显示文字提取结果；图像与版面请打开原始 PDF。</p>
        {inspect.pages?.map((page) => (
          <section key={page.page}>
            <h4>第 {page.page} 页</h4>
            <p>{page.text || '未提取到文字，不能据此判断页面没有内容。'}</p>
          </section>
        ))}
      </div>
    );
  return (
    <div className="office-snapshot-body">
      <pre>{inspect.text ?? '没有返回可核对的原文。'}</pre>
      {inspect.nextCharacter !== undefined ? (
        <p role="note">此快照先返回开头部分，后续分页读取尚未接入。</p>
      ) : null}
    </div>
  );
}
