import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { registerKeeCoCreationRoutes } from '../apps/api/src/keeco-creation.js';
import { nativeCreationFiles } from '../apps/api/src/keeco-creation-candidate.js';
import { keecoCreationPublisher } from '../apps/api/src/keeco-creation-publisher.js';

const actor = { tenantId: newEntityId(), userId: newEntityId(), ownerId: newEntityId() };
const sessionId = newEntityId();
const source = (key = 'review-skill', version = '1.0.0') =>
  nativeCreationFiles({
    kind: 'Skill',
    id: 'fixture',
    key,
    name: 'Review skill',
    version,
    definition: 'Extract the requested fields. Missing fields are marked unknown.'
  });
const validator = keecoCreationPublisher({} as Parameters<typeof keecoCreationPublisher>[0]);
let root: string, db: SqliteDatabase, app: ReturnType<typeof Fastify>;
let files = source();
let owns = true;
let available = true;
let authenticatedActor: typeof actor | null = actor;
let service: Awaited<ReturnType<typeof registerKeeCoCreationRoutes>>;
const generate = vi.fn(async () => files);
const publish = vi.fn(async () => ({ resourceId: newEntityId(), revisionId: newEntityId() }));
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'keeco-creation-routes-'));
  db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  app = Fastify();
  files = source();
  owns = true;
  available = true;
  authenticatedActor = actor;
  generate.mockClear();
  publish.mockClear();
  service = await registerKeeCoCreationRoutes({
    app,
    db,
    actor: async () => authenticatedActor,
    available: () => available,
    ownsSession: async (_actor, id) => owns && id === sessionId,
    publisher: {
      sources: async () => [],
      source: async () => [],
      fingerprint: async () => 'unchanged',
      validate: validator.validate,
      publish
    },
    generate
  });
});

it('discovers only sessions with this user’s candidates and treats plugin outages as service failures, not logout', async () => {
  const index = () => app.inject({ method: 'GET', url: '/api/v1/keeco-creation/sessions' });
  expect((await index()).json()).toEqual({ sessionIds: [] });
  await create();
  expect((await index()).json()).toEqual({ sessionIds: [sessionId] });
  authenticatedActor = { ...actor, userId: newEntityId() };
  expect((await index()).json()).toEqual({ sessionIds: [] });
  authenticatedActor = { ...actor, tenantId: newEntityId() };
  expect((await index()).json()).toEqual({ sessionIds: [] });
  authenticatedActor = null;
  expect((await index()).statusCode).toBe(401);
  authenticatedActor = actor;
  available = false;
  const outage = await index();
  expect(outage.statusCode).toBe(503);
  expect(outage.json().error.code).toBe('creation_unavailable');
  expect((await create()).statusCode).toBe(503);
  expect(generate).toHaveBeenCalledTimes(1);
});

it('replays the same request without paying for a second generation, including concurrent callers', async () => {
  const [first, repeated] = await Promise.all([
    create({ requestKey: 'same-call' }),
    create({ requestKey: 'same-call' })
  ]);
  expect(first.statusCode, first.body).toBe(200);
  expect(repeated.json().id).toBe(first.json().id);
  expect(generate).toHaveBeenCalledTimes(1);
  const changed = await create({ requestKey: 'same-call', brief: 'Different request' });
  expect(changed.statusCode).toBe(409);
  expect(generate).toHaveBeenCalledTimes(1);
});

it('retains failed request receipts instead of automatically repeating a paid call', async () => {
  generate.mockRejectedValueOnce(Error('provider_timeout'));
  expect((await create({ requestKey: 'failed-call' })).statusCode).toBe(409);
  expect((await create({ requestKey: 'failed-call' })).statusCode).toBe(409);
  expect(generate).toHaveBeenCalledTimes(1);
  expect((await create({ requestKey: 'user-retry' })).statusCode).toBe(200);
  expect(generate).toHaveBeenCalledTimes(2);
});

