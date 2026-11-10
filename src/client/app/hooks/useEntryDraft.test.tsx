import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { entryDraftKey, useEntryDraft, type EntryDraft } from './useEntryDraft';

const empty: EntryDraft = { mode: 'smart', text: '', references: [], knowledgeIds: [] };
const firstScope = entryDraftKey('draft-tenant', 'first');
const secondScope = entryDraftKey('draft-tenant', 'second');
beforeEach(() => {
  sessionStorage.removeItem(firstScope);
  sessionStorage.removeItem(secondScope);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function draftHook({ scope, enabled = true }: { scope: string; enabled?: boolean }) {
  const [value, setValue] = useState(empty);
  const clear = useEntryDraft({ scope, enabled, navigationInput: false, value, restore: setValue });
  return { value, setValue, clear };
}

it('separates identity scopes and does not write collaboration content into the home draft', () => {
  const hook = renderHook(draftHook, { initialProps: { scope: firstScope, enabled: true } });
  act(() => hook.result.current.setValue({ ...empty, text: '甲的未发送需求', mode: 'explicit' }));
  hook.rerender({ scope: firstScope, enabled: false });
  act(() => hook.result.current.setValue({ ...empty, text: '协作中的补充' }));
  expect(JSON.parse(sessionStorage.getItem(firstScope)!)).toMatchObject({ text: '甲的未发送需求' });
  hook.rerender({ scope: secondScope, enabled: true });
  expect(hook.result.current.value).toEqual(empty);
  expect(sessionStorage.getItem(secondScope)).not.toContain('甲的未发送需求');
  hook.rerender({ scope: firstScope, enabled: true });
  expect(hook.result.current.value.text).toBe('甲的未发送需求');
});

it('ignores malformed stored references and keeps composition usable when storage is denied', () => {
  sessionStorage.setItem(
    firstScope,
    JSON.stringify({ ...empty, references: [{ kind: 'actor', id: 'foreign' }] })
  );
  const hook = renderHook(draftHook, { initialProps: { scope: firstScope } });
  expect(hook.result.current.value).toEqual(empty);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied');
  });
  act(() => hook.result.current.setValue({ ...empty, text: '仍然能正常输入' }));
  expect(hook.result.current.value.text).toBe('仍然能正常输入');
});

it('can clear a submitted draft and save a later independent draft', () => {
  const hook = renderHook(draftHook, { initialProps: { scope: firstScope } });
  act(() => hook.result.current.setValue({ ...empty, text: '已发送的需求' }));
  act(() => hook.result.current.clear());
  expect(sessionStorage.getItem(firstScope)).toBeNull();
  act(() => hook.result.current.setValue({ ...empty, text: '下一件事' }));
  expect(JSON.parse(sessionStorage.getItem(firstScope)!)).toMatchObject({ text: '下一件事' });
});

it('restores uploaded references without persisting file contents or temporary URLs', () => {
  const hook = renderHook(draftHook, { initialProps: { scope: firstScope } });
  act(() =>
    hook.result.current.setValue({
      ...empty,
      text: '结合这份资料整理下周安排',
      attachments: [
        {
          localId: 'local-1',
          name: '安排.md',
          mediaType: 'text/markdown',
          sizeBytes: 12,
          state: 'ready',
          previewUrl: 'blob:local-only',
          attachment: {
            id: 'attachment-1',
            name: '安排.md',
            mediaType: 'text/markdown',
            sizeBytes: 12,
            contentDigest: 'digest',
            extractedCharacters: 4,
            truncated: false,
            status: 'ready',
            createdAt: '',
            content: '不要保存在草稿的正文',
            preview: '不要保存在草稿的预览'
          }
        }
      ]
    })
  );
  const saved = sessionStorage.getItem(firstScope)!;
  expect(saved).not.toContain('blob:');
  expect(saved).not.toContain('不要保存在草稿');
  hook.unmount();
  const restored = renderHook(draftHook, { initialProps: { scope: firstScope } });
  expect(restored.result.current.value.attachments).toMatchObject([
    { state: 'ready', attachment: { id: 'attachment-1' } }
  ]);
  restored.rerender({ scope: secondScope });
  expect(restored.result.current.value.attachments).toBeUndefined();
});

it('keeps interrupted upload names but never restores them as usable attachments', () => {
  const hook = renderHook(draftHook, { initialProps: { scope: firstScope } });
  act(() =>
    hook.result.current.setValue({
      ...empty,
      attachments: [
        {
          localId: 'pending',
          name: '会议录音.wav',
          mediaType: 'audio/wav',
          sizeBytes: 200,
          state: 'uploading'
        }
      ]
    })
  );
  hook.unmount();
  const restored = renderHook(draftHook, { initialProps: { scope: firstScope } });
  expect(restored.result.current.value.attachments).toEqual([
    expect.objectContaining({
      name: '会议录音.wav',
      state: 'error',
      error: expect.stringContaining('重新添加')
    })
  ]);
  act(() =>
    restored.result.current.setValue({ ...restored.result.current.value, attachments: [] })
  );
  restored.unmount();
  const removed = renderHook(draftHook, { initialProps: { scope: firstScope } });
  expect(removed.result.current.value.attachments).toEqual([]);
});
