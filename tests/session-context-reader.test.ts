import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { SessionStore } from '@keeco/session';
import type { CallCorrelationRecord } from '@keeco/harness';
import { PgSessionModelMessages } from '@keeco/execution-plane';

function fixture() {
  let text = 'version one';
  const query = vi.fn(async (sql: string, args: unknown[]) => {
    if (sql.startsWith('SELECT id FROM agent_runs'))
      return {
        rows:
          args[1] === 'tenant' &&
          args[2] === 'session' &&
          Array.isArray(args[0]) &&
          args[0].includes('run')
            ? [{ id: 'run' }]
            : []
      };
    return {
      rows: [
        ...Array.from({ length: 40 }, (_, i) => ({
          id: `m${i}`,
          kind: 'model',
          status: 'succeeded',
          result: { content: text },
          error: null,
          input: {}
        })),
        {
          id: 'tool',
          kind: 'tool',
          status: 'succeeded',
          capabilityId: 'web.fetch',
          result: { content: 'tool evidence' },
          error: null,
          updatedAt: new Date(0),
          input: { toolCallId: 'actual-id', rawArguments: '{"url":"https://example.com"}' }
        }
      ]
    };
  });
  const loadCorrelations = vi.fn(async (): Promise<readonly CallCorrelationRecord[]> => []);
  const messages = new PgSessionModelMessages(
    queryPool(query),
    { loadCorrelations },
    {} as SessionStore
  );
  return {
    messages,
    query,
    loadCorrelations,
    update: () => {
      text = 'version two';
    }
  };
}
function queryPool(query: unknown): Pool {
  return { query } as Pool;
}

describe('context reads scoped to one snapshot', () => {
  it('loads a Run once for many messages and tools, including concurrent callers', async () => {
    const h = fixture(),
      reader = h.messages.createContextReader('tenant', 'session');
    const values = await Promise.all(
      Array.from({ length: 40 }, (_, i) => reader.getMessage('run', `m${i}`))
    );
    expect(values).toEqual(Array(40).fill('version one'));
    expect(await reader.getCall('run', 'tool')).toMatchObject({
      invocation: { id: 'actual-id', name: 'web.fetch', arguments: '{"url":"https://example.com"}' }
    });
    expect(h.query).toHaveBeenCalledTimes(2);
    expect(h.loadCorrelations).toHaveBeenCalledTimes(1);
  });

  it('bounds receipt reads to requested Run/call pairs, including an explicitly empty selection', async () => {
    const h = fixture();
    const reader = h.messages.createContextReader('tenant', 'session', [
      { runId: 'run', callId: 'tool' }
    ]);
    expect(await reader.getCall('run', 'tool')).toMatchObject({ tool: 'web.fetch' });
    expect(await reader.getMessage('run', 'm0')).toBeNull();
    expect(await reader.getCall('other', 'tool')).toBeNull();
    expect(h.query).toHaveBeenCalledTimes(2);
    expect(h.query.mock.calls[1]![0]).toContain('AND id = ANY($2::text[])');
    expect(h.query.mock.calls[1]![1]).toEqual(['run', ['tool']]);
    expect(h.loadCorrelations).toHaveBeenCalledWith('run', ['tool']);
    expect(
      await h.messages.createContextReader('tenant', 'session', []).getCall('run', 'tool')
    ).toBeNull();
    expect(h.query).toHaveBeenCalledTimes(2);
  });

  it('does not retain a cached receipt or authorization between snapshots', async () => {
    const h = fixture();
    expect(await h.messages.createContextReader('tenant', 'session').getMessage('run', 'm0')).toBe(
      'version one'
    );
    h.update();
    expect(await h.messages.createContextReader('tenant', 'session').getMessage('run', 'm0')).toBe(
      'version two'
    );
    expect(h.loadCorrelations).toHaveBeenCalledTimes(2);
    expect(
      await h.messages.createContextReader('other', 'session').getMessage('run', 'm0')
    ).toBeNull();
    expect(
      await h.messages.createContextReader('tenant', 'other-session').getCall('run', 'tool')
    ).toBeNull();
    expect(
      await h.messages.createContextReader('tenant', 'session').getCall('child', 'tool')
    ).toBeNull();
    expect(h.loadCorrelations).toHaveBeenCalledTimes(2);
  });

  it('never falls back to old success when a fenced correlation is unfinished', async () => {
    const h = fixture();
    h.loadCorrelations.mockResolvedValue([
      {
        runId: 'run',
        callId: 'tool',
        attemptId: 'new',
        kind: 'tool',
        providerOrTool: 'web.fetch',
        dispatchState: 'in-flight'
      }
    ]);
    expect(
      await h.messages.createContextReader('tenant', 'session').getCall('run', 'tool')
    ).toBeNull();
  });
});
