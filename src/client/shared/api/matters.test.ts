import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mattersApi } from '@keeco/plugins/builtin/work-management/client/api/endpoints';
import { clearSessionHint, markSessionAbsent, markSessionPresent } from './session';

const fetchMock = vi.fn();

describe('Matter API', () => {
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
});
