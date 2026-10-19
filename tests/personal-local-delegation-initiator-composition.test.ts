import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import type { CreateDelegationInput } from '@keeco/session';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

/**
 * Initiator composition root (A04 request 13 second half, user 03:53
 * priority 1) — WRITTEN, NOT RUN; A05 executes it in the unified isolated
 * verification phase.
 *
 * What this suite pins is the COMPOSITION, not A04's initiator semantics
 * (those live in the delegation-initiator suites): that the local entry
 * composes `RemoteDelegationInitiator` over the same outbox the target
 * block owns, resolves its scope LAZILY from the singleton actor (null
 * before first bootstrap — never a placeholder scope), routes through the
 * injected directory per dispatch (absent ⇒ unrouted 'unreachable' with
 * the durable facts intact), and that a wired directory reaches the wire
 * with the per-call Bearer credential (the first-half transport behavior
 * at the composition level).
 */

describe('delegation initiator composition root (local entry)', () => {
  let directory: string;
  const runtimes: PersonalLocalRuntime[] = [];

  afterEach(async () => {
    for (const runtime of runtimes.splice(0)) await runtime.close().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-initiator-root-'));
    await writeFile(
      join(directory, 'local.yaml'),
      [
        'logging:',
        '  level: silent',
        'identity:',
        '  mode: local-default',
        '  localOrigin: http://127.0.0.1',
        'personal:',
        `  dataRoot: ${join(directory, 'data')}`,
        ''
      ].join('\n'),
      'utf8'
    );
  });

  const boot = async (
    options: Parameters<typeof startPersonalLocal>[1] = {}
  ): Promise<PersonalLocalRuntime> => {
    while (runtimes.length) await runtimes.pop()!.close();
    const config = await loadConfig(join(directory, 'local.yaml'));
    const runtime = await startPersonalLocal(config, options);
    runtimes.push(runtime);
    return runtime;
  };

  const input = (delegationId: string): CreateDelegationInput => ({
    delegationId,
    parentRunId: 'run_composition_parent',
    kind: 'task',
    taskPrompt: 'summarize the quarterly report',
    resultSchema: {
      type: 'object',
      required: ['summary'],
      properties: { summary: { type: 'string' } }
    },
    context: { taskPrompt: 'summarize the quarterly report', inputs: { doc: 'a.txt' } },
    recoveryCapability: null,
    depth: 1,
    resourceKeys: [],
    waitFor: [],
    createdByType: 'human',
    createdById: 'user-owner',
    authorityCeiling: null,
    now: new Date()
  });

  it('answers null before first bootstrap — no tenant, no initiator, no placeholder scope', async () => {
    const runtime = await boot({ admissionRuns: true });
    expect(runtime.delegationInitiator).toBeDefined();
    await expect(runtime.delegationInitiator!()).resolves.toBeNull();
  });

  it('resolves the lazy singleton from the bootstrap tenant and memoizes it', async () => {
    const runtime = await boot({ admissionRuns: true });
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'initiator-composition-test'
    });
    const first = await runtime.delegationInitiator!();
    expect(first).not.toBeNull();
    expect(first!.initiatorScope).toBe(`local:${bootstrap.tenantId}`);
    expect(first!.tenantId).toBe(bootstrap.tenantId);
    // Lazy memoization: the SAME handle answers every later call — one
    // initiator per host, never re-composed per dispatch.
    const second = await runtime.delegationInitiator!();
    expect(second).toBe(first);
  });

  it('delegates durably into an unrouted target — pending_admission, facts intact, view joins them', async () => {
    // No delegationInitiator option ⇒ the empty directory: every target
    // answers 'unreachable'. The durable-first order (delegation row +
    // outbox row BEFORE the wire) must survive that — R01 reconcile's
    // exact retry state, surfaced through the read view like any order.
    const runtime = await boot({ admissionRuns: true });
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'initiator-composition-test'
    });
    const { initiator, tenantId } = (await runtime.delegationInitiator!())!;
    const outcome = await initiator.delegate(
      { tenantId },
      'sess_composition_1',
      input('del_root_1'),
      'cloud:tenant-9',
      { hardDeadline: Date.now() + 120_000, budgetReference: null }
    );
    expect(outcome).toEqual({ status: 'pending_admission', orderKey: 'delegation:del_root_1' });

    // The outbox row landed durably — the read view joins it back (this is
    // the same wire face A05's client renders; bare inject with the
    // bootstrap cookie like the composition suites).
    const response = await runtime.app.inject({
      method: 'GET',
      url: '/api/v1/delegations',
      headers: {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: `keeco_session=${bootstrap.login.token}`
      }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { delegations: Array<Record<string, unknown>> };
    const row = body.delegations.find((entry) => entry['delegationId'] === 'del_root_1');
    expect(row).toBeDefined();
    expect(row!['orderKey']).toBe('delegation:del_root_1');
    expect(row!['targetScope']).toBe('cloud:tenant-9');
  });

  it('reaches a wired target through the injected directory with the per-call Bearer credential', async () => {
    const seen: Array<{
      url: string;
      authorization: string | null;
      body: Record<string, unknown>;
    }> = [];
    // The directory is consulted PER DISPATCH, so the endpoint it answers
    // may depend on facts that appear after composition — here the
    // bootstrap tenant, which the transport is scoped to (the
    // scope-mismatch guard itself is the transport suite's own case).
    let wiredTenantId = '';
    const runtime = await boot({
      admissionRuns: true,
      delegationInitiator: {
        directory: {
          resolve: async () => ({
            baseUrl: 'http://deleg-target.example',
            tenantId: wiredTenantId,
            credential: {
              credential: async () => ({ kind: 'ok' as const, deviceKey: 'dev-key-live' })
            }
          })
        },
        fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const headers = init?.headers as Headers | undefined;
          seen.push({
            url: String(input),
            authorization: headers?.get?.('authorization') ?? null,
            body: JSON.parse(String(init?.body)) as Record<string, unknown>
          });
          return {
            ok: true,
            json: async () => ({
              kind: 'created',
              receipt: {
                orderKey: 'delegation:del_root_2',
                state: 'received',
                runId: null,
                rejectReason: null,
                resultDigest: null,
                resultRetainedUntil: null
              }
            })
          } as unknown as Response;
        }) as typeof fetch
      }
    });
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'initiator-composition-test'
    });
    wiredTenantId = bootstrap.tenantId;
    const { initiator, tenantId } = (await runtime.delegationInitiator!())!;
    const outcome = await initiator.delegate(
      { tenantId },
      'sess_composition_2',
      input('del_root_2'),
      'cloud:tenant-9',
      { hardDeadline: Date.now() + 120_000, budgetReference: null }
    );
    // 'received' ⇒ durably held, not yet admitted — reconcile polls; the
    // composition check is the WIRE fact, not the target's verdict.
    expect(outcome).toEqual({ status: 'pending_admission', orderKey: 'delegation:del_root_2' });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('http://deleg-target.example/api/v1/delegation-orders');
    expect(seen[0]!.authorization).toBe('Bearer dev-key-live');
    expect(seen[0]!.body['protocolVersion']).toBe(1);
    expect(seen[0]!.body['tenantId']).toBe(bootstrap.tenantId);
  });
});
