import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TextInput } from '@keeco/components/basic/TextFields';
import { useEffect, useRef, useState } from 'react';
import { invokeOffice, type OfficeDocument, type OfficeOperationRecord } from '../api/office';
import { OfficeProposalChanges } from './OfficeProposalChanges';
import { useWorkspaceCompare } from './WorkspaceCompareContext';
import './OfficeDocumentHistory.css';

interface Props {
  document: OfficeDocument;
  dirty: boolean;
  onClose: () => void;
  onRestore?: (version: number) => Promise<boolean>;
  operations?: readonly OfficeOperationRecord[];
  operationsReady?: boolean;
  operationsError?: string;
  operationLocked?: boolean;
  onReverseOperation?: (operationId: string) => Promise<boolean>;
  onRetryOperations?: () => Promise<boolean>;
}
type VersionPair = { before: number; after: number };
type Comparison = {
  key: string;
  before?: OfficeDocument;
  after?: OfficeDocument;
  error?: string;
};

function latestPair(version: number): VersionPair {
  return { before: Math.max(1, version - 1), after: version };
}

async function readRevision(document: OfficeDocument, version: number): Promise<OfficeDocument> {
  const view = await invokeOffice('inspect', {
    documentId: document.documentId,
    targetVersion: version
  });
  if (
    view.documentId !== document.documentId ||
    view.version !== version ||
    !/^[a-f0-9]{64}$/.test(view.digest) ||
    !view.result?.inspect ||
    (document.format && view.format !== document.format)
  ) {
    throw new Error('版本内容无法核对，请重新载入文档。');
  }
  return view;
}

/** Reads immutable revisions through the existing owner-scoped Office API.
 * The editor and its drafts remain mounted; a comparison never accepts a
 * historical inspect result into the editable session. */
export function OfficeDocumentHistory(props: Props) {
  return <OfficeRevisionComparison key={props.document.documentId} {...props} />;
}

