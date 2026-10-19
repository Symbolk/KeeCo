import { createServer } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import type { CreateDelegationInput } from '@keeco/session';
import {
  startPersonalLocal,
  createHostDelegationDirectory,
  type PersonalLocalRuntime
} from '../apps/api/src/local-entry.js';
import type { DelegationTargetDirectory } from '../apps/api/src/delegation-transport.js';

/**
 * 03b trusted outbound credentials (user inspection 2026-10-18) — WRITTEN,
 * NOT RUN; A05 executes it in the unified isolated verification phase.
 *
 * The credential-less composition choice ("the target's fail-closed judge
 * decides") was an internal software gap, not an external blocker: a default
 * real remote delegation had NO credential to present and would be
 * authentication-refused. This suite closes the observable lane with TWO
 * REAL HOSTS over a real socket — no stub transport, no injected fetch
 * short-circuit on the judging side:
 *
 * (a) REAL ENROLLMENT: the target issues a pairing invitation through its
 *     real route; the initiator consumes it with a locally generated key
 *     through the real consume route; the enrollment facts (target origin,
 *     tenant, key) then ride the initiator's composed lane.
 * (b) REAL JUDGING: the initiator's delegation order crosses real HTTP with
 *     `Authorization: Bearer <enrolled key>`; the target's deviceSubjects
 *     judge (the sole authority) resolves the credential to its owner and
 *     ALLOWS; the order lands durably (`received`) on the target. A wrong
 *     key is denied typed 403 by the same judge — the acceptance in (b) is
 *     credential-gated, never an open door.
 * (c) LOCAL REFUSAL BEFORE WIRE: an unusable enrollment refuses with the
 *     typed `delegation_credential_unavailable` without any bytes leaving —
 *     proven by pointing the endpoint at a port nothing listens on: if the
 *     transport asked the network first, the outcome would be
 *     'unreachable'/pending_admission instead of the typed rejection.
 *
 * Also pins the freeze-exception #2 regression this lane exposed: the
 * initiator's payload ALWAYS carries the `materials` key (A04's frozen
 * inbox type); the contracts payload schema without it rejected every real
 * order with 400 INVALID_REQUEST — invisible to stub-fetch tests, caught
 * here by the first real cross-host order.
 *
 * Honest scope: the enrollment SOURCE in these tests is an in-memory record
 * over the REAL consume facts — the durable per-target enrollment store
 * (persistence/rotation/revocation twin) is A02's requested slice; when it
 * lands it slots into the same `delegationInitiator.credentials` option this
 * suite exercises, with zero transport changes.
 */

const PEER_SCOPE = 'device:peer-target-1';

type Enrollment = { baseUrl: string; tenantId: string; deviceKey: string };
type ProviderAnswer = { kind: 'ok'; deviceKey: string } | { kind: 'unavailable'; reason: string };