it('records actual model receipts and marks missing usage rather than inventing it', async () => {
  const result = await create();
  expect(result.json().generation).toMatchObject({
    modelCalls: 1,
    repairCount: 0,
    usageComplete: false
  });
  expect(result.json().generation.promptTokens).toBeUndefined();
  expect(result.json().generation.durationMs).toBeGreaterThanOrEqual(0);
});

it('polls unchanged candidates without re-sending files and reports a release change', async () => {
  await create();
  const snapshot = (await app.inject({ method: 'GET', url: url + '/candidate' })).json();
  const poll = () =>
    app.inject({
      method: 'GET',
      url: url + '/candidate?known=' + encodeURIComponent(snapshot.token)
    });
  expect((await poll()).json()).toEqual({ unchanged: true });
  await app.inject({
    method: 'POST',
    url: `${url}/candidates/${snapshot.candidate.id}/publish`,
    payload: { digest: snapshot.candidate.digest }
  });
  expect((await poll()).json().candidate.release).toBeTruthy();
});

it('reopens an upgraded store without replaying older domain migrations', async () => {
  const first = (await create()).json();
  await app.close();
  app = Fastify();
  service = await registerKeeCoCreationRoutes({
    app,
    db,
    actor: async () => actor,
    ownsSession: async () => true,
    publisher: {
      sources: async () => [],
      source: async () => [],
      fingerprint: async () => 'unchanged',
      validate: validator.validate,
      publish
    },
    generate
  });
  expect((await service.current(actor, sessionId))?.id).toBe(first.id);
});

it('keeps a separate diff from the previous private candidate when refining', async () => {
  const first = (await create()).json();
  files = source('review-skill', '1.1.0');
  const next = (await create({ previousId: first.id })).json();
  expect(next.previousId).toBe(first.id);
  expect(next.revisionChanges).toHaveLength(1);
  expect(next.revisionChanges[0].path).toBe('keeco.yaml');
  const read = (await app.inject({ method: 'GET', url: url + '/candidate' })).json();
  expect(read.candidate.revisionChanges).toEqual(next.revisionChanges);
});

it('advances a generated edit without dispatching again for a missing version bump', async () => {
  const first = (await create()).json();
  files = source().map((file) =>
    file.path.endsWith('SKILL.md')
      ? { ...file, text: file.text.replace('marked unknown', 'marked not provided') }
      : file
  );
  const result = await create({ previousId: first.id });
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json()).toMatchObject({
    version: '1.0.1',
    generation: { modelCalls: 1, repairCount: 0, attempts: [{ durationMs: expect.any(Number) }] }
  });
  expect(generate).toHaveBeenCalledTimes(2);
});

it('applies a precise edit once, advances the reviewed version and never dispatches the model', async () => {
  const first = (await create()).json();
  const args = {
    baseId: undefined,
    previousId: first.id,
    requestKey: 'literal-replacement',
    edits: [
      {
        path: 'skills/review-skill/SKILL.md',
        find: 'marked unknown',
        replace: 'marked not provided'
      }
    ]
  };
  const results = await Promise.all([create(args), create(args)]);
  for (const result of results) expect(result.statusCode, result.body).toBe(200);
  const edited = results[0]!.json();
  expect(results[1]!.json().id).toBe(edited.id);
  expect(edited).toMatchObject({
    previousId: first.id,
    baseId: null,
    version: '1.0.1',
    release: null,
    generation: {
      modelCalls: 0,
      repairCount: 0,
      promptTokens: 0,
      completionTokens: 0,
      usageComplete: true
    }
  });
  expect(edited.files).toEqual(
    first.files.map((file: { path: string; text: string }) => ({
      ...file,
      text:
        file.path === 'keeco.yaml'
          ? file.text.replace('version: 1.0.0', 'version: 1.0.1')
          : file.text.replace('marked unknown', 'marked not provided')
    }))
  );
  expect((await create({ ...args, requestKey: 'stale-replacement' })).statusCode).toBe(409);
  const unmatched = await create({
    ...args,
    previousId: edited.id,
    requestKey: 'unmatched-replacement'
  });
  expect(unmatched.statusCode).toBe(409);
  expect(unmatched.json().error.message).toContain('唯一原文片段');
  expect((await service.current(actor, sessionId))?.id).toBe(edited.id);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(publish).not.toHaveBeenCalled();
});

