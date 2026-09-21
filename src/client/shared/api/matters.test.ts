import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mattersApi } from './endpoints';
import { clearSessionHint, markSessionAbsent, markSessionPresent } from './session';

const fetchMock = vi.fn();

describe('Matter API', () => {
  it('opens a matter conversation through one atomic command', async () => {
    const entry = {
      collaborationId: 'collaboration-1',
      matter: { matterId: 'matter-1' },
      created: false
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(entry), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    expect(await mattersApi.openCollaboration('matter-1')).toEqual(entry);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URL(url, 'http://localhost').pathname).toBe('/api/self/v1/matter/collaboration');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ matterId: 'matter-1' });
  });
  it('sends pagination and filters to the authorized Matter listing endpoint', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [], nextCursor: 'next' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    const result = await mattersApi.list({
      limit: 20,
      relationship: 'owned',
      state: 'blocked',
      keyword: '质量',
      cursor: 'page-one'
    });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://localhost');
    expect(url.pathname).toBe('/api/self/v1/matters');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: '20',
      relationship: 'owned',
      state: 'blocked',
      keyword: '质量',
      cursor: 'page-one'
    });
    expect(result.nextCursor).toBe('next');
  });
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

  it('reads the optional case context without changing collaboration state', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ collaborationId: 'collaboration-1', mode: 'free', matters: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await mattersApi.collaborationContext('collaboration-1');

    const [rawURL, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(rawURL, 'http://localhost');
    expect(url.pathname).toBe('/api/self/v1/collaboration-matter-context');
    expect(url.searchParams.get('collaborationId')).toBe('collaboration-1');
    expect(init.method).toBe('GET');
  });

  it('creates the case first and binds it through an independent command', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ matterId: 'matter-1', title: '质量异常' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            bindingId: 'binding-1',
            collaborationId: 'collaboration-1',
            matterId: 'matter-1'
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      );

    await mattersApi.create({ title: '质量异常', state: 'active' });
    await mattersApi.bindCollaboration({
      collaborationId: 'collaboration-1',
      matterId: 'matter-1'
    });

    const [createURL, createInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const [bindURL, bindInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(new URL(createURL, 'http://localhost').pathname).toBe('/api/self/v1/matters');
    expect(createInit.method).toBe('POST');
    expect(JSON.parse(String(createInit.body))).toEqual({ title: '质量异常', state: 'active' });
    expect(new URL(bindURL, 'http://localhost').pathname).toBe(
      '/api/self/v1/collaboration-matter-bindings'
    );
    expect(bindInit.method).toBe('POST');
    expect(JSON.parse(String(bindInit.body))).toEqual({
      collaborationId: 'collaboration-1',
      matterId: 'matter-1'
    });
  });

  it('removes only the relationship instead of deleting either resource', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          bindingId: 'binding-1',
          collaborationId: 'collaboration-1',
          matterId: 'matter-1'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await mattersApi.unbindCollaboration({
      collaborationId: 'collaboration-1',
      matterId: 'matter-1'
    });

    const [rawURL, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URL(rawURL, 'http://localhost').pathname).toBe(
      '/api/self/v1/collaboration-matter-bindings/remove'
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      collaborationId: 'collaboration-1',
      matterId: 'matter-1'
    });
  });

  it('pins an exact durable Goal checkpoint when creating a purpose binding', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          bindingId: 'goal-binding-1',
          matterId: 'matter-1',
          goalId: 'goal-1',
          revision: {
            goalRevision: {
              id: 'goal-1:revision:2',
              goalId: 'goal-1',
              revision: 2,
              digest: `sha256:${'a'.repeat(64)}`
            }
          }
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const command = {
      matterId: 'matter-1',
      goalId: 'goal-1',
      goalRunId: 'run-2',
      goalCheckpointVersion: 4,
      role: 'required' as const
    };

    await mattersApi.bindGoal(command);

    const [rawURL, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URL(rawURL, 'http://localhost').pathname).toBe('/api/self/v1/matter-goal-bindings');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(command);
  });
});