describe('trusted outbound delegation credentials (two real hosts)', () => {
  const runtimes: PersonalLocalRuntime[] = [];
  const directories: string[] = [];

  afterAll(async () => {
    for (const runtime of runtimes) await runtime.close().catch(() => undefined);
    for (const dir of directories) await rm(dir, { recursive: true, force: true });
  });

  const bootHost = async (options: Parameters<typeof startPersonalLocal>[1] = {}) => {
    const dir = await mkdtemp(join(tmpdir(), 'keeco-ocred-'));
    directories.push(dir);
    await writeFile(
      join(dir, 'local.yaml'),
      [
        'logging:',
        '  level: silent',
        'identity:',
        '  mode: local-default',
        '  localOrigin: http://127.0.0.1',
        'personal:',
        `  dataRoot: ${join(dir, 'data')}`,
        ''
      ].join('\n'),
      'utf8'
    );
    const config = await loadConfig(join(dir, 'local.yaml'));
    const socket = createServer();
    await new Promise<void>((resolve) => socket.listen(0, '127.0.0.1', resolve));
    const port = (socket.address() as { port: number }).port;
    await new Promise<void>((resolve) => socket.close(() => resolve()));
    config.server.port = port;
    config.identity.localOrigin = `http://127.0.0.1:${port}`;
    const runtime = await startPersonalLocal(config, options);
    runtimes.push(runtime);
    return runtime;
  };

  /** startPersonalLocal always binds a loopback listener — the real origin. */
  const originOf = (runtime: PersonalLocalRuntime): string => {
    const address = runtime.app.server.address();
    if (typeof address !== 'object' || address === null)
      throw new Error('personal-local host is not listening');
    return `http://127.0.0.1:${address.port}`;
  };

  const input = (delegationId: string): CreateDelegationInput => ({
    delegationId,
    parentRunId: 'run_ocred_parent',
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

  /**
   * The injected directory the initiator composes: resolves per dispatch
   * over the mutable enrollment record — the same live-per-call contract
   * the host-level enrollment store will satisfy.
   */
  const wiredDirectory = (enrollment: Enrollment, providerAnswer?: ProviderAnswer) =>
    ({
      resolve: async (targetScope: string) => {
        if (targetScope !== PEER_SCOPE) return null;
        return {
          baseUrl: enrollment.baseUrl,
          tenantId: enrollment.tenantId,
          credential: {
            credential: async () =>
              providerAnswer ?? { kind: 'ok' as const, deviceKey: enrollment.deviceKey }
          }
        };
      }
    }) satisfies DelegationTargetDirectory;

  it('enrolls at a real target and delegates with the credential the judge accepts', async () => {
    // ---- Target host: real SQLite, real listener, real transport routes.
    const target = await bootHost({ admissionRuns: true });
    const targetOrigin = originOf(target);
    const targetBootstrap = await target.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'outbound-credential-target'
    });
    const targetTenantId = targetBootstrap.tenantId;

    // ---- Real pairing: issue (owner cookie) → consume (self-generated key).
    const invitationResponse = await fetch(
      `${targetOrigin}/api/v1/connectors/devices/pairing/invitations`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: targetOrigin,
          cookie: `keeco_session=${targetBootstrap.login.token}`
        },
        body: JSON.stringify({ purpose: 'device-connect' })
      }
    );
    expect(invitationResponse.status).toBe(200);
    const invitation = (await invitationResponse.json()) as { code: string };
    expect(typeof invitation.code).toBe('string');

    const deviceKey = randomBytes(24).toString('hex');
    const consumeResponse = await fetch(
      `${targetOrigin}/api/v1/connectors/devices/pairing/consume`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: targetOrigin },
        body: JSON.stringify({
          code: invitation.code,
          deviceKey,
          metadata: { ip: '127.0.0.1', userAgent: 'outbound-credential-initiator' }
        })
      }
    );
    expect(consumeResponse.status).toBe(200);
    const consumed = (await consumeResponse.json()) as {
      accountId: string;
      deviceId: string;
      generation: number;
    };
    expect(typeof consumed.deviceId).toBe('string');
    expect(consumed.generation).toBeGreaterThan(0);

    // ---- Initiator host: the composed lane over the enrollment facts. The
    // observing fetchImpl delegates to the REAL fetch — it records, never
    // short-circuits; the judging side is untouched.
    const wire: Array<{
      url: string;
      authorization: string | null;
      status: number;
      body: unknown;
    }> = [];
    const observingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await fetch(input, init);
      const headers = init?.headers as Headers | undefined;
      wire.push({
        url: String(input),
        authorization: headers?.get?.('authorization') ?? null,
        status: response.status,
        body: await response
          .clone()
          .json()
          .catch(() => null)
      });
      return response;
    }) as typeof fetch;

    const initiator = await bootHost({
      admissionRuns: true,
      delegationInitiator: {
        directory: wiredDirectory({ baseUrl: targetOrigin, tenantId: targetTenantId, deviceKey }),
        fetchImpl: observingFetch
      }
    });
    const initiatorBootstrap = await initiator.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'outbound-credential-initiator'
    });

    if (!initiator.delegationInitiator) throw new Error('Missing delegation initiator port');
    const resolved = await initiator.delegationInitiator();
    if (!resolved) throw new Error('initiator unresolved after bootstrap — lane test cannot run');
    const outcome = await resolved.initiator.delegate(
      { tenantId: initiatorBootstrap.tenantId },
      'sess_ocred_1',
      input('del_ocred_1'),
      PEER_SCOPE,
      { hardDeadline: Date.now() + 120_000, budgetReference: null }
    );

    // 'received' on a real 200 = durably held by the target, judged by its
    // deviceSubjects. (An unreachable target also yields pending_admission —
    // which is exactly why the wire record below is part of the stake: only
    // a real answered request produces it.)
    expect(outcome).toMatchObject({ status: 'dispatched', orderKey: 'delegation:del_ocred_1' });
    expect(wire).toHaveLength(1);
    expect(wire[0]!.url).toBe(`${targetOrigin}/api/v1/delegation-orders`);
    expect(wire[0]!.authorization).toBe(`Bearer ${deviceKey}`);
    expect(wire[0]!.status).toBe(200);
    const answer = wire[0]!.body as { kind?: string; receipt?: { state?: string } };
    expect(answer.receipt?.state).toBe('accepted');
  });

  it('denies a wrong key typed at the real judge — the acceptance is gated, never open', async () => {
    const target = await bootHost({ admissionRuns: true });
    const targetOrigin = originOf(target);
    const targetBootstrap = await target.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'outbound-credential-target'
    });

    // Never enrolled anywhere: the target's judge must refuse it — and the
    // typed 403 must surface through the initiator lane, not be swallowed.
    const initiator = await bootHost({
      admissionRuns: true,
      delegationInitiator: {
        directory: wiredDirectory({
          baseUrl: targetOrigin,
          tenantId: targetBootstrap.tenantId,
          deviceKey: 'never-enrolled-key-4f1c'
        })
      }
    });
    const initiatorBootstrap = await initiator.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'outbound-credential-initiator'
    });
    if (!initiator.delegationInitiator) throw new Error('Missing delegation initiator port');
    const resolved = await initiator.delegationInitiator();
    if (!resolved) throw new Error('initiator unresolved after bootstrap — lane test cannot run');
    await expect(
      resolved.initiator.delegate(
        { tenantId: initiatorBootstrap.tenantId },
        'sess_ocred_2',
        input('del_ocred_2'),
        PEER_SCOPE,
        { hardDeadline: Date.now() + 120_000, budgetReference: null }
      )
    ).rejects.toMatchObject({
      status: 403,
      code: 'delegation_principal_denied'
    });
  });

  it('refuses an unusable enrollment locally, before any bytes leave', async () => {
    // Port 9 (discard) — nothing listens there. If the transport consulted
    // the network first, the outcome would be fetch-level 'unreachable'
    // (delegate answers pending_admission); the typed local refusal proves
    // the credential is asked BEFORE the wire.
    const initiator = await bootHost({
      admissionRuns: true,
      delegationInitiator: {
        directory: wiredDirectory(
          { baseUrl: 'http://127.0.0.1:9', tenantId: 'tenant-any', deviceKey: 'unused' },
          { kind: 'unavailable', reason: 'enrollment rotated out locally' }
        )
      }
    });
    const initiatorBootstrap = await initiator.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'outbound-credential-initiator'
    });
    if (!initiator.delegationInitiator) throw new Error('Missing delegation initiator port');
    const resolved = await initiator.delegationInitiator();
    if (!resolved) throw new Error('initiator unresolved after bootstrap — lane test cannot run');
    await expect(
      resolved.initiator.delegate(
        { tenantId: initiatorBootstrap.tenantId },
        'sess_ocred_3',
        input('del_ocred_3'),
        PEER_SCOPE,
        { hardDeadline: Date.now() + 120_000, budgetReference: null }
      )
    ).rejects.toMatchObject({ code: 'delegation_credential_unavailable' });
  });
});

