import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalFoldersProvider } from './LocalFolders';
import { MaterialsNavigation } from './MaterialsNavigation';
import { MemoryRouter } from 'react-router-dom';
import { LocalFilesBrowser } from './LocalFilesBrowser';
import type { DesktopLocalFiles } from '@keeco/contracts';

vi.mock('@keeco/shared/auth/useSignedIn', () => ({ useSignedIn: () => true }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(host: DesktopLocalFiles) {
  vi.stubGlobal('keecoHost', {
    version: 1,
    getStatus: vi.fn(),
    onStatus: vi.fn(),
    localFiles: host
  });
  return render(
    <MemoryRouter>
      <LocalFoldersProvider host={host}>
        <MaterialsNavigation current="local" />
        <LocalFilesBrowser />
      </LocalFoldersProvider>
    </MemoryRouter>
  );
}

it('previews host-authorized bytes without launching an application or importing a document', async () => {
  const host: DesktopLocalFiles = {
    choose: vi.fn(async () => ({ token: 'preview-folder', name: 'Docs', trusted: false })),
    list: vi.fn(async () => [{ name: 'notes.txt', kind: 'document' as const }]),
    read: vi.fn(async () => ({
      bytes: new TextEncoder().encode('local original'),
      sizeBytes: 14,
      modifiedAt: '2026-11-22T00:00:00Z'
    })),
    open: vi.fn(),
    setTrust: vi.fn(),
    close: vi.fn(async () => {})
  };
  show(host);
  fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
  fireEvent.click(await screen.findByRole('button', { name: 'notes.txt' }));
  await screen.findByText('local original');
  expect(host.read).toHaveBeenCalledWith('preview-folder', ['notes.txt']);
  expect(host.open).not.toHaveBeenCalled();
});

it('keeps the current directory on picker cancellation and releases its handle when leaving', async () => {
  const root = { token: 'test-handle', name: 'Example', trusted: false };
  const host = {
    choose: vi
      .fn<DesktopLocalFiles['choose']>()
      .mockResolvedValueOnce(root)
      .mockResolvedValue(null),
    list: vi
      .fn<DesktopLocalFiles['list']>()
      .mockResolvedValueOnce([{ name: 'Notes', kind: 'directory' }])
      .mockResolvedValue([{ name: 'plan.txt', kind: 'document' }]),
    setTrust: vi.fn<DesktopLocalFiles['setTrust']>().mockResolvedValue({ ...root, trusted: true }),
    open: vi.fn<DesktopLocalFiles['open']>().mockResolvedValue('opened'),
    close: vi.fn<DesktopLocalFiles['close']>().mockResolvedValue(undefined)
  };
  const ui = show(host);
  fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Notes' }));
  expect(await screen.findByRole('button', { name: 'plan.txt' })).toBeTruthy();
  expect(host.list).toHaveBeenLastCalledWith(root.token, ['Notes']);
  fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: '信任此文件夹' }) as HTMLButtonElement).disabled
    ).toBe(false)
  );
  fireEvent.click(screen.getByRole('button', { name: '信任此文件夹' }));
  expect(await screen.findByRole('button', { name: '撤销信任' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'plan.txt' }));
  expect(await screen.findByText('已用默认应用打开文件。')).toBeTruthy();
  expect(host.open).toHaveBeenCalledWith(root.token, ['Notes', 'plan.txt']);
  ui.unmount();
  expect(host.close).toHaveBeenCalledWith(root.token);
  expect(JSON.stringify(sessionStorage)).not.toContain(root.token);
});

it('shows the centered primary action, switches original roots at their last location and folds roots covered by a drive', async () => {
  const a = { token: 'a', name: 'Design', volumeId: 'disk', trusted: false };
  const b = { token: 'b', name: 'Notes', volumeId: 'disk', trusted: false };
  const drive = { token: 'c', name: 'C:\\', volumeId: 'disk', isVolumeRoot: true, trusted: false };
  const host = {
    choose: vi
      .fn<DesktopLocalFiles['choose']>()
      .mockResolvedValueOnce(a)
      .mockResolvedValueOnce(b)
      .mockResolvedValueOnce(a)
      .mockResolvedValueOnce(drive),
    list: vi.fn<DesktopLocalFiles['list']>(async (token, parts) =>
      token === 'a' && !parts.length
        ? [{ name: 'Drafts', kind: 'directory' }]
        : [{ name: token + '-file.txt', kind: 'document' }]
    ),
    open: vi.fn<DesktopLocalFiles['open']>(),
    setTrust: vi.fn<DesktopLocalFiles['setTrust']>(),
    close: vi.fn<DesktopLocalFiles['close']>().mockResolvedValue(undefined)
  };
  const ui = show(host);
  const choose = () => fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
  const rail = () => within(screen.getByRole('list', { name: '已打开的文件夹' }));
  const primary = screen.getByRole('button', { name: '打开文件夹' });
  expect(primary.closest('.content-state--fill')).toBeTruthy();
  expect(primary.className).toContain('variant-solid');
  choose();
  fireEvent.click(await screen.findByRole('button', { name: 'Drafts' }));
  await screen.findByRole('button', { name: 'a-file.txt' });
  choose();
  await screen.findByRole('button', { name: 'b-file.txt' });
  fireEvent.click(rail().getByRole('button', { name: 'Design' }));
  await screen.findByRole('button', { name: 'a-file.txt' });
  expect(host.list).toHaveBeenLastCalledWith(a.token, ['Drafts']);
  choose();
  await waitFor(() => expect(host.choose).toHaveBeenCalledTimes(3));
  expect(rail().getAllByRole('button')).toHaveLength(2);
  choose();
  await screen.findByRole('button', { name: 'c-file.txt' });
  expect(screen.queryByRole('list', { name: '已打开的文件夹' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '关闭文件夹 C:\\' }));
  await screen.findByRole('button', { name: 'b-file.txt' });
  expect(rail().getAllByRole('button')).toHaveLength(2);
  ui.unmount();
  expect(host.close.mock.calls.map(([token]) => token).sort()).toEqual(['a', 'b', 'c']);
});

