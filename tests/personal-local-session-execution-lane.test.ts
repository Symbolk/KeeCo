import type { InjectOptions } from 'fastify';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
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
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'session-lane-test'
    });
    const auth = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `keeco_session=${bootstrap.login.token}`
    };
    return { runtime, auth, tenantId: bootstrap.tenantId, directory };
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
    const deadline = Date.now() + 10_000;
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

  it('grows the lane on a fresh host: typed accept-time model refusal, never the twin', async () => {
    // NO account exists at boot — the deferral is the only way this host can
    // ever answer a session submit with anything but the twin's refusal.
    const { runtime, auth } = await boot({ admissionRuns: true, hostKey: memoryVault() });
    const submissionToken = await draftToken(runtime, auth);

    const refused = await submitInput(runtime, auth, submissionToken, 'First turn on a fresh host');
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
  });

  it('keeps the A1 twin honest on hosts without the run ledger', async () => {
    const { runtime, auth } = await boot({ hostKey: memoryVault() });
    const submissionToken = await draftToken(runtime, auth);
    const refused = await submitInput(runtime, auth, submissionToken, 'A1 host turn');
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.message).toBe('capability_unavailable:execution');
  });

  it('drives a full turn and immediately recovers an accepted input after host restart', async () => {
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
      name: { zh: 'Wire Lane Model' },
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
        async () =>
          (
            await restarted.runtime.context.personalLocalSessions.admission.getInput(
              scope,
              sessionId,
              interrupted.inputId
            )
          )?.status,
        { timeout: 10_000 }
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
  });
});