describe('createHostDelegationDirectory credential mapping (unit)', () => {
  const endpoints = {
    endpointOf: async (deviceId: string) =>
      deviceId === 'dev-1'
        ? { baseUrl: 'http://peer-origin', learnedAt: 1, source: 'pairing' as const }
        : null
  };
  const resolveTenant = async () => 'tenant-a';

  it('attaches the source answer live per call on routed device endpoints', async () => {
    let answer: { kind: 'ok'; deviceKey: string } | { kind: 'unavailable'; reason: string } | null =
      { kind: 'ok', deviceKey: 'k-live' };
    const directory = createHostDelegationDirectory({
      endpoints,
      resolveTenant,
      credentials: { credentialFor: async () => answer }
    });
    const endpoint = await directory.resolve('device:dev-1');
    if (!endpoint?.credential) throw new Error('credential provider missing on routed endpoint');
    expect(endpoint.baseUrl).toBe('http://peer-origin');
    expect(endpoint.tenantId).toBe('tenant-a');
    expect(await endpoint.credential.credential()).toEqual({ kind: 'ok', deviceKey: 'k-live' });
    // LIVE per call: a rotation between calls is visible on the next ask.
    answer = { kind: 'ok', deviceKey: 'k-rotated' };
    expect(await endpoint.credential.credential()).toEqual({ kind: 'ok', deviceKey: 'k-rotated' });
    answer = { kind: 'unavailable', reason: 'revoked at target' };
    expect(await endpoint.credential.credential()).toEqual({
      kind: 'unavailable',
      reason: 'revoked at target'
    });
  });

  it('maps "no enrollment known" to the typed local refusal, never a keyless request', async () => {
    const directory = createHostDelegationDirectory({
      endpoints,
      resolveTenant,
      credentials: { credentialFor: async () => null }
    });
    const endpoint = await directory.resolve('device:dev-1');
    if (!endpoint?.credential) throw new Error('credential provider missing on routed endpoint');
    expect(await endpoint.credential.credential()).toEqual({
      kind: 'unavailable',
      reason: 'no outbound enrollment toward this target'
    });
  });

  it('keeps the credential-less composition when no source is composed', async () => {
    const directory = createHostDelegationDirectory({ endpoints, resolveTenant });
    const device = await directory.resolve('device:dev-1');
    expect(device?.credential).toBeUndefined();
    const cloud = await createHostDelegationDirectory({
      endpoints,
      resolveTenant,
      cloudOrigin: 'https://cloud.example'
    }).resolve('cloud:tenant-9');
    expect(cloud?.credential).toBeUndefined();
    expect(cloud?.baseUrl).toBe('https://cloud.example');
    expect(cloud?.tenantId).toBe('tenant-9');
  });

  it('carries the credential on cloud scopes too when a source knows them', async () => {
    const directory = createHostDelegationDirectory({
      endpoints,
      resolveTenant,
      cloudOrigin: 'https://cloud.example',
      credentials: {
        credentialFor: async (scope) =>
          scope === 'cloud:tenant-9' ? { kind: 'ok', deviceKey: 'cloud-key' } : null
      }
    });
    const cloud = await directory.resolve('cloud:tenant-9');
    if (!cloud?.credential) throw new Error('credential provider missing on cloud endpoint');
    expect(await cloud.credential.credential()).toEqual({ kind: 'ok', deviceKey: 'cloud-key' });
  });

  // ---- A04 ruling (b) on the executionScope vocabulary (interfaces §10
  // eighth batch addendum): outbound enrollment (tenant-matched) > config
  // cloudOrigin > null. The scope stays `cloud:<tenantId>` — enrollment
  // changes arrival and authentication, never the scope's identity.
  it('prefers a tenant-matched enrollment baseUrl over static config', async () => {
    const directory = createHostDelegationDirectory({
      endpoints,
      resolveTenant,
      cloudOrigin: 'https://cloud.example',
      enrollmentEndpoints: {
        endpointFor: async (scope) =>
          scope === 'cloud:tenant-9'
            ? { baseUrl: 'https://enrolled-cloud.example', tenantId: 'tenant-9' }
            : null
      }
    });
    const cloud = await directory.resolve('cloud:tenant-9');
    expect(cloud?.baseUrl).toBe('https://enrolled-cloud.example');
    expect(cloud?.tenantId).toBe('tenant-9');
  });

  it('falls to config when the enrollment tenant mismatches, never cross-tenant', async () => {
    const directory = createHostDelegationDirectory({
      endpoints,
      resolveTenant,
      cloudOrigin: 'https://cloud.example',
      enrollmentEndpoints: {
        // An enrollment held under ANOTHER tenant is not this scope's
        // enrollment — routing must not borrow it (cross-tenant endpoint or
        // credential), it falls to the configured origin.
        endpointFor: async () => ({ baseUrl: 'https://other.example', tenantId: 'tenant-other' })
      }
    });
    const cloud = await directory.resolve('cloud:tenant-9');
    expect(cloud?.baseUrl).toBe('https://cloud.example');
    expect(cloud?.tenantId).toBe('tenant-9');
  });

  it('stays unrouted when neither a tenant-matched enrollment nor config exists', async () => {
    const directory = createHostDelegationDirectory({
      endpoints,
      resolveTenant,
      enrollmentEndpoints: { endpointFor: async () => null }
    });
    expect(await directory.resolve('cloud:tenant-9')).toBeNull();
  });
});
