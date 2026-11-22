import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useOpenSessionArtifact } from './useOpenSessionArtifact';
import { describeSessionResource } from './sessionApi';
vi.mock('./sessionApi', () => ({ describeSessionResource: vi.fn() }));
const description = {
  documentId: 'authoritative-doc',
  documentVersion: 1,
  name: '报告.docx',
  digest: 'digest',
  contentLength: 10
};
const options = () => ({
  sessionId: 'session',
  scope: 'account:session',
  revoked: false,
  isCurrent: () => true,
  openDocument: vi.fn(async () => true),
  openSnapshot: vi.fn(),
  onError: vi.fn()
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(describeSessionResource).mockResolvedValue(description);
});
afterEach(cleanup);
it.each(['报告.docx', '预算.xlsx', '汇报.pptx', '资料.pdf', '笔记.md', '脚本.ts', '无扩展名'])(
  'opens the authoritative current document for %s, even from an older card',
  async (name) => {
    vi.mocked(describeSessionResource).mockResolvedValue({ ...description, name });
    const config = options();
    const { result } = renderHook(() => useOpenSessionArtifact(config));
    await act(async () => {
      await result.current('resource', 'v1');
    });
    expect(describeSessionResource).toHaveBeenCalledWith('session', 'resource', 'v1');
    expect(config.openDocument).toHaveBeenCalledWith({ documentId: 'authoritative-doc', name });
    expect(config.openSnapshot).not.toHaveBeenCalled();
  }
);
it('opens the exact historical address only for explicit snapshot intent', async () => {
  const config = options();
  const { result } = renderHook(() => useOpenSessionArtifact(config));
  await act(async () => {
    await result.current('resource', 'v1', 'snapshot');
  });
  expect(config.openSnapshot).toHaveBeenCalledWith('resource', 'v1');
  expect(config.openDocument).not.toHaveBeenCalled();
  expect(describeSessionResource).not.toHaveBeenCalled();
});
it('keeps non-Office resource previews pinned', async () => {
  vi.mocked(describeSessionResource).mockResolvedValue({
    name: 'diagram.png',
    digest: 'digest',
    contentLength: 1
  });
  const config = options();
  const { result } = renderHook(() => useOpenSessionArtifact(config));
  await act(async () => {
    await result.current('resource', 'v2');
  });
  expect(config.openSnapshot).toHaveBeenCalledWith('resource', 'v2');
  expect(config.openDocument).not.toHaveBeenCalled();
});
it('does not substitute snapshots after access failure or cancelled document opening', async () => {
  const config = options();
  const { result } = renderHook(() => useOpenSessionArtifact(config));
  vi.mocked(describeSessionResource).mockRejectedValueOnce(new Error('403'));
  await act(async () => {
    await result.current('resource', 'v1');
  });
  expect(config.onError).toHaveBeenLastCalledWith(expect.stringContaining('无法打开'));
  expect(config.openDocument).not.toHaveBeenCalled();
  config.openDocument.mockResolvedValue(false);
  await act(async () => {
    await result.current('resource', 'v1');
  });
  expect(config.openSnapshot).not.toHaveBeenCalled();
});
it.each(['switch', 'revoke', 'unmount', 'newer-click'])(
  'ignores pending descriptions after %s',
  async (change) => {
    let resolve!: (value: typeof description) => void;
    vi.mocked(describeSessionResource).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const config = options();
    const { result, rerender, unmount } = renderHook((props) => useOpenSessionArtifact(props), {
      initialProps: config
    });
    let pending: unknown;
    act(() => {
      pending = result.current('resource', 'v1');
    });
    if (change === 'switch') rerender({ ...config, scope: 'other-session' });
    if (change === 'revoke') rerender({ ...config, revoked: true });
    if (change === 'unmount') unmount();
    if (change === 'newer-click')
      await act(async () => {
        await result.current('second', 'v2', 'snapshot');
      });
    await act(async () => {
      resolve(description);
      await pending;
    });
    expect(config.openDocument).not.toHaveBeenCalled();
  }
);
