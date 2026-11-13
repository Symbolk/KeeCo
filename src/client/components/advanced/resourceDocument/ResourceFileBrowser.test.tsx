import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ResourceFileBrowser } from './ResourceFileBrowser';

afterEach(cleanup);
const files = [
  { path: 'README.md', title: '插件说明' },
  { path: 'skills/research/references/README.md' },
  { path: 'skills/writing/README.md' }
];
it('opens selected ancestors and keeps files with the same basename distinct', () => {
  const select = vi.fn();
  render(
    <ResourceFileBrowser
      files={files}
      selectedPath="skills/research/references/README.md"
      onSelect={select}
    >
      正文
    </ResourceFileBrowser>
  );
  expect(screen.queryByText('插件说明')).toBeNull();
  expect(screen.getByText('research')).toBeTruthy();
  expect(screen.getByText('references')).toBeTruthy();
  expect(
    screen
      .getByText('research')
      .closest('[role="treeitem"]')
      ?.querySelector('[data-file-format="folder-open"]')
  ).toBeTruthy();
  expect(
    screen
      .getByText('writing')
      .closest('[role="treeitem"]')
      ?.querySelector('[data-file-format="folder"]')
  ).toBeTruthy();
  const selected = screen
    .getAllByRole('treeitem')
    .find((node) => node.getAttribute('aria-selected') === 'true');
  expect(selected?.querySelector('.resource-file-title')?.getAttribute('title')).toBe(
    'skills/research/references/README.md'
  );
  fireEvent.click(screen.getByText('writing'));
  expect(
    screen
      .getByText('writing')
      .closest('[role="treeitem"]')
      ?.querySelector('[data-file-format="folder-open"]')
  ).toBeTruthy();
  fireEvent.click(
    screen
      .getAllByText('README.md')
      .find((node) => node.parentElement?.title === 'skills/writing/README.md')!
  );
  expect(select).toHaveBeenCalledWith('skills/writing/README.md');
});
it('closes the mobile drawer after selecting a declared file', async () => {
  const select = vi.fn();
  render(
    <ResourceFileBrowser files={files} selectedPath="README.md" onSelect={select}>
      正文
    </ResourceFileBrowser>
  );
  fireEvent.click(screen.getByRole('button', { name: /文件目录/ }));
  const drawer = screen.getByRole('dialog');
  fireEvent.click(within(drawer).getByText('README.md'));
  expect(select).toHaveBeenCalledWith('README.md');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
