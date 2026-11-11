import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setClientApp } from './clientApp';
import { runtimeExecutionsApi } from '@keeco/plugins/builtin/workflows/client/api/endpoints';
import { markSessionAbsent, markSessionPresent } from './session';

const fetchMock = vi.fn();

function logicalPath(value: unknown): string {
  const url = new URL(String(value), 'http://localhost');
  return `${url.pathname}${url.search}`;
}

describe('runtimeExecutionsApi', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setClientApp('admin');
  });

  afterEach(() => {
    fetchMock.mockReset();
    markSessionAbsent();
    vi.unstubAllGlobals();
  });

  it('cancels an execution with its latest optimistic-lock version', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'execution-1',
          status: 'cancelling',
          version: 8
        }),
        { status: 200 }
      )
    );

    await runtimeExecutionsApi.cancel('execution / 1', 7);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/runtime/v1/executions/cancel?executionID=execution+%2F+1');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ expectedVersion: 7 });
  });

  it('signals an event wait with deterministic evidence and optimistic-lock version', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'wait-1',
          executionId: 'execution-1',
          status: 'signalled',
          version: 4
        }),
        { status: 200 }
      )
    );

    await runtimeExecutionsApi.signal('execution / 1', {
      waitSubscriptionId: 'wait-1',
      signalKey: 'manual-signal:abc123',
      signalDigest: `sha256:${'a'.repeat(64)}`,
      expectedVersion: 3
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/runtime/v1/executions/signals?executionID=execution+%2F+1');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      waitSubscriptionId: 'wait-1',
      signalKey: 'manual-signal:abc123',
      signalDigest: `sha256:${'a'.repeat(64)}`,
      expectedVersion: 3
    });
  });

  it('reads exact unknown-effect evidence before submitting a final resolution', async () => {
    const digest = `sha256:${'c'.repeat(64)}`;
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          effectId: 'effect-1',
          effectKey: digest,
          status: 'unknown',
          version: 3,
          fenceToken: 17,
          requestDigest: digest,
          providerRef: 'provider-call-1',
          attemptNumber: 2,
          failureCode: 'provider_outcome_unknown'
        }),
        { status: 200 }
      )
    );

    await runtimeExecutionsApi.getUnknownEffectResolutionCandidate('execution / 1', 'effect / 1');

    let [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/runtime/v1/executions/effects/resolve?executionID=execution+%2F+1&effectID=effect+%2F+1'
    );
    expect(init.method).toBe('GET');

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ created: true, effect: {}, resolution: {} }), { status: 200 })
    );
    await runtimeExecutionsApi.resolveUnknownEffect('execution / 1', {
      effectKey: digest,
      resolutionKey: 'operator-resolution-1',
      outcome: 'confirmed_not_applied',
      expectedVersion: 3,
      expectedFenceToken: 17,
      expectedRequestDigest: digest,
      expectedProviderRef: 'provider-call-1',
      receiptRef: 'provider-audit/receipt-1',
      receiptDigest: digest,
      reason: 'provider confirmed no write'
    });

    [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/runtime/v1/executions/effects/resolve?executionID=execution+%2F+1'
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toMatchObject({
      effectKey: digest,
      expectedVersion: 3,
      expectedFenceToken: 17,
      expectedProviderRef: 'provider-call-1'
    });
  });

  it('submits an approval decision to the exact human task', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'human-task-1',
          executionId: 'execution-1',
          status: 'approved',
          version: 6
        }),
        { status: 200 }
      )
    );

    await runtimeExecutionsApi.decideHumanTask('human task / 1', {
      approved: true,
      decisionKey: 'human-decision:approve:abc123',
      decisionDigest: `sha256:${'b'.repeat(64)}`,
      expectedVersion: 5
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/runtime/v1/human-tasks/decisions?humanTaskID=human+task+%2F+1'
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      approved: true,
      decisionKey: 'human-decision:approve:abc123',
      decisionDigest: `sha256:${'b'.repeat(64)}`,
      expectedVersion: 5
    });
  });
});
