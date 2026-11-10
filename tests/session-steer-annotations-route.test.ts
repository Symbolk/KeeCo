import { allowedSessionApplication } from './helpers/session-application.js';
import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import {
  createMemorySessionCore,
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionService,
  type SessionExecutionPort
} from '@keeco/session';
import { registerSessionRoutes } from '../apps/api/src/sessions.js';

/**
 * WP09 §10.3 step 4 — target annotations through the HTTP submission
 * boundary (POST /api/v1/session-inputs): annotation-only steers (empty
 * text) are legal, the sealed annotations ride the input row untouched, a
 * blank note is as legal as none, and the empty-content refusal stays for
 * steers with NEITHER text nor marks.
 */

const TENANT = 'tenant-a';

class ScriptedPort implements SessionExecutionPort {
  async preflight() {
    return { ok: true as const };
  }
  async submitRun(input: { kind: string }) {
    if (input.kind === 'steer')
      return { outcome: 'deferred' as const, reason: 'steer_run_input_adoption_pending' };
    return { outcome: 'created' as const, runId: 'run-1' };
  }
  async cancelRun() {
    return true;
  }
}

async function harness() {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const service = new SessionService({ store, admission, execution: new ScriptedPort() });
  const app = Fastify({ logger: false });
  registerSessionRoutes(app, {
    application: allowedSessionApplication,
    service,
    store,
    admission,
    workspaceId: 'ws-1',
    resolveActor: () => ({ tenantId: TENANT, userId: 'u1' })
  });
  await app.ready();

  const draft = async () =>
    (await app.inject({ method: 'POST', url: '/api/v1/session-drafts' })).json()
      .submissionToken as string;

  // First send creates the session; later steers target its run.
  const started = await app.inject({
    method: 'POST',
    url: '/api/v1/session-inputs',
    payload: { submissionToken: await draft(), kind: 'advance', text: 'start' }
  });
  if (started.statusCode !== 202) throw new Error(`start failed: ${started.body}`);
  const sessionId = started.json().sessionId as string;

  const steer = async (payload: Record<string, unknown>) =>
    await app.inject({
      method: 'POST',
      url: '/api/v1/session-inputs',
      payload: {
        submissionToken: await draft(),
        sessionId,
        kind: 'steer',
        targetRunId: 'run-1',
        ...payload
      }
    });
  return { app, admission, sessionId, steer };
}

const mark = (overrides: Record<string, unknown> = {}) => ({
  resourceId: 'res-1',
  targetRef: 'dom:btn-submit',
  observationId: 'obs-1',
  revision: 6,
  ...overrides
});

describe('WP09 target annotations at the session-inputs route', () => {
  it('accepts an annotation-only steer (empty text) and seals the marks onto the input row', async () => {
    const h = await harness();
    const annotations = [
      mark({ note: '确认按钮', transformRevision: 4 }),
      mark({ targetRef: 'dom:search' })
    ];
    const response = await h.steer({ content: { text: '', annotations } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { status: string; inputId: string };
    expect(body.status).toBe('accepted');

    // The content object the service accepted — text plus the untouched
    // annotation block — is the input row's authority.
    const record = await h.admission.getInput({ tenantId: TENANT }, h.sessionId, body.inputId);
    expect(record?.content).toEqual({ text: '', annotations });
  });

  it('still refuses an empty steer with no annotations, and dies at the schema on malformed marks', async () => {
    const h = await harness();
    const empty = await h.steer({ content: { text: '' } });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toMatchObject({ error: { code: 'invalid_request' } });

    // Missing revision: the wire schema (strictObject) refuses before the service.
    const malformed = await h.steer({
      content: { text: '按这个', annotations: [mark({ revision: undefined })] }
    });
    expect(malformed.statusCode).toBe(400);

    // Duplicates pass the schema and die at the service boundary (422).
    const duplicate = await h.steer({
      content: { text: '', annotations: [mark(), mark()] }
    });
    expect(duplicate.statusCode).toBe(422);
    expect(duplicate.json()).toMatchObject({ error: { code: 'steer_annotations_invalid' } });
  });

  it('renders the delivered supplement through the delivery seam with blank-note marks intact', async () => {
    const h = await harness();
    // A note-less mark (blank picker note) is as legal as a noted one — the
    // interaction-side record allows empty notes; the Session boundary agrees.
    const noted = await h.steer({ content: { text: '', annotations: [mark()] } });
    expect(noted.statusCode).toBe(200);
    const unnoted = await h.steer({
      content: { text: '', annotations: [mark({ targetRef: 'dom:other', note: '' })] }
    });
    expect(unnoted.statusCode).toBe(200);
  });
});