function OfficeRevisionComparison({
  document,
  dirty,
  onClose,
  onRestore,
  operations,
  operationsReady,
  operationsError,
  operationLocked,
  onReverseOperation,
  onRetryOperations
}: Props) {
  const compare = useWorkspaceCompare();
  const [pair, setPair] = useState(() => latestPair(document.version));
  const [beforeInput, setBeforeInput] = useState(String(pair.before));
  const [afterInput, setAfterInput] = useState(String(pair.after));
  const [formError, setFormError] = useState('');
  const [retry, setRetry] = useState(0);
  const [comparison, setComparison] = useState<Comparison>();
  const beforeField = useRef<HTMLInputElement>(null);
  const requestKey = `${document.documentId}:${document.format ?? ''}:${pair.before}:${pair.after}:${retry}`;
  const visible = comparison?.key === requestKey ? comparison : undefined;
  const hasHistory = document.version > 1;
  const loading = hasHistory && !visible;

  useEffect(() => beforeField.current?.focus(), []);
  useEffect(() => {
    if (!hasHistory) return;
    if (pair.before === pair.after) {
      const next = latestPair(document.version);
      setPair(next);
      setBeforeInput(String(next.before));
      setAfterInput(String(next.after));
      return;
    }
    let active = true;
    void Promise.all([readRevision(document, pair.before), readRevision(document, pair.after)])
      .then(([before, after]) => {
        if (active) setComparison({ key: requestKey, before, after });
      })
      .catch(() => {
        if (active) setComparison({ key: requestKey, error: '暂时无法读取这两个版本，请重试。' });
      });
    return () => {
      active = false;
    };
  }, [document.documentId, document.format, hasHistory, pair.before, pair.after, requestKey]);

  const compareLatest = () => {
    const next = latestPair(document.version);
    setBeforeInput(String(next.before));
    setAfterInput(String(next.after));
    setFormError('');
    setPair(next);
    setRetry((value) => value + 1);
  };

  return (
    <section
      className="office-document-history"
      aria-label="文档版本对比"
      aria-busy={loading}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header>
        <div>
          <strong>版本对比</strong>
          <small>当前 v{document.version}</small>
        </div>
        <ControlButton htmlType="button" onClick={onClose}>
          收起版本对比
        </ControlButton>
        {onRestore ? (
          <ControlButton
            htmlType="button"
            disabled={dirty || loading || !visible?.before}
            onClick={() => void onRestore(pair.before)}
          >
            恢复整份 v{pair.before}
          </ControlButton>
        ) : null}
      </header>
      {hasHistory ? (
        <>
          <form
            className="office-document-history-controls"
            onSubmit={(event) => {
              event.preventDefault();
              const before = Number(beforeInput),
                after = Number(afterInput);
              if (
                !Number.isSafeInteger(before) ||
                !Number.isSafeInteger(after) ||
                before < 1 ||
                after > document.version ||
                before >= after
              ) {
                setFormError(`请选择 1 到 ${document.version} 之间的两个版本，原版本应更早。`);
                return;
              }
              setFormError('');
              setPair({ before, after });
              setRetry((value) => value + 1);
            }}
          >
            <label>
              原版本
              <TextInput
                ref={beforeField}
                type="number"
                min={1}
                max={document.version - 1}
                step={1}
                required
                value={beforeInput}
                onChange={(event) => setBeforeInput(event.target.value)}
              />
            </label>
            <span aria-hidden>→</span>
            <label>
              对照版本
              <TextInput
                type="number"
                min={2}
                max={document.version}
                step={1}
                required
                value={afterInput}
                onChange={(event) => setAfterInput(event.target.value)}
              />
            </label>
            <ControlButton htmlType="submit">比较</ControlButton>
            {pair.after < document.version ? (
              <ControlButton htmlType="button" onClick={compareLatest}>
                比较最新两版
              </ControlButton>
            ) : null}
          </form>
          {formError ? <p role="alert">{formError}</p> : null}
          {dirty ? <p>这里比较已保存的版本；正在编辑的修改仍保留在文档中。</p> : null}
          {loading ? (
            <p role="status">
              正在读取 v{pair.before} 和 v{pair.after}…
            </p>
          ) : null}
          {visible?.error ? (
            <div role="alert">
              <p>{visible.error}</p>
              <ControlButton htmlType="button" onClick={() => setRetry((value) => value + 1)}>
                重试版本对比
              </ControlButton>
            </div>
          ) : null}
          {visible?.before && visible.after ? (
            <div className="office-document-history-content">
              <p>
                已保存版本 v{visible.before.version} → v{visible.after.version}
              </p>
              {compare ? (
                <p className="office-history-compare-actions">
                  {[visible.before, visible.after].map((revision) => (
                    <ControlButton
                      key={revision.version}
                      htmlType="button"
                      onClick={() =>
                        compare.openSnapshot({
                          documentId: document.documentId,
                          version: revision.version,
                          digest: revision.digest,
                          name: document.name ?? document.documentId,
                          format: document.format
                        })
                      }
                    >
                      并排对照 v{revision.version}
                    </ControlButton>
                  ))}
                </p>
              ) : null}
              <OfficeProposalChanges
                before={visible.before.result?.inspect}
                after={visible.after.result?.inspect}
                stale={false}
                purpose="version"
              />
            </div>
          ) : null}
        </>
      ) : (
        <p>当前是第一个保存版本，后续修改保存后可在这里比较。</p>
      )}
      {operations !== undefined ? (
        <section className="office-operation-history" aria-label="已保存操作记录">
          <h4>已保存操作</h4>
          <p>最近 50 条内容提交；撤销按操作成组执行，范围冲突时保留当前稿。</p>
          {operationsError ? (
            <div role="alert">
              <p>{operationsError}</p>
              <ControlButton htmlType="button" onClick={() => void onRetryOperations?.()}>
                重试操作记录
              </ControlButton>
            </div>
          ) : !operationsReady ? (
            <p role="status">正在核对操作记录…</p>
          ) : operations.length === 0 ? (
            <p>当前没有可核验的操作记录；历史保存版本仍可查看。</p>
          ) : (
            <ol>
              {operations.map((operation) => {
                const inverse = (operation.reversionDepth ?? 0) % 2 === 1;
                const kind =
                  operation.kind === 'revert_operation'
                    ? inverse
                      ? '撤销'
                      : '重做'
                    : ({
                        create: '新建',
                        open: '导入',
                        transact: '修改',
                        confirm: '采纳建议',
                        restore_revision: '恢复整稿',
                        compose: '生成',
                        host_commit: '宿主提交'
                      }[operation.kind] ?? '内容提交');
                const blocked = operation.revertedByOperationId
                  ? '已记录逆操作'
                  : operation.baseVersion === 0
                    ? '新建文件不能作为内容撤销'
                    : operation.baseDigest === operation.resultDigest
                      ? '此操作没有内容变化'
                      : dirty
                        ? '请先处理未保存的草稿'
                        : operationLocked
                          ? '请先处理当前文档状态'
                          : undefined;
                const date = new Date(operation.createdAt);
                return (
                  <li key={operation.id}>
                    <div>
                      <strong>
                        v{operation.baseVersion} → v{operation.resultVersion} · {kind}
                      </strong>
                      <small>
                        {operation.proposalSource === 'model'
                          ? '模型提出 · 人工采纳'
                          : operation.source === 'model'
                            ? '模型修改'
                            : operation.source === 'human'
                              ? '人工操作'
                              : '宿主操作'}{' '}
                        · {Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString()}
                      </small>
                      {operation.revertsOperationId ? (
                        <small>
                          {operations.find((row) => row.id === operation.revertsOperationId)
                            ? `关联操作 v${operations.find((row) => row.id === operation.revertsOperationId)!.resultVersion}`
                            : '关联更早操作，原记录不在本页'}
                        </small>
                      ) : null}
                    </div>
                    {blocked ? <span>{blocked}</span> : null}
                    <ControlButton
                      htmlType="button"
                      disabled={Boolean(blocked) || !onReverseOperation}
                      title={blocked}
                      aria-label={`${inverse ? '重做' : '撤销'}操作 v${operation.resultVersion}`}
                      onClick={() => void onReverseOperation?.(operation.id)}
                    >
                      {inverse ? '重做此操作' : '撤销此操作'}
                    </ControlButton>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      ) : null}
    </section>
  );
}
