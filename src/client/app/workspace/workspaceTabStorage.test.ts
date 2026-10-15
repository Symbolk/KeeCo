import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWorkspaceTabs, type SessionTab } from './useWorkspaceTabs';
import {
  readWorkspaceLayout,
  workspaceLayoutKey,
  writeWorkspaceLayout
} from './workspaceTabStorage';
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});
const doc: SessionTab = {
  key: 'document:one',
  kind: 'document',
  title: 'report.docx',
  file: { name: 'report.docx', documentId: 'one' }
};
const code: SessionTab = {
  key: 'project-file:p:main.ts',
  kind: 'project-file',
  title: 'main.ts',
  projectId: 'p',
  path: 'main.ts'
};
it('restores ordered Office and code tabs, selection, full view and split ratio across remounts', () => {
  const first = renderHook(() => useWorkspaceTabs('account:session:a', true));
  act(() => {
    first.result.current.open(doc);
    first.result.current.open(code);
    first.result.current.setRatio(0.42);
  });
  act(() => {
    first.result.current.reorder(code.key, doc.key);
    first.result.current.select(doc.key);
    first.result.current.toggleFull();
  });
  first.unmount();
  const second = renderHook(() => useWorkspaceTabs('account:session:a', true));
  expect(second.result.current.tabs).toEqual([code, doc]);
  expect(second.result.current.active).toBe(doc.key);
  expect(second.result.current.ratio).toBe(0.42);
  expect(second.result.current.full).toBe(true);
});
it('isolates accounts and sessions and restores hidden/empty workspaces without resurrecting the last Office file', () => {
  const hook = renderHook(({ scope }) => useWorkspaceTabs(scope, true), {
    initialProps: { scope: 'user:a' }
  });
  act(() => {
    hook.result.current.open(doc);
    hook.result.current.setRatio(0.4);
    hook.result.current.hide();
  });
  hook.rerender({ scope: 'user:b' });
  expect(hook.result.current.tabs).toEqual([]);
  act(() => hook.result.current.open(code));
  hook.rerender({ scope: 'user:a' });
  expect(hook.result.current.tabs).toEqual([doc]);
  expect(hook.result.current.active).toBeNull();
  expect(hook.result.current.ratio).toBe(0.4);
  act(() => hook.result.current.close(doc.key));
  hook.rerender({ scope: 'other-user:a' });
  expect(hook.result.current.tabs).toEqual([]);
  hook.rerender({ scope: 'user:a' });
  expect(hook.result.current.tabs).toEqual([]);
  expect(hook.result.current.restored).toBe(true);
});
it('does not collide with restored new-tab keys', () => {
  writeWorkspaceLayout('new', {
    tabs: [{ key: 'start:1', kind: 'start', title: '新标签页' }],
    active: 'start:1',
    full: false
  });
  const { result } = renderHook(() => useWorkspaceTabs('new', true));
  act(() => result.current.newTab());
  expect(result.current.tabs.map((t) => t.key)).toEqual(['start:1', 'start:2']);
});
const snapshot: SessionTab = {
  key: 'snapshot:report:v2',
  kind: 'snapshot',
  title: 'report.docx v2',
  documentId: 'report',
  version: 2,
  digest: 'ab'.repeat(32),
  name: 'report.docx',
  format: 'docx'
};
it('restores read-only snapshot tabs and their compare pane without drafts across remounts', () => {
  const first = renderHook(() => useWorkspaceTabs('account:office', true));
  act(() => {
    first.result.current.open(doc);
    first.result.current.openBackground(snapshot);
    first.result.current.openCompare(snapshot.key);
  });
  // The snapshot joins in the background: the editable document stays active.
  expect(first.result.current.active).toBe(doc.key);
  first.unmount();
  const second = renderHook(() => useWorkspaceTabs('account:office', true));
  expect(second.result.current.tabs).toEqual([doc, snapshot]);
  expect(second.result.current.active).toBe(doc.key);
  expect(second.result.current.compare).toBe(snapshot.key);
  expect(localStorage.getItem(workspaceLayoutKey('account:office'))).not.toContain('preview');
});
it('drops a compare pane that no longer points at a restored tab and rejects forged snapshots', () => {
  writeWorkspaceLayout('dangling', {
    tabs: [doc],
    active: doc.key,
    full: false,
    compare: 'snapshot:ghost:v9'
  });
  expect(readWorkspaceLayout('dangling')?.compare).toBeNull();
  localStorage.setItem(
    workspaceLayoutKey('forged'),
    JSON.stringify({
      version: 1,
      tabs: [
        // A snapshot without a verifiable digest is not a real revision pin.
        { ...snapshot, digest: 'not-hex' },
        { ...snapshot, key: 'snapshot:report:v3', version: 0 }
      ],
      active: null,
      full: false,
      compare: snapshot.key
    })
  );
  const restored = readWorkspaceLayout('forged');
  expect(restored?.tabs).toEqual([]);
  expect(restored?.compare).toBeNull();
});
it('validates corrupt caches, deduplicates keys, and never persists previews or unknown properties', () => {
  localStorage.setItem(workspaceLayoutKey('broken'), '{');
  expect(readWorkspaceLayout('broken')).toBeUndefined();
  localStorage.setItem(
    workspaceLayoutKey('broken'),
    JSON.stringify({
      version: 1,
      tabs: [null, doc, doc, { key: 'x', kind: 'unknown', title: 'x' }],
      active: 'missing',
      ratio: 2
    })
  );
  expect(readWorkspaceLayout('broken')).toEqual({
    tabs: [doc],
    active: doc.key,
    full: false,
    ratio: undefined,
    compare: null
  });
  const entry = {
    id: 'a',
    kind: 'attachment' as const,
    name: 'a.html',
    mediaType: 'text/html',
    sizeBytes: 2,
    version: null,
    updatedAt: '',
    preview: 'private body'
  };
  writeWorkspaceLayout('safe', {
    tabs: [{ key: 'attachment:a', kind: 'file', title: 'a.html', entry }],
    active: null,
    full: false
  });
  expect(localStorage.getItem(workspaceLayoutKey('safe'))).not.toContain('private body');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  expect(() =>
    writeWorkspaceLayout('safe', { tabs: [doc], active: doc.key, full: false })
  ).not.toThrow();
});
