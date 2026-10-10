import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionChangesCard } from './SessionChangesCard';
import type { SessionItemView } from './types';

const office = vi.hoisted(() => ({
  officeFile: { name: '旅行计划.pptx', documentId: 'deck' },
  openOfficePreview: vi.fn()
}));
vi.mock('../../shared/agent/OfficePreview', () => ({ useOfficePreview: () => office }));
vi.mock('./ArtifactCard', () => ({
  ArtifactCard: ({
    item,
    onOpen
  }: {
    item: SessionItemView;
    onOpen: (id: string, version: string) => void;
  }) => {
    const payload = item.payload as { resourceId: string; versionRef: string };
    return (
      <button onClick={() => onOpen(payload.resourceId, payload.versionRef)}>旅行总结.pdf</button>
    );
  }
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const artifact = (version: string): SessionItemView => ({
  itemId: `file-${version}`,
  sessionId: 'session',
  kind: 'artifact_version',
  parentItemId: null,
  revision: 1,
  throughCursor: 'cursor',
  audience: 'members',
  payload: { resourceId: 'file', versionRef: version }
});
it('opens only the latest result even when an older event arrives later, without counts or versions', () => {
  const onOpen = vi.fn();
  render(
    <SessionChangesCard
      artifacts={[artifact('v2'), artifact('v1')]}
      onOpen={onOpen}
      onClose={vi.fn()}
      onOpenWorkingFile={vi.fn()}
    />
  );
  expect(screen.getAllByRole('button', { name: '旅行总结.pdf' })).toHaveLength(1);
  expect(screen.getByRole('region', { name: '文件变更' }).textContent).not.toMatch(
    /产物|版本|v[12]|个文件/
  );
  fireEvent.click(screen.getByRole('button', { name: '旅行总结.pdf' }));
  expect(onOpen).toHaveBeenCalledWith('file', 'v2');
});
it('returns to the working document and dismisses the card', () => {
  const onClose = vi.fn(),
    onOpenWorkingFile = vi.fn();
  render(
    <SessionChangesCard
      artifacts={[]}
      onOpen={vi.fn()}
      onClose={onClose}
      onOpenWorkingFile={onOpenWorkingFile}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '旅行计划.pptx' }));
  expect(office.openOfficePreview).toHaveBeenCalledWith(office.officeFile);
  expect(onOpenWorkingFile).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});
it('supports Escape to dismiss the card', () => {
  const onClose = vi.fn();
  render(
    <SessionChangesCard
      artifacts={[]}
      onOpen={vi.fn()}
      onClose={onClose}
      onOpenWorkingFile={vi.fn()}
    />
  );
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
});
