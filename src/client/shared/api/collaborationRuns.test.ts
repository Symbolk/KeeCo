import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  collaborationRunsApi,
  collaborationsApi
} from '@keeco/plugins/builtin/sessions/client/api/endpoints';
import { clearSessionHint, markSessionAbsent, markSessionPresent } from './session';

const fetchMock = vi.fn();

describe('Collaboration Run activity history API', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
  });

  afterEach(() => {
    fetchMock.mockReset();
    markSessionAbsent();
    clearSessionHint();
    vi.unstubAllGlobals();
  });

  it('starts before the opaque compaction cursor and continues by event sequence', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ activities: [], nextBefore: 41, hasMore: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      )
    );

    await collaborationRunsApi.activities('collaboration-1', 'run-1', {
      beforeActivityId: 'activity-public-floor',
      limit: 50
    });
    await collaborationRunsApi.activities('collaboration-1', 'run-1', {
      before: 41,
      limit: 50
    });

    const first = new URL(String(fetchMock.mock.calls[0]![0]), 'http://localhost');
    expect(first.pathname).toBe('/api/self/v1/collaboration-activities');
    expect(first.searchParams.get('collaborationId')).toBe('collaboration-1');
    expect(first.searchParams.get('runId')).toBe('run-1');
    expect(first.searchParams.get('beforeActivityId')).toBe('activity-public-floor');
    expect(first.searchParams.has('before')).toBe(false);

    const second = new URL(String(fetchMock.mock.calls[1]![0]), 'http://localhost');
    expect(second.searchParams.get('before')).toBe('41');
    expect(second.searchParams.has('beforeActivityId')).toBe(false);
  });

  it('removes a collaborator by stable identity using a POST command', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          collaborator: { status: 'removed' },
          event: { type: 'collaborator.removed' }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const command = {
      collaborationId: 'collaboration-1',
      principalType: 'agent' as const,
      principalId: 'agent-1'
    };
    const result = await collaborationsApi.removeCollaborator(command);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URL(url, 'http://localhost').pathname).toBe('/api/self/v1/collaborators/remove');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(command);
    expect(result.collaborator.status).toBe('removed');
  });

  it('joins a collaboration invite using a POST command', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          collaborator: { status: 'active' },
          event: { type: 'collaborator.joined' }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const result = await collaborationsApi.joinCollaborator({ collaborationId: 'collaboration-1' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URL(url, 'http://localhost').pathname).toBe('/api/self/v1/collaborators/join');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ collaborationId: 'collaboration-1' });
    expect(result.collaborator.status).toBe('active');
  });

  it('pages collaboration history with an updatedAt cursor', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [], hasMore: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    await collaborationRunsApi.list(20, undefined, {
      afterUpdatedAt: '2026-08-29T10:00:00Z',
      afterId: 'collaboration-1'
    });
    const url = new URL(String(fetchMock.mock.calls[0]![0]), 'http://localhost');
    expect(url.pathname).toBe('/api/self/v1/collaboration-runs');
    expect(url.searchParams.get('afterUpdatedAt')).toBe('2026-08-29T10:00:00Z');
    expect(url.searchParams.get('afterId')).toBe('collaboration-1');
  });

  it('deletes a settled collaboration through the owner-scoped command endpoint', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ collaborationId: 'collaboration-1', status: 'deleted' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    const result = await collaborationRunsApi.delete('collaboration-1');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URL(url, 'http://localhost').pathname).toBe(
      '/api/self/v1/collaboration-runs/delete'
    );
    expect(new URL(url, 'http://localhost').searchParams.get('collaborationId')).toBe(
      'collaboration-1'
    );
    expect(init.method).toBe('POST');
    expect(result).toEqual({ collaborationId: 'collaboration-1', status: 'deleted' });
  });
});