it('loads the next native page on demand', async () => {
  const cursor = { snapshot: 'one', offset: 200 };
  const host: DesktopLocalFiles = {
    choose: async () => ({ token: 'folder', name: 'Docs', trusted: false }),
    list: vi.fn(),
    listPage: vi
      .fn<NonNullable<DesktopLocalFiles['listPage']>>()
      .mockResolvedValueOnce({ entries: [{ name: 'first.txt', kind: 'file' }], next: cursor })
      .mockResolvedValueOnce({ entries: [{ name: 'next.txt', kind: 'file' }], next: null }),
    open: vi.fn(),
    setTrust: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined)
  };
  show(host);
  fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
  fireEvent.click(await screen.findByRole('button', { name: '加载更多' }));
  expect(await screen.findByRole('button', { name: 'next.txt' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'first.txt' })).toBeTruthy();
  expect(host.listPage).toHaveBeenLastCalledWith('folder', [], cursor);
  expect(host.list).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull();
});

it('creates a folder from the tree in the chosen parent while the list stays at the root', async () => {
  const host: DesktopLocalFiles = {
    choose: async () => ({ token: 'chosen', name: 'Docs', trusted: true }),
    list: async (_, parts) => (parts.length ? [] : [{ name: 'Notes', kind: 'directory' }]),
    createFolder: vi.fn().mockResolvedValue(true),
    revealFolder: vi.fn(),
    open: vi.fn(),
    setTrust: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined)
  };
  show(host);
  fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
  const tree = await screen.findByRole('tree', { name: 'Docs' });
  fireEvent.contextMenu(await within(tree).findByRole('treeitem', { name: 'Notes' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '新建文件夹' }));
  const modal = await screen.findByRole('dialog');
  expect(modal.textContent).toContain('Docs / Notes');
  fireEvent.change(within(modal).getByRole('textbox'), { target: { value: 'Drafts' } });
  fireEvent.click(within(modal).getByRole('button', { name: '创建' }));
  await waitFor(() =>
    expect(host.createFolder).toHaveBeenCalledExactlyOnceWith('chosen', ['Notes'], 'Drafts')
  );
});

it('returns from a nested tree preview to the original listing with the file still selected', async () => {
  const host: DesktopLocalFiles = {
    choose: async () => ({ token: 'picked', name: 'Docs', trusted: false }),
    list: async (_, parts) =>
      parts.length
        ? [{ name: 'draft.txt', kind: 'document' }]
        : [
            { name: 'Notes', kind: 'directory' },
            { name: 'root.txt', kind: 'document' }
          ],
    read: vi.fn().mockResolvedValue({
      bytes: new TextEncoder().encode('nested draft'),
      sizeBytes: 12,
      modifiedAt: ''
    }),
    revealFolder: vi.fn(),
    open: vi.fn(),
    setTrust: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined)
  };
  show(host);
  fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
  const tree = await screen.findByRole('tree', { name: 'Docs' });
  fireEvent.click(await within(tree).findByText('Notes'));
  fireEvent.click(await within(tree).findByText('draft.txt'));
  await screen.findByText('nested draft');
  expect(host.read).toHaveBeenCalledWith('picked', ['Notes', 'draft.txt']);
  fireEvent.keyDown(screen.getByRole('region', { name: '预览' }), { key: 'Escape' });
  expect(await screen.findByRole('button', { name: 'draft.txt' })).toBeTruthy();
  expect(
    within(tree).getByRole('treeitem', { name: 'draft.txt' }).getAttribute('aria-selected')
  ).toBe('true');
});
