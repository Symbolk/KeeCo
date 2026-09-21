import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CollaborationArtifactContinuation,
  type ArtifactVersionStep
} from './collaborationArtifactContinuation';

afterEach(cleanup);

const versions: ArtifactVersionStep[] = [
  {
    version: 3,
    committedAt: '2026-09-01T09:00:00Z',
    sourceMatterId: 'matter-release',
    sourceMatterTitle: '版本发布',
    current: false
  },
  {
    version: 4,
    committedAt: '2026-09-08T09:00:00Z',
    sourceMatterId: 'matter-release',
    sourceMatterTitle: '版本发布',
    current: true
  }
];

describe('CollaborationArtifactContinuation', () => {
  it('keeps one document identity across v3→v4 with source matter attribution', () => {
    render(
      <CollaborationArtifactContinuation
        documentId="doc-release-notes"
        documentName="产品发布说明"
        versions={versions}
      />
    );
    const section = screen.getByLabelText('成果延续');
    expect(section.textContent).toContain('产品发布说明');
    expect(section.textContent).toContain('doc-release-notes');
    expect(section.textContent).toContain('当前 v4');
    expect(section.textContent).toContain('来自事项「版本发布」');
    expect(screen.getByText('v3')).toBeTruthy();
    expect(screen.getByText('v4').closest('li')?.dataset.current).toBe('true');
  });

  it('continues editing from the current version, not a stale base', () => {
    const onContinueEdit = vi.fn();
    render(
      <CollaborationArtifactContinuation
        documentId="doc-release-notes"
        documentName="产品发布说明"
        versions={versions}
        onContinueEdit={onContinueEdit}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /继续编辑/ }));
    expect(onContinueEdit).toHaveBeenCalledWith(4);
  });

  it('surfaces a stale-base conflict explicitly instead of silent overwrite', () => {
    const onCompare = vi.fn();
    render(
      <CollaborationArtifactContinuation
        documentId="doc-release-notes"
        documentName="产品发布说明"
        versions={versions}
        baseVersion={3}
        onCompare={onCompare}
      />
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('v3');
    expect(alert.textContent).toContain('v4');
    expect(alert.textContent).toContain('不会自动覆盖');
    fireEvent.click(screen.getByRole('button', { name: /比较版本/ }));
    expect(onCompare).toHaveBeenCalledWith(3, 4);
  });

  it('offers comparison across the version chain when multiple versions exist', () => {
    const onCompare = vi.fn();
    const { rerender } = render(
      <CollaborationArtifactContinuation
        documentId="d"
        documentName="n"
        versions={versions}
        onCompare={onCompare}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /比较版本/ }));
    expect(onCompare).toHaveBeenCalledWith(3, 4);
    rerender(
      <CollaborationArtifactContinuation
        documentId="d"
        documentName="n"
        versions={[versions[1]!]}
        onCompare={onCompare}
      />
    );
    expect(screen.queryByRole('button', { name: /比较版本/ })).toBeNull();
  });
});
