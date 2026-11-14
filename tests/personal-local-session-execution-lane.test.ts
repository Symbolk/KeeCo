import type { InjectOptions } from 'fastify';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { deferred } from './helpers/resource-deferred.js';
import { loadConfig } from '@keeco/config';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import {
  startPersonalLocal,
  type LocalHostKeyChannel,
  type PersonalLocalRuntime
} from '../apps/api/src/local-entry.js';

/**
 * A04 request 15 — the A2 session execution lane through the REAL entry
 * (2026-10-18). WRITTEN, NOT RUN; A05 executes it in the unified isolated
 * verification phase.
 *
 * Three stakes, one per seam of the three-file composition:
 * (a) FRESH-HOST GROWTH: the AgentRunService the session port wraps
 *     materializes only after first bootstrap, while the routes mount once
 *     at boot — the mounted port is a deferral that builds the real port on
 *     the first authenticated call. Proven by booting with NO account,
 *     bootstrapping through the owner's localDefault, then submitting: the
 *     answer is the composed resolver's own typed refusal
 *     (`model_unavailable` — empty catalog), never the unavailable twin's
 *     `capability_unavailable:execution` and never the pre-lane wall's
 *     `missing_execution_binding`. A refused preflight leaves the draft
 *     usable (S02): the submission token still polls `pending`.
 * (b) A1 UNCHANGED: a host without the run ledger keeps the honest twin —
 *     the lane composition touched nothing on the A1 default.
 * (c) FULL TURN: with a seeded catalog + sealed credential, one accepted
 *     session input is claimed by the session loop (SessionAdvance +
 *     SessionScheduler as the pump's schedule phase), submitted as a run,
 *     dispatched over the REAL wire (the in-process provider server must
 *     actually see the request with the vault-resolved credential — a
 *     success without the call would be an echo leak), and the run settles
 *     `succeeded` in the ledger.
 */

const WIRE_KEY = 'wire-key-lane-9c2f';

const memoryVault = (): LocalHostKeyChannel => {
  const key = randomBytes(32);
  return {
    id: 'test-memory-vault',
    state: async () => 'available',
    current: async () => ({ keyId: 'test-key-1', key: new Uint8Array(key) }),
    historical: async () => null,
    close: async () => {}
  };
};

