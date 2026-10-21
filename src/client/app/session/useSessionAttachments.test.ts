import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSessionAttachments } from './useSessionAttachments';
import {
  clearAllSessionDrafts,
  loadSessionAttachmentRefs,
  saveSessionAttachmentRefs
} from './sessionDraft';
const api = vi.hoisted(() => ({ get: vi.fn(), upload: vi.fn() }));
vi.mock('@keeco/shared/api', () => ({
  getAgentAttachment: api.get,
  uploadAgentAttachment: api.upload
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});
const view = {
  id: 'server-file',
  name: '保留.txt',
  mediaType: 'text/plain',
  sizeBytes: 12,
  status: 'ready'
};
it('does not autosave an empty guest list over account attachments while authentication restores', async () => {
  const refs = [{ fileId: 'server-file', name: '保留.txt', mimeType: 'text/plain', sizeBytes: 12 }];
  saveSessionAttachmentRefs('owner', 'new', refs);
  api.get.mockResolvedValue(view);
  const { result, rerender } = renderHook(
    ({ userId }: { userId: string | undefined }) => {
      const attachments = useSessionAttachments({
        userId,
        scope: 'new',
        scopeKey: userId ?? 'guest',
        restoreRefs: () => loadSessionAttachmentRefs(userId, 'new')
      });
      useEffect(() => {
        if (attachments.restoreSettled)
          saveSessionAttachmentRefs(userId, 'new', attachments.uploadedRefs);
      }, [userId, attachments.restoreSettled, attachments.uploadedRefs]);
      return attachments;
    },
    { initialProps: { userId: undefined as string | undefined } }
  );
  await waitFor(() => expect(result.current.restoreSettled).toBe(true));
  rerender({ userId: 'owner' });
  await waitFor(() => expect(result.current.attachments[0]?.state).toBe('ready'));
  expect(loadSessionAttachmentRefs('owner', 'new')).toEqual(refs);
});
it('does not restore a signed-out owner’s draft from a late upload', async () => {
  let complete!: (value: unknown) => void;
  api.upload.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  const { result, unmount } = renderHook(() =>
    useSessionAttachments({ userId: 'owner', scope: 'project:a', scopeKey: 'a' })
  );
  let uploading!: Promise<void>;
  act(() => {
    uploading = result.current.handleFiles([new File(['draft'], '保留.txt')]);
  });
  unmount();
  clearAllSessionDrafts('owner');
  await act(async () => {
    complete(view);
    await uploading;
  });
  expect(loadSessionAttachmentRefs('owner', 'project:a')).toEqual([]);
});
it('keeps late upload receipts in the originating project after unmount', async () => {
  let complete!: (value: unknown) => void;
  api.upload.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  const { result, unmount } = renderHook(() =>
    useSessionAttachments({ userId: 'owner', scope: 'project:a', scopeKey: 'a' })
  );
  let uploading!: Promise<void>;
  act(() => {
    uploading = result.current.handleFiles([new File(['draft'], '保留.txt')]);
  });
  unmount();
  await act(async () => {
    complete(view);
    await uploading;
  });
  expect(loadSessionAttachmentRefs('owner', 'project:a')[0]?.fileId).toBe('server-file');
  expect(loadSessionAttachmentRefs('owner', 'project:b')).toEqual([]);
});
it('retains unavailable restored references for retry instead of deleting them on autosave', async () => {
  const refs = [{ fileId: 'server-file', name: '保留.txt', mimeType: 'text/plain', sizeBytes: 12 }];
  api.get.mockRejectedValue(new Error('offline'));
  saveSessionAttachmentRefs('owner', 'project:a', refs);
  const { result } = renderHook(() =>
    useSessionAttachments({
      userId: 'owner',
      scope: 'project:a',
      scopeKey: 'a',
      restoreRefs: () => refs
    })
  );
  await waitFor(() => expect(result.current.restoreSettled).toBe(true));
  expect(result.current.attachments[0]?.state).toBe('error');
  expect(result.current.uploadedRefs).toEqual(refs);
  act(() => result.current.removeAttachment(result.current.attachments[0]!.localId));
  expect(result.current.uploadedRefs).toEqual([]);
});
it('does not resurrect a removed file when upload completes', async () => {
  let complete!: (value: unknown) => void;
  api.upload.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  const { result } = renderHook(() =>
    useSessionAttachments({ userId: 'owner', scope: 'project:a', scopeKey: 'a' })
  );
  let uploading!: Promise<void>;
  act(() => {
    uploading = result.current.handleFiles([new File(['draft'], '保留.txt')]);
  });
  act(() => result.current.removeAttachment(result.current.attachments[0]!.localId));
  await act(async () => {
    complete(view);
    await uploading;
  });
  expect(result.current.attachments).toEqual([]);
  expect(loadSessionAttachmentRefs('owner', 'project:a')).toEqual([]);
});
