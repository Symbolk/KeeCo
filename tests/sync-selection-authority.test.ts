/**
 * R35 (N5 cloud selection authority — pure semantics).
 *
 * A01 ruling 2026-10-18 (`a01-ruling-a03-n5-ec06b.md` §二): the authority
 * stores exactly three states (no row / explicit / revoked), the supported
 * dimensions are pinned once here and consumed by storage, an empty write
 * payload is refused, effective change is a normalized-tuple equality, and a
 * stored row that cannot be decoded fails as `sync_selection_corrupt` instead
 * of widening the projection.
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase (A05).
 */
import { describe, expect, it } from 'vitest';
import {
  SYNC_SELECTION_SUPPORTED,
  SyncError,
  authorityStateFromRow,
  isSyncResourceKind,
  normalizeSelectionForKind,
  normalizedSelectionEquals,
  selectionFromNormalized,
  type SyncResourceKind,
  type SyncSelectionAuthorityRow
} from '@keeco/session';

const errorOf = (run: () => unknown): SyncError => {
  try {
    run();
  } catch (error) {
    if (error instanceof SyncError) return error;
    throw error;
  }
  throw new Error('expected the call to throw');
};

const row = (overrides: Partial<SyncSelectionAuthorityRow> = {}): SyncSelectionAuthorityRow => ({
  revision: 1,
  resource_ids: ['a'],
  workspace_ids: null,
  since: null,
  revoked_at: null,
  ...overrides
});

describe('SYNC_SELECTION_SUPPORTED', () => {
  it('pins the dimensions of all five kinds to their domain adapters', () => {
    expect(SYNC_SELECTION_SUPPORTED).toEqual({
      session: { resourceId: true, workspace: true },
      artifact: { resourceId: true, workspace: false },
      document: { resourceId: true, workspace: false },
      'model-config': { resourceId: true, workspace: false },
      memory: { resourceId: true, workspace: false }
    });
  });

  it('recognizes exactly the five kinds at runtime', () => {
    for (const kind of Object.keys(SYNC_SELECTION_SUPPORTED))
      expect(isSyncResourceKind(kind)).toBe(true);
    for (const other of ['sessions', 'Session', '', 42, null, undefined])
      expect(isSyncResourceKind(other)).toBe(false);
  });
});

describe('normalizeSelectionForKind', () => {
  it('accepts a workspace bound only for sessions', () => {
    const session = normalizeSelectionForKind('session', { workspaceIds: ['w-2', 'w-1', 'w-2'] });
    expect(session.workspaceIds).toEqual(['w-1', 'w-2']);
    expect(selectionFromNormalized(session)).toEqual({ workspaceIds: ['w-1', 'w-2'] });
  });

  it('remaps the adapter-level scope refusal to sync_selection_invalid (400)', () => {
    const error = errorOf(() => normalizeSelectionForKind('artifact', { workspaceIds: ['w-1'] }));
    expect(error.code).toBe('sync_selection_invalid');
    expect(error.status).toBe(400);
  });

  it('refuses an empty payload: default_all is expressed by revoking', () => {
    for (const selection of [{}, undefined])
      expect(errorOf(() => normalizeSelectionForKind('session', selection)).code).toBe(
        'sync_selection_invalid'
      );
  });

  it('keeps an explicitly empty allow-list distinct from default_all', () => {
    const none = normalizeSelectionForKind('session', { resourceIds: [] });
    expect(none.generation).not.toBeNull();
    expect(selectionFromNormalized(none)).toEqual({ resourceIds: [] });
  });

  it('treats a since-only selection as explicit', () => {
    const normalized = normalizeSelectionForKind('document', {
      since: '2026-10-01T08:00:00+08:00'
    });
    expect(normalized.resourceIds).toBeNull();
    expect(selectionFromNormalized(normalized)).toEqual({ since: '2026-10-01T00:00:00.000Z' });
  });

  it('refuses empty ids and an unknown kind', () => {
    expect(errorOf(() => normalizeSelectionForKind('session', { resourceIds: [''] })).code).toBe(
      'sync_selection_invalid'
    );
    expect(
      errorOf(() =>
        normalizeSelectionForKind('sessions' as SyncResourceKind, { resourceIds: ['a'] })
      ).code
    ).toBe('sync_selection_invalid');
  });
});

describe('normalizedSelectionEquals', () => {
  it('ignores ordering and duplicates but not content', () => {
    const left = normalizeSelectionForKind('session', { resourceIds: ['b', 'a', 'a'] });
    const right = normalizeSelectionForKind('session', { resourceIds: ['a', 'b'] });
    expect(normalizedSelectionEquals(left, right)).toBe(true);
    const wider = normalizeSelectionForKind('session', { resourceIds: ['a', 'b', 'c'] });
    expect(normalizedSelectionEquals(left, wider)).toBe(false);
  });

  it('distinguishes same ids under a different since or workspace bound', () => {
    const base = normalizeSelectionForKind('session', { resourceIds: ['a'] });
    const withSince = normalizeSelectionForKind('session', {
      resourceIds: ['a'],
      since: '2026-10-01T00:00:00.000Z'
    });
    const withWorkspace = normalizeSelectionForKind('session', {
      resourceIds: ['a'],
      workspaceIds: ['w-1']
    });
    expect(normalizedSelectionEquals(base, withSince)).toBe(false);
    expect(normalizedSelectionEquals(base, withWorkspace)).toBe(false);
  });
});

describe('authorityStateFromRow', () => {
  it('reads a live row as an explicit canonical selection', () => {
    const state = authorityStateFromRow(
      'session',
      row({
        revision: 7,
        resource_ids: ['b', 'a'],
        workspace_ids: ['w'],
        since: '2026-10-01T00:00:00.000Z'
      })
    );
    expect(state).toEqual({
      selection: {
        resourceIds: ['a', 'b'],
        workspaceIds: ['w'],
        since: '2026-10-01T00:00:00.000Z'
      },
      source: 'explicit',
      revision: 7
    });
  });

  it('reads a revoked row as default_all while keeping its revision visible', () => {
    for (const revokedAt of ['1700000000000', 1_700_000_000_000]) {
      const state = authorityStateFromRow('session', row({ revision: 4, revoked_at: revokedAt }));
      expect(state).toEqual({ selection: undefined, source: 'default_all', revision: 4 });
    }
  });

  it('accepts a Date column for since', () => {
    const state = authorityStateFromRow(
      'document',
      row({ resource_ids: null, since: new Date('2026-10-01T00:00:00.000Z') })
    );
    expect(state.selection).toEqual({ since: '2026-10-01T00:00:00.000Z' });
  });

  const corruptRows: Array<[string, SyncResourceKind, Partial<SyncSelectionAuthorityRow>]> = [
    ['a non-positive revision', 'session', { revision: 0 }],
    ['a non-array allow-list', 'session', { resource_ids: 'a' }],
    ['a non-string id', 'session', { resource_ids: [1] }],
    ['an empty id', 'session', { resource_ids: [''] }],
    ['a workspace bound on a kind that cannot express it', 'artifact', { workspace_ids: ['w'] }],
    ['an unparsable since', 'session', { since: 'not-an-instant' }],
    ['a live row with no selection (NONE is never stored)', 'session', { resource_ids: null }],
    ['a non-positive revoked_at', 'session', { revoked_at: '-5' }]
  ];

  it.each(corruptRows)('fails %s as sync_selection_corrupt (500)', (_label, kind, overrides) => {
    const error = errorOf(() => authorityStateFromRow(kind, row(overrides)));
    expect(error.code).toBe('sync_selection_corrupt');
    expect(error.status).toBe(500);
  });
});