describe('A2 session execution lane (personal-local, A04 request 15)', () => {
  const servers: Server[] = [];
  const runtimes: PersonalLocalRuntime[] = [];
  const directories: string[] = [];

  afterAll(async () => {
    for (const server of servers)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const runtime of runtimes) await runtime.close().catch(() => undefined);
    for (const directory of directories) await rm(directory, { recursive: true, force: true });
  });

  /** Fresh host per case: its own directory (own SQLite owner), own config. */
  const boot = async (options: Parameters<typeof startPersonalLocal>[1]) => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-session-lane-'));
    directories.push(directory);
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
    const config = await loadConfig(join(directory, 'local.yaml'));
    const runtime = await startPersonalLocal(config, options);
    runtimes.push(runtime);
    const bootstrap = await runtime.owners.bootstrap({
      ip: '127.0.0.1',
      userAgent: 'session-lane-test'
    });
    const auth = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `keeco_session=${bootstrap.token}`
    };
    return { runtime, auth, tenantId: bootstrap.owner.tenantId, directory };
  };

  const draftToken = async (
    runtime: PersonalLocalRuntime,
    auth: NonNullable<InjectOptions['headers']>
  ) => {
    const created = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/session-drafts',
      headers: auth
    });
    expect(created.statusCode).toBe(201);
    return created.json().submissionToken as string;
  };

  const submitInput = async (
    runtime: PersonalLocalRuntime,
    auth: NonNullable<InjectOptions['headers']>,
    submissionToken: string,
    text: string
  ) =>
    runtime.app.inject({
      method: 'POST',
      url: '/api/v1/session-inputs',
      headers: auth,
      payload: { submissionToken, kind: 'advance', text }
    });

  /** Bounded poll for the session's main run to settle (same settle vocabulary). */
  const settleMainRun = async (
    runtime: PersonalLocalRuntime,
    auth: NonNullable<InjectOptions['headers']>,
    sessionId: string
  ) => {
    // Windows first-boot mounts the plugin harness during the first turn and
    // can take tens of seconds; keep the poll bounded but not machine-tight.
    const deadline = Date.now() + 60_000;
    for (;;) {
      const detail = await runtime.app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}`,
        headers: auth
      });
      expect(detail.statusCode).toBe(200);
      const mainRunId = detail.json().session.mainRunId as string | null;
      if (mainRunId !== null) {
        const run = await runtime.runs!.store.getRun(mainRunId);
        if (
          run &&
          (run.status === 'succeeded' || run.status === 'failed' || run.status === 'canceled')
        )
          return { mainRunId, run };
      }
      if (Date.now() > deadline)
        throw new Error(`session main run did not settle (mainRunId=${mainRunId})`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  it(
    'grows the lane on a fresh host: typed accept-time model refusal, never the twin',
    { timeout: 120_000 },
    async () => {
      // NO account exists at boot — the deferral is the only way this host can
      // ever answer a session submit with anything but the twin's refusal.
      const { runtime, auth } = await boot({ admissionRuns: true, hostKey: memoryVault() });
      const submissionToken = await draftToken(runtime, auth);

      const refused = await submitInput(
        runtime,
        auth,
        submissionToken,
        'First turn on a fresh host'
      );
      expect(refused.statusCode).toBe(422);
      // The composed resolver's own vocabulary discriminates all three worlds:
      // 'model_unavailable' (real port + resolver, empty catalog) vs
      // 'capability_unavailable:execution' (A1 twin) vs 'missing_execution_binding'
      // (the pre-lane resolver-less wall).
      expect(refused.json().error.code).toBe('model_admission_refused');
      expect(refused.json().error.message).toBe('model_unavailable');

      // S02: a refused preflight consumes nothing — the draft stays usable.
      const status = await runtime.app.inject({
        method: 'GET',
        url: `/api/v1/session-submissions/${submissionToken}`,
        headers: auth
      });
      expect(status.statusCode).toBe(200);
      expect(status.json().status).toBe('pending');
    }
  );

  it(
    'reads and creates Sessions on a fresh data-only host and refuses execution',
    { timeout: 120_000 },
    async () => {
      const { runtime, auth } = await boot({ hostKey: memoryVault() });
      expect(runtime.runs).toBeUndefined();
      const db = runtime.runtime.context.sqliteDatabase;
      const absent = () =>
        db.query(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('agent_runs','account_capability_settings')"
        );
      expect((await absent()).rows).toEqual([]);
      const created = await runtime.app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: auth,
        payload: { commandKey: 'data-only-create', title: 'Local session data' }
      });
      expect(created.statusCode, created.body).toBe(201);
      const detail = await runtime.app.inject({
        url: `/api/v1/sessions/${created.json().sessionId}`,
        headers: auth
      });
      expect(detail.statusCode, detail.body).toBe(200);
      expect(detail.json().session.title).toBe('Local session data');
      const submissionToken = await draftToken(runtime, auth);
      const refused = await submitInput(runtime, auth, submissionToken, 'A1 host turn');
      expect(refused.statusCode, refused.body).toBe(422);
      expect(refused.json().error.message).toBe('capability_unavailable:execution');
      expect((await absent()).rows).toEqual([]);
    }
  );

  it(
    'retains the original owner read and send denials across data-only and executable restart',
    { timeout: 240_000 },
    async () => {
      const hostKey = memoryVault();
      const first = await boot({ admissionRuns: true, hostKey });
      const { auth, directory } = first;
      let runtime = first.runtime;
      const get = (url: string) => runtime.app.inject({ url, headers: auth });
      const policyOwner = (await runtime.owners.current())!;
      const installation = (
        await runtime.pluginPlatform!.service.listInstallations({
          tenantId: policyOwner.tenantId,
          subjectId: policyOwner.userId,
          subjectKind: 'user'
        })
      ).find((row) => row.revision.packageKey === '@keeco/bundle-sessions')!.installation;
      const settings = `/api/v1/plugins/installations/${installation.id}/permissions`;
      const setMode = async (id: string, mode: 'deny' | 'allow') => {
        const { capabilities } = (await get(settings)).json();
        const row = capabilities.find((c: { id: string }) => c.id === id);
        const result = await runtime.app.inject({
          method: 'POST',
          url: settings + '/mode',
          headers: auth,
          payload: {
            capability: id,
            mode,
            revision: row.settingsRevision,
            definitionDigest: row.definitionDigest
          }
        });
        expect(result.statusCode, result.body).toBe(200);
      };
      const restart = async (admissionRuns: boolean) => {
        await runtime.close();
        runtime = await startPersonalLocal(await loadConfig(join(directory, 'local.yaml')), {
          hostKey,
          admissionRuns
        });
        runtimes.push(runtime);
      };
      const submissionToken = await draftToken(runtime, auth);
      await setMode('sessions.read', 'deny');
      await setMode('sessions.send', 'deny');
      for (const executable of [false, true]) {
        await restart(executable);
        const listing = await get('/api/v1/sessions');
        expect(listing.statusCode, listing.body).toBe(403);
        expect(listing.json().error.code).toBe('session_application_denied');
        const input = await submitInput(runtime, auth, submissionToken, 'Retained deny');
        expect(input.statusCode, input.body).toBe(403);
        expect(input.json().error.code).toBe('session_application_denied');
      }
      await setMode('sessions.read', 'allow');
      await setMode('sessions.send', 'allow');
      await setMode('sessions.create', 'allow');
      expect((await get('/api/v1/sessions')).statusCode).toBe(200);
      const allowed = await submitInput(
        runtime,
        auth,
        submissionToken,
        'Authorized but no configured model'
      );
      expect(allowed.statusCode, allowed.body).toBe(422);
      expect(allowed.json().error.message).toBe('model_unavailable');
      await restart(false);
      const dataOnly = await submitInput(
        runtime,
        auth,
        submissionToken,
        'Authorized data-only host'
      );
      expect(dataOnly.statusCode, dataOnly.body).toBe(422);
      expect(dataOnly.json().error.message).toBe('capability_unavailable:execution');

      // Let the preflight and actual write guard read the original allow, then
      // revoke its exact row before the Session store reaches its transaction.
      const db = runtime.runtime.context.sqliteDatabase;
      const owner = (await runtime.owners.current())!;
      const enlisting = deferred<void>(),
        release = deferred<void>();
      const originalGuard = db.withCommitGuard.bind(db);
      let checks = 0;
      const guard = vi.spyOn(db, 'withCommitGuard').mockImplementation((guards, task) =>
        originalGuard(guards, async () => {
          if (guards.some((g) => g.params?.includes('sessions.create')) && ++checks === 2) {
            enlisting.resolve();
            await release.promise;
          }
          return task();
        })
      );
      try {
        const pending = runtime.app
          .inject({
            method: 'POST',
            url: '/api/v1/sessions',
            headers: auth,
            payload: { commandKey: 'data-only-race', title: 'Refused after revoke' }
          })
          .then((r) => r);
        await Promise.race([
          enlisting.promise,
          pending.then((r) => {
            throw new Error('write guard missing: ' + r.statusCode);
          })
        ]);
        const changed = await db.query(
          "UPDATE account_capability_settings SET mode='deny',enabled=0,revision=revision+1 WHERE owner_id=? AND executor_key=? AND capability='sessions.create' AND mode='allow'",
          [owner.ownerId, `application:${installation.id}`]
        );
        expect(changed.changes).toBe(1);
        release.resolve();
        const result = await pending;
        expect(result.statusCode, result.body).toBe(403);
        expect(result.json().error.code).toBe('session_application_denied');
        expect(
          (await db.query('SELECT id FROM sessions WHERE title=?', ['Refused after revoke'])).rows
        ).toEqual([]);
      } finally {
        release.resolve();
        guard.mockRestore();
      }

      // Missing settings after a completed migration is a storage outage, never fresh defaults.
      await db.query('ALTER TABLE account_capability_settings RENAME TO retained_policy_fixture');
      try {
        const damaged = await get('/api/v1/sessions');
        expect(damaged.statusCode, damaged.body).toBe(503);
        expect(damaged.json().error.code).toBe('session_application_unavailable');
      } finally {
        await db.query('ALTER TABLE retained_policy_fixture RENAME TO account_capability_settings');
      }
    }
  );

  it(
    'drives a full turn and immediately recovers an accepted input after host restart',
    { timeout: 300_000 },
    async () => {
      // The provider endpoint this stake owns: records every request it sees
      // (same dual-mode wire shape as the model-binding stake).
      const seen: Array<{ authorization: string | undefined; stream: boolean }> = [];
      const server = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { stream?: boolean };
          seen.push({ authorization: request.headers.authorization, stream: body.stream === true });
          if (body.stream === true) {
            response.writeHead(200, { 'content-type': 'text/event-stream' });
            response.write(
              `data: ${JSON.stringify({
                id: 'chatcmpl-lane',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'wire-upstream-lane',
                choices: [
                  {
                    index: 0,
                    delta: { role: 'assistant', content: 'lane answer 11' },
                    finish_reason: null
                  }
                ]
              })}\n\n`
            );
            response.write(
              `data: ${JSON.stringify({
                id: 'chatcmpl-lane',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'wire-upstream-lane',
                choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
              })}\n\n`
            );
            response.end('data: [DONE]\n\n');
            return;
          }
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(
            JSON.stringify({
              id: 'chatcmpl-lane',
              object: 'chat.completion',
              created: 1,
              model: 'wire-upstream-lane',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'lane answer 11' },
                  finish_reason: 'stop'
                }
              ],
              usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
            })
          );
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      servers.push(server);
      const address = server.address();
      if (typeof address !== 'object' || address === null)
        throw new Error('wire server failed to bind');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const hostKey = memoryVault();
      const { runtime, auth, tenantId, directory } = await boot({ admissionRuns: true, hostKey });

      // Seed the host's OWN catalog over the SAME owner database the
      // composition mounted — the credential sealed through the SAME vault the
      // host booted with (the box round trip is the only plaintext moment).
      const catalog = runtime.runtime.context.personalLocalModelCatalog.catalog;
      const box = await runtime.secrets!.box();
      const sealed = new ProviderCredentialResolver(box).seal(WIRE_KEY);
      const provider = await catalog.createProvider({
        id: 'prov-wire-lane',
        tenantId,
        providerKey: 'wire-openai-lane',
        name: 'Wire Lane Provider',
        baseUrl,
        credentialRef: sealed,
        rpmLimit: null,
        tpmLimit: null,
        spendLimitMicros: null,
        status: 'active',
        ownerUserId: null
      });
      expect(provider.outcome).toBe('created');
      const model = await catalog.createModel({
        id: 'mdl-wire-lane',
        tenantId,
        providerId: 'prov-wire-lane',
        ownerUserId: null,
        modelId: 'wire-lane-1',
        legacyModelIds: [],
        upstreamModelId: 'wire-upstream-lane',
        upstreamModelName: null,
        baseModelName: null,
        name: 'Wire Lane Model',
        modelVendor: null,
        modelTypes: ['chat'],
        modelFeatures: [],
        protocolCapabilities: null,
        webSearchEnabled: false,
        contextLength: null,
        maxOutputTokens: null,
        modelSource: null,
        pricing: null,
        status: 'enabled'
      });
      expect(model.outcome).toBe('created');
      const route = await catalog.createManualRoute({
        tenantId,
        modelCatalogId: 'mdl-wire-lane',
        providerId: 'prov-wire-lane',
        upstreamModelId: 'wire-upstream-lane',
        priority: 100,
        weight: 100,
        complianceTags: [],
        protocolCapabilities: null,
        protocol: 'openai.chat',
        status: 'enabled'
      });
      expect(route.outcome).toBe('created');

      const submissionToken = await draftToken(runtime, auth);
      const accepted = await submitInput(
        runtime,
        auth,
        submissionToken,
        'Reply with the lane number.'
      );
      expect(accepted.statusCode).toBeLessThan(300);
      expect(accepted.json().status).toBe('accepted');
      const sessionId = accepted.json().sessionId as string;

      // The session loop claims the queued input (kick fired at accept), submits
      // the run, and its same single-flight pass dispatches the model intent.
      const { run } = await settleMainRun(runtime, auth, sessionId);
      // The success is only legal because the wire server answered: no call,
      // no success — an echo path cannot fake this pair of assertions.
      expect(run.status).toBe('succeeded');
      expect(seen.length).toBeGreaterThanOrEqual(1);
      expect(seen[0]!.authorization).toBe(`Bearer ${WIRE_KEY}`);

      // Crash boundary: persist the next input without submitting its run.
      // The fresh owner must resume it well before the normal 30-second grace.
      const sessions = runtime.runtime.context.personalLocalSessions;
      const scope = { tenantId };
      const savedSession = await sessions.store.getSession(scope, sessionId);
      if (!savedSession) throw new Error('session missing');
      const previous = await sessions.admission.getInput(scope, sessionId, accepted.json().inputId);
      if (!previous) throw new Error('original admission missing');
      const interrupted = await sessions.admission.accept({
        tenantId,
        workspaceId: savedSession.workspaceId,
        actor: {
          type: previous.actorType,
          id: previous.actorId,
          authorityCeiling: previous.authorityCeiling
        },
        submissionToken: await draftToken(runtime, auth),
        payloadDigest: 'isolated-restart-delivery',
        sessionId,
        kind: 'advance',
        content: 'Reply after the host restarts.',
        now: new Date()
      });
      expect(interrupted.outcome).toBe('accepted');
      if (interrupted.outcome !== 'accepted') throw new Error('interrupted input not accepted');
      await runtime.close();
      runtimes.splice(runtimes.indexOf(runtime), 1);
      const restarted = await startPersonalLocal(await loadConfig(join(directory, 'local.yaml')), {
        admissionRuns: true,
        hostKey
      });
      runtimes.push(restarted);
      await expect
        .poll(
          async () => {
            const input = await restarted.runtime.context.personalLocalSessions.admission.getInput(
              scope,
              sessionId,
              interrupted.inputId
            );
            if (input?.status === 'rejected')
              throw new Error(`Session input rejected: ${input.blockedReason}`);
            return input?.status;
          },
          { timeout: 60_000 }
        )
        .toBe('processed');
      // Automatic title completion is a separate non-streaming model call.
      // Recovery must not duplicate either of the two conversation turns.
      expect(seen.filter((request) => request.stream)).toHaveLength(2);
      const inputs = await restarted.runtime.context.personalLocalSessions.admission.listInputs(
        scope,
        sessionId
      );
      expect(inputs).toHaveLength(2);
    }
  );
});