it('applies an exact replacement to the published baseline without regenerating it', async () => {
  const first = (await create()).json();
  const release = await app.inject({
    method: 'POST',
    url: `${url}/candidates/${first.id}/publish`,
    payload: { digest: first.digest }
  });
  expect(release.statusCode, release.body).toBe(200);
  const next = await create({
    baseId: first.id,
    edits: [
      {
        path: 'skills/review-skill/SKILL.md',
        find: 'marked unknown',
        replace: 'marked not provided'
      }
    ]
  });
  expect(next.statusCode, next.body).toBe(200);
  expect(next.json()).toMatchObject({
    baseId: first.id,
    version: '1.0.1',
    release: null,
    generation: { modelCalls: 0, completionTokens: 0 }
  });
  expect(generate).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledTimes(1);
});

it('honors cancellation before dispatch and before saving a candidate', async () => {
  const controller = new AbortController();
  controller.abort(Error('cancelled'));
  await expect(
    service.generate(
      actor,
      sessionId,
      { kind: 'Skill', baseId: null, brief: 'Task' },
      controller.signal
    )
  ).rejects.toThrow('cancelled');
  expect(generate).not.toHaveBeenCalled();
  const running = new AbortController();
  generate.mockImplementationOnce(async () => {
    running.abort(Error('cancelled'));
    return files;
  });
  await expect(
    service.generate(
      actor,
      sessionId,
      { kind: 'Skill', baseId: null, brief: 'Task' },
      running.signal
    )
  ).rejects.toThrow('cancelled');
  expect(await service.current(actor, sessionId)).toBeNull();
});
afterEach(async () => {
  await app.close();
  await db.close();
  await rm(root, { recursive: true, force: true });
});
const url = `/api/v1/keeco-creation/sessions/${sessionId}`;
const create = (extra = {}) =>
  app.inject({
    method: 'POST',
    url: url + '/candidates',
    payload: { kind: 'Skill', baseId: null, brief: 'Extract fields', ...extra }
  });

it('preserves unpublished resource identity and requires a new version when refining', async () => {
  const first = await create();
  expect(first.statusCode, first.body).toBe(200);
  const initial = first.json();
  files = source('different', '1.1.0');
  const renamed = await create({ previousId: initial.id });
  expect(renamed.statusCode).toBe(409);
  expect(renamed.body).toContain('保留');
  files = source();
  expect((await create({ previousId: initial.id })).statusCode).toBe(409);
  files = source('review-skill', '1.1.0');
  const revised = await create({ previousId: initial.id });
  expect(revised.statusCode, revised.body).toBe(200);
  expect(revised.json()).toMatchObject({ version: '1.1.0', release: null });
  expect(publish).not.toHaveBeenCalled();
});

it('never exposes a candidate or dispatches generation for an unowned session', async () => {
  owns = false;
  expect((await create()).statusCode).toBe(404);
  expect(generate).not.toHaveBeenCalled();
  expect((await app.inject({ method: 'GET', url: url + '/candidate' })).statusCode).toBe(404);
});

it('binds publication to the current candidate digest and rejects stale review', async () => {
  const first = (await create()).json();
  files = source('review-skill', '1.1.0');
  const next = (await create({ previousId: first.id })).json();
  const release = (id: string, digest: string) =>
    app.inject({ method: 'POST', url: `${url}/candidates/${id}/publish`, payload: { digest } });
  expect((await release(first.id, first.digest)).statusCode).toBe(409);
  expect((await release(next.id, first.digest)).statusCode).toBe(409);
  expect(publish).not.toHaveBeenCalled();
  const accepted = await release(next.id, next.digest);
  expect(accepted.statusCode, accepted.body).toBe(200);
  expect(publish).toHaveBeenCalledTimes(1);
  expect((await release(next.id, next.digest)).json()).toEqual(accepted.json());
  expect(publish).toHaveBeenCalledTimes(1);
});
