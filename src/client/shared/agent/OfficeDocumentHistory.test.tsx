import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invokeOffice, type OfficeDocument, type OfficeOperationRecord } from '../api/office';
import { OfficeDocumentHistory } from './OfficeDocumentHistory';
import { WorkspaceCompareProvider, type WorkspaceCompareActions } from './WorkspaceCompareContext';

vi.mock('../api/office', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/office')>()),
  invokeOffice: vi.fn()
}));
afterEach(cleanup);

function revision(version: number, documentId = 'release-document'): OfficeDocument {
  return {
    documentId,
    version,
    digest: version.toString(16).padStart(64, '0'),
    format: 'docx',
    result: {
      inspect: {
        kind: 'docx',
        blocks: [{ blockId: 'p1', type: 'paragraph', text: `${documentId} 的第 ${version} 版内容` }]
      }
    }
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(invokeOffice).mockImplementation(async (_operation, input) =>
    revision(Number(input.targetVersion), String(input.documentId))
  );
});

it('reads exactly the two selected committed revisions without importing or changing a document', async () => {
  render(<OfficeDocumentHistory document={revision(3)} dirty={true} onClose={() => {}} />);
  expect(await screen.findByText('release-document 的第 2 版内容')).toBeTruthy();
  expect(screen.getByText('release-document 的第 3 版内容')).toBeTruthy();
  expect(screen.getByText('这里比较已保存的版本；正在编辑的修改仍保留在文档中。')).toBeTruthy();
  expect(vi.mocked(invokeOffice).mock.calls).toEqual([
    ['inspect', { documentId: 'release-document', targetVersion: 2 }],
    ['inspect', { documentId: 'release-document', targetVersion: 3 }]
  ]);
  expect(screen.queryByRole('button', { name: '采纳' })).toBeNull();
});

it('compares a selected older version and does not substitute proposal comparison metadata', async () => {
  vi.mocked(invokeOffice).mockImplementation(async (_operation, input) => {
    const view = revision(Number(input.targetVersion));
    view.result!.inspect!.comparisonBase = revision(2).result!.inspect;
    return view;
  });
  render(<OfficeDocumentHistory document={revision(3)} dirty={false} onClose={() => {}} />);
  await screen.findByText('release-document 的第 2 版内容');
  fireEvent.change(screen.getByRole('spinbutton', { name: '原版本' }), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: '比较' }));
  expect(screen.queryByText('release-document 的第 2 版内容')).toBeNull();
  expect(await screen.findByText('release-document 的第 1 版内容')).toBeTruthy();
  expect(screen.getByText('release-document 的第 3 版内容')).toBeTruthy();
});

it('keeps the compared pair pinned when the editor discovers a new revision', async () => {
  const view = render(
    <OfficeDocumentHistory document={revision(3)} dirty={false} onClose={() => {}} />
  );
  await screen.findByText('release-document 的第 2 版内容');
  view.rerender(<OfficeDocumentHistory document={revision(4)} dirty={false} onClose={() => {}} />);
  expect(screen.getByText('当前 v4')).toBeTruthy();
  expect(screen.getByText('已保存版本 v2 → v3')).toBeTruthy();
  expect(invokeOffice).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: '比较最新两版' }));
  expect(await screen.findByText('release-document 的第 4 版内容')).toBeTruthy();
  expect(screen.getByText('已保存版本 v3 → v4')).toBeTruthy();
});

it('does not display a previous document or a late response after switching documents', async () => {
  let finish: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(invokeOffice).mockImplementation(async (_operation, input) => {
    if (input.documentId === 'old-document') await gate;
    return revision(Number(input.targetVersion), String(input.documentId));
  });
  const view = render(
    <OfficeDocumentHistory
      document={revision(3, 'old-document')}
      dirty={false}
      onClose={() => {}}
    />
  );
  view.rerender(
    <OfficeDocumentHistory
      document={revision(2, 'new-document')}
      dirty={false}
      onClose={() => {}}
    />
  );
  await screen.findByText('new-document 的第 2 版内容');
  await act(async () => finish?.());
  expect(screen.queryByText(/old-document 的第/)).toBeNull();
  expect(screen.getByText('已保存版本 v1 → v2')).toBeTruthy();
});

it.each([
  { documentId: 'another-document' },
  { version: 99 },
  { digest: 'not-a-document-digest' },
  { format: 'pptx' as const },
  { result: {} }
])('rejects an unverifiable revision response: %j', async (override) => {
  vi.mocked(invokeOffice).mockImplementation(async (_operation, input) => ({
    ...revision(Number(input.targetVersion)),
    ...override
  }));
  render(<OfficeDocumentHistory document={revision(3)} dirty={false} onClose={() => {}} />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText(/release-document 的第/)).toBeNull();
  expect(screen.queryByText('已保存版本 v2 → v3')).toBeNull();
});

it('retries failed reads and never needs a mutation to recover the comparison', async () => {
  vi.mocked(invokeOffice).mockRejectedValueOnce(new Error('offline'));
  render(<OfficeDocumentHistory document={revision(3)} dirty={false} onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '重试版本对比' }));
  await screen.findByText('已保存版本 v2 → v3');
  expect(vi.mocked(invokeOffice).mock.calls.every(([operation]) => operation === 'inspect')).toBe(
    true
  );
});

it('does not read imaginary history for v1 and loads a pair when v2 is committed', async () => {
  const view = render(
    <OfficeDocumentHistory document={revision(1)} dirty={false} onClose={() => {}} />
  );
  expect(screen.getByText('当前是第一个保存版本，后续修改保存后可在这里比较。')).toBeTruthy();
  expect(invokeOffice).not.toHaveBeenCalled();
  view.rerender(<OfficeDocumentHistory document={revision(2)} dirty={false} onClose={() => {}} />);
  await screen.findByText('已保存版本 v1 → v2');
  expect(vi.mocked(invokeOffice).mock.calls.map(([, input]) => input.targetVersion)).toEqual([
    1, 2
  ]);
});

it('rejects a reversed pair before issuing any additional reads', async () => {
  render(<OfficeDocumentHistory document={revision(3)} dirty={false} onClose={() => {}} />);
  await screen.findByText('已保存版本 v2 → v3');
  fireEvent.change(screen.getByRole('spinbutton', { name: '对照版本' }), {
    target: { value: '2' }
  });
  fireEvent.click(screen.getByRole('button', { name: '比较' }));
  expect(screen.getByRole('alert').textContent).toContain('原版本应更早');
  expect(invokeOffice).toHaveBeenCalledTimes(2);
});

it('closes with Escape from inside the comparison', async () => {
  const onClose = vi.fn();
  render(<OfficeDocumentHistory document={revision(2)} dirty={false} onClose={onClose} />);
  await waitFor(() =>
    expect(screen.getByRole('spinbutton', { name: '原版本' })).toBe(document.activeElement)
  );
  fireEvent.keyDown(screen.getByRole('spinbutton', { name: '原版本' }), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
});

it('hands a compared revision to the workspace compare pane without mutating anything', async () => {
  const actions: WorkspaceCompareActions = {
    openSnapshot: vi.fn(),
    openTab: vi.fn()
  };
  render(
    <WorkspaceCompareProvider actions={actions}>
      <OfficeDocumentHistory document={revision(3)} dirty={false} onClose={() => {}} />
    </WorkspaceCompareProvider>
  );
  await screen.findByText('已保存版本 v2 → v3');
  fireEvent.click(screen.getByRole('button', { name: '并排对照 v2' }));
  expect(actions.openSnapshot).toHaveBeenCalledExactlyOnceWith({
    documentId: 'release-document',
    version: 2,
    digest: revision(2).digest,
    name: 'release-document',
    format: 'docx'
  });
  fireEvent.click(screen.getByRole('button', { name: '并排对照 v3' }));
  expect(actions.openSnapshot).toHaveBeenLastCalledWith(
    expect.objectContaining({ version: 3, digest: revision(3).digest })
  );
  // Comparing is a read: the history surface never issues a mutation itself.
  expect(vi.mocked(invokeOffice).mock.calls.every(([operation]) => operation === 'inspect')).toBe(
    true
  );
});

const operationRecord: OfficeOperationRecord = {
  id: '019f0000-0000-7000-8000-000000000010',
  documentId: 'release-document',
  kind: 'confirm',
  source: 'human',
  proposalSource: 'model',
  baseVersion: 1,
  baseDigest: revision(1).digest,
  resultVersion: 2,
  resultDigest: revision(2).digest,
  createdAt: '2026-10-14T00:00:00.000Z'
};
it('selects a persisted earlier operation without replacing the editor with that revision', async () => {
  const reverse = vi.fn(async () => true);
  const view = render(
    <OfficeDocumentHistory
      document={revision(3)}
      dirty={false}
      onClose={() => {}}
      operations={[operationRecord]}
      operationsReady
      onReverseOperation={reverse}
    />
  );
  await screen.findByText('已保存版本 v2 → v3');
  expect(screen.getByText(/模型提出 · 人工采纳/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '撤销操作 v2' }));
  expect(reverse).toHaveBeenCalledExactlyOnceWith(operationRecord.id);
  expect(invokeOffice).toHaveBeenCalledTimes(2);
  view.rerender(
    <OfficeDocumentHistory
      document={revision(3)}
      dirty
      onClose={() => {}}
      operations={[operationRecord]}
      operationsReady
      onReverseOperation={reverse}
    />
  );
  expect(screen.getByRole('button', { name: '撤销操作 v2' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByText('请先处理未保存的草稿')).toBeTruthy();
});
it('shows physical inverse status and a distinct redo action', async () => {
  const inverse = {
    ...operationRecord,
    id: '019f0000-0000-7000-8000-000000000011',
    kind: 'revert_operation',
    reversionDepth: 1,
    baseVersion: 2,
    resultVersion: 3,
    baseDigest: revision(2).digest,
    resultDigest: revision(1).digest
  };
  const reverse = vi.fn(async () => true);
  render(
    <OfficeDocumentHistory
      document={revision(3)}
      dirty={false}
      onClose={() => {}}
      operations={[inverse, { ...operationRecord, revertedByOperationId: inverse.id }]}
      operationsReady
      onReverseOperation={reverse}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '重做操作 v3' }));
  expect(reverse).toHaveBeenCalledExactlyOnceWith(inverse.id);
  expect(screen.getByRole('button', { name: '撤销操作 v2' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByText('已记录逆操作')).toBeTruthy();
});
it('keeps operation-read failures separate from immutable revision comparison and offers retry', async () => {
  const retry = vi.fn(async () => true);
  render(
    <OfficeDocumentHistory
      document={revision(3)}
      dirty={false}
      onClose={() => {}}
      operations={[]}
      operationsReady
      operationsError="暂时无法读取操作记录，请重试。"
      onRetryOperations={retry}
    />
  );
  await screen.findByText('已保存版本 v2 → v3');
  fireEvent.click(screen.getByRole('button', { name: '重试操作记录' }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: /撤销操作/ })).toBeNull();
});
